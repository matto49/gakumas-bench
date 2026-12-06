package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// ---------------------------------------------------------------- 赛季数据自动跟上官方主数据
//
// 包里的赛季表（GKMSContest/master/contest.json）和官方 AI 表只到包生成那天的主数据，新赛季原来要等换包。
// 现在服务器自己看公开的主数据镜像 vertesan/gakumasu-diff：镜像有比包新的提交时，下载要用的表，用包里的生成器
// （GKMSContest/contest/master_live.py，和 GKMS 网站用的同一个）生成一份新的数据，之后的赛季表和模拟都用它。
//
//   - 什么时候看：启动 2 分钟后一次，之后每 6 小时一次。GKBENCH_CONTEST_AUTOUPDATE=off 关掉。
//   - 下载什么：镜像最近 100 个提交的提交对象（$DATA/contest/gakumasu-diff.git，只有提交、不带文件），目标提交和
//     包里引擎主数据所在提交的目录（只有文件名和哈希），然后从 raw.githubusercontent.com 只下这些 YAML：
//     三张赛季表、七张官方 AI 表，以及引擎主数据里变了的表（平时约 0.3 MB，引擎表全变了也就几 MB）。
//   - 生成：包里的 master_live.py，单独一个进程，20 分钟为限；生成到 master-live.build，读回检查通过后改名成
//     master-live.<代号>，再改 master-live.current 指过去。之后的模拟子进程通过 GKMS_CONTEST_MASTER /
//     GKMS_CONTEST_AI_MASTER / GKMS_CONTEST_TABLE / GKMSCLIGPU_STRINGS 读它（包的 contest/paths.py）。
//     被换下的旧数据 2 小时后删掉（模拟任务最长 2 分钟）。
//   - 什么时候不用它：比包里的数据旧（换了更新的包），或者不是在现在这个包的引擎主数据上生成的。
//   - 包里没有 master_live.py 时什么都不做，照旧用包里的数据。
//
// 不用任何游戏账号。赛季表接口的 master 一项说明现在用的是哪份数据、上次检查的结果。

const (
	contestMirrorGit     = "https://github.com/vertesan/gakumasu-diff"
	contestMirrorRaw     = "https://raw.githubusercontent.com/vertesan/gakumasu-diff/%s/%s.yaml"
	contestMirrorDepth   = 100
	contestMasterFirst   = 2 * time.Minute
	contestMasterEvery   = 6 * time.Hour
	contestMasterBuild   = 20 * time.Minute
	contestMasterRetired = 2 * time.Hour
	contestLiveName      = "master-live"
)

var (
	contestMirrorTables = []string{"PvpRateConfig", "PvpRateCommonProduceCard", "PvpRateUnitSlotUnlock",
		"ProduceExamAutoEvaluation", "ProduceExamAutoCardSelectEvaluation", "ProduceExamAutoGrowEffectEvaluation",
		"ProduceExamAutoPlayProduceCardEvaluation", "ProduceExamAutoResourceEvaluation",
		"ProduceExamAutoTriggerEvaluation", "ExamSetting"}
	// 引擎主数据里每行追加自镜像的行带着 gakumasu-diff@<提交> (<日期>：最新的那个就是引擎主数据所在的镜像提交
	contestRowSourceRe = regexp.MustCompile(`gakumasu-diff@([0-9a-f]{7,40}) \((\d{4}-\d\d-\d\d)`)
	// 包里 ai_master/current/SOURCE.md 记的镜像提交：`<sha> <日期> <主数据版本>`
	contestPackageSourceRe = regexp.MustCompile("`([0-9a-f]{40}) (\\S+) ([0-9a-f]{64})`")
	contestGenerationRe    = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// contestLiveDir 自动更新的数据放在哪（$DATA/contest）；空：不用（测试、没配置竞技场时）。赛季表的缓存是全局的，
// 所以这里也是全局的
var contestLiveDir struct {
	sync.Mutex
	dir string
}

func setContestLiveDir(dir string) {
	contestLiveDir.Lock()
	contestLiveDir.dir = dir
	contestLiveDir.Unlock()
}

func getContestLiveDir() string {
	contestLiveDir.Lock()
	defer contestLiveDir.Unlock()
	return contestLiveDir.dir
}

// contestPackageSource 包里的数据来自哪个镜像提交
func contestPackageSource(root string) (mirror, date, version string) {
	b, err := os.ReadFile(filepath.Join(root, "GKMSContest", "ai_master", "current", "SOURCE.md"))
	if err != nil {
		return "", "", ""
	}
	if m := contestPackageSourceRe.FindSubmatch(b); m != nil {
		return string(m[1]), string(m[2]), string(m[3])
	}
	return "", "", ""
}

// contestEngineBase 包里引擎主数据的样子：文件名和大小的摘要、最新一行的镜像提交和日期、赛季表的镜像提交。
// 自动更新的数据是在它上面追加的，它变了（换包）旧的就不能用了。按摘要缓存（逐行找提交要读全部表）
var contestEngineCache struct {
	sync.Mutex
	key, sha, date string
}

func contestEngineBase(root string) map[string]string {
	tables := filepath.Join(root, "GakumasCLI", "ro", "master", "tables")
	paths, _ := filepath.Glob(filepath.Join(tables, "*.jsonl"))
	sort.Strings(paths)
	h := sha1.New()
	for _, p := range paths {
		if st, err := os.Stat(p); err == nil {
			fmt.Fprintf(h, "%s:%d;", filepath.Base(p), st.Size())
		}
	}
	key := hex.EncodeToString(h.Sum(nil))[:16]
	c := &contestEngineCache
	c.Lock()
	if c.key != key {
		sha, date := "", ""
		for _, p := range paths {
			b, err := os.ReadFile(p)
			if err != nil {
				continue
			}
			for _, m := range contestRowSourceRe.FindAllSubmatch(b, -1) {
				if string(m[2]) > date {
					sha, date = string(m[1]), string(m[2])
				}
			}
		}
		c.key, c.sha, c.date = key, sha, date
	}
	sha, date := c.sha, c.date
	c.Unlock()
	mirror, _, _ := contestPackageSource(root)
	return map[string]string{"tables": key, "engine_mirror": sha, "engine_date": date, "contest_mirror": mirror}
}

// contestLiveSource 自动更新的数据的 SOURCE.json（生成器写的，加上服务器补的 base 等）
type contestLiveSource struct {
	Mirror        string            `json:"mirror"`
	Date          string            `json:"date"`
	MasterVersion string            `json:"master_version"`
	BuiltAt       float64           `json:"built_at"`
	NewestSeason  string            `json:"newest_season"`
	Base          map[string]string `json:"base"`
}

func readContestLiveSource(dir string) *contestLiveSource {
	b, err := os.ReadFile(filepath.Join(dir, "SOURCE.json"))
	if err != nil {
		return nil
	}
	var s contestLiveSource
	if json.Unmarshal(b, &s) != nil || s.Mirror == "" {
		return nil
	}
	return &s
}

// contestLiveUsable 这份数据能不能给这个包用：比包里的新、在这个包的引擎主数据上生成、文件齐
func contestLiveUsable(root, dir string) *contestLiveSource {
	s := readContestLiveSource(dir)
	if s == nil {
		return nil
	}
	mirror, date, _ := contestPackageSource(root)
	if s.Mirror == mirror || first(s.Date, 19) < first(date, 19) {
		return nil
	}
	base := contestEngineBase(root)
	if len(s.Base) != len(base) {
		return nil
	}
	for k, v := range base {
		if s.Base[k] != v {
			return nil
		}
	}
	for _, name := range []string{"contest.json", "strings.json", "ai_master", "tables"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			return nil
		}
	}
	return s
}

func first(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// contestLive 现在该用的自动更新数据：目录和来源；不该用（没有、过时、换了包）时返回 "", nil
func contestLive(root string) (string, *contestLiveSource) {
	base := getContestLiveDir()
	if base == "" || root == "" {
		return "", nil
	}
	b, err := os.ReadFile(filepath.Join(base, contestLiveName+".current"))
	if err != nil {
		return "", nil
	}
	gen := strings.TrimSpace(string(b))
	if !contestGenerationRe.MatchString(gen) {
		return "", nil
	}
	dir := filepath.Join(base, contestLiveName+"."+gen)
	if s := contestLiveUsable(root, dir); s != nil {
		return dir, s
	}
	return "", nil
}

// contestLiveEnv 模拟子进程读自动更新数据的环境变量（包的 contest/paths.py）；不用时是空的
func contestLiveEnv(root string) []string {
	dir, _ := contestLive(root)
	if dir == "" {
		return nil
	}
	return []string{"GKMS_CONTEST_MASTER=" + filepath.Join(dir, "tables"),
		"GKMS_CONTEST_AI_MASTER=" + filepath.Join(dir, "ai_master"),
		"GKMS_CONTEST_TABLE=" + filepath.Join(dir, "contest.json"),
		"GKMSCLIGPU_STRINGS=" + filepath.Join(dir, "strings.json")}
}

// ---------------------------------------------------------------- 检查和生成

type mirrorCommit struct {
	Commit, Date, Subject string
}

// contestMaster 自动更新：一次只做一次检查；state 给赛季表接口看
type contestMaster struct {
	root, python, dir string

	mu      sync.Mutex
	stateMu sync.Mutex
	state   map[string]any

	// 测试里换成假的；nil 时用 git、HTTP 和包里的生成器
	commits func() ([]mirrorCommit, error)
	tree    func(commit string) (map[string]string, error)
	fetch   func(url string) ([]byte, error)
	build   func(ctx context.Context, args []string) *exec.Cmd
}

func (a *App) newContestMaster() *contestMaster {
	return &contestMaster{root: a.contest.Root, python: a.contest.Python,
		dir: filepath.Join(a.store.Data, "contest"), state: map[string]any{"state": "idle"}}
}

func (m *contestMaster) setState(s map[string]any) {
	s["at"] = time.Now().Unix()
	m.stateMu.Lock()
	m.state = s
	m.stateMu.Unlock()
}

func (m *contestMaster) getState() map[string]any {
	m.stateMu.Lock()
	defer m.stateMu.Unlock()
	out := map[string]any{}
	for k, v := range m.state {
		out[k] = v
	}
	return out
}

func (m *contestMaster) supported() bool {
	_, err := os.Stat(filepath.Join(m.root, "GKMSContest", "contest", "master_live.py"))
	return err == nil
}

func (m *contestMaster) git(args ...string) *exec.Cmd {
	c := exec.Command("git", append([]string{"-C", filepath.Join(m.dir, "gakumasu-diff.git")}, args...)...)
	c.Env = append(contestEnv(), "GIT_TERMINAL_PROMPT=0", "TZ=UTC")
	return c
}

func (m *contestMaster) ensureBare() error {
	repo := filepath.Join(m.dir, "gakumasu-diff.git")
	if _, err := os.Stat(filepath.Join(repo, "HEAD")); err == nil {
		return nil
	}
	return exec.Command("git", "init", "-q", "--bare", repo).Run()
}

// gitCommits 镜像最近 100 个提交，新的在前：只取提交对象（--filter=tree:0），不下任何文件
func (m *contestMaster) gitCommits() ([]mirrorCommit, error) {
	if err := m.ensureBare(); err != nil {
		return nil, err
	}
	if out, err := m.git("fetch", "-q", "--depth", fmt.Sprint(contestMirrorDepth), "--filter=tree:0", contestMirrorGit, "HEAD").CombinedOutput(); err != nil {
		return nil, fmt.Errorf("git fetch：%v %s", err, first(strings.TrimSpace(string(out)), 200))
	}
	out, err := m.git("log", "-n", fmt.Sprint(contestMirrorDepth), "--date=format-local:%Y-%m-%dT%H:%M:%SZ",
		"--format=%H%x1f%cd%x1f%s", "FETCH_HEAD").Output()
	if err != nil {
		return nil, err
	}
	var rows []mirrorCommit
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		parts := strings.SplitN(line, "\x1f", 3)
		if len(parts) == 3 {
			rows = append(rows, mirrorCommit{parts[0], parts[1], strings.TrimSpace(parts[2])})
		}
	}
	return rows, nil
}

// gitTree 一个镜像提交的目录：文件名 → 内容哈希（不下文件）
func (m *contestMaster) gitTree(commit string) (map[string]string, error) {
	if err := m.ensureBare(); err != nil {
		return nil, err
	}
	if m.git("cat-file", "-e", commit+"^{tree}").Run() != nil {
		if out, err := m.git("fetch", "-q", "--depth", "1", "--filter=blob:none", contestMirrorGit, commit).CombinedOutput(); err != nil {
			return nil, fmt.Errorf("git fetch %s：%v %s", first(commit, 8), err, first(strings.TrimSpace(string(out)), 200))
		}
	}
	out, err := m.git("ls-tree", "-z", commit).Output()
	if err != nil {
		return nil, err
	}
	tree := map[string]string{}
	for _, entry := range strings.Split(string(out), "\x00") {
		meta, name, ok := strings.Cut(entry, "\t")
		if f := strings.Fields(meta); ok && len(f) == 3 && f[1] == "blob" {
			tree[name] = f[2]
		}
	}
	return tree, nil
}

func contestHTTPGet(url string) ([]byte, error) {
	req, _ := http.NewRequest("GET", url, nil)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("User-Agent", "gkbench")
	resp, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("%s：HTTP %d", url, resp.StatusCode)
	}
	var r io.Reader = resp.Body
	if strings.EqualFold(resp.Header.Get("Content-Encoding"), "gzip") {
		gz, err := gzip.NewReader(resp.Body)
		if err != nil {
			return nil, err
		}
		defer gz.Close()
		r = gz
	}
	return io.ReadAll(io.LimitReader(r, 64<<20))
}

// changedEngineTables 引擎主数据里，目标提交和引擎主数据所在提交之间变了的表（那个提交不在最近 100 个里时全算变了）
func (m *contestMaster) changedEngineTables(target mirrorCommit, base map[string]string, commits []mirrorCommit) ([]string, error) {
	paths, _ := filepath.Glob(filepath.Join(m.root, "GakumasCLI", "ro", "master", "tables", "*.jsonl"))
	head, err := m.tree(target.Commit)
	if err != nil {
		return nil, err
	}
	before := map[string]string{}
	if short := base["engine_mirror"]; short != "" {
		for _, c := range commits {
			if strings.HasPrefix(c.Commit, short) {
				if before, err = m.tree(c.Commit); err != nil {
					return nil, err
				}
				break
			}
		}
	}
	var out []string
	for _, p := range paths {
		name := strings.TrimSuffix(filepath.Base(p), ".jsonl")
		if blob, ok := head[name+".yaml"]; ok && blob != before[name+".yaml"] {
			out = append(out, name)
		}
	}
	sort.Strings(out)
	return out, nil
}

// refresh 看一次镜像，有更新就生成并换上。返回结果（写进 state）
func (m *contestMaster) refresh() (map[string]any, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.supported() {
		return map[string]any{"state": "unsupported", "message": "模拟包里没有 master_live.py，新赛季要等换包"}, nil
	}
	commits, err := m.commits()
	if err != nil {
		return nil, fmt.Errorf("读不到 gakumasu-diff 的提交：%w", err)
	}
	if len(commits) == 0 {
		return nil, errors.New("gakumasu-diff 的提交列表是空的")
	}
	target := commits[0]
	mirror, date, version := contestPackageSource(m.root)
	if target.Commit == mirror || target.Subject == version || first(target.Date, 10) < first(date, 10) {
		return map[string]any{"state": "package", "message": "包里的数据已经是镜像最新的"}, nil
	}
	if _, cur := contestLive(m.root); cur != nil && cur.Mirror == target.Commit {
		return map[string]any{"state": "current", "message": "已经是镜像最新的"}, nil
	}
	base := contestEngineBase(m.root)
	changed, err := m.changedEngineTables(target, base, commits)
	if err != nil {
		return nil, fmt.Errorf("读不到镜像的目录：%w", err)
	}
	work, build := filepath.Join(m.dir, contestLiveName+".yaml"), filepath.Join(m.dir, contestLiveName+".build")
	for _, p := range []string{work, build} {
		_ = os.RemoveAll(p)
	}
	defer os.RemoveAll(work)
	defer os.RemoveAll(build)
	if err := os.MkdirAll(work, 0o755); err != nil {
		return nil, err
	}
	fetched := 0
	for _, table := range append(append([]string{}, contestMirrorTables...), changed...) {
		b, err := m.fetch(fmt.Sprintf(contestMirrorRaw, target.Commit, table))
		if err != nil {
			return nil, fmt.Errorf("下载 %s 失败：%w", table, err)
		}
		if err := os.WriteFile(filepath.Join(work, table+".yaml"), b, 0o644); err != nil {
			return nil, err
		}
		fetched += len(b)
	}
	args := []string{"--yaml", work, "--out", build, "--commit", target.Commit + " " + target.Date + " " + target.Subject,
		"--engine-tables", strings.Join(changed, ",")}
	ctx, cancel := context.WithTimeout(context.Background(), contestMasterBuild)
	defer cancel()
	cmd := m.build(ctx, args)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	started := time.Now()
	runErr := cmd.Run()
	var answer struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	for _, line := range strings.Split(stdout.String(), "\n") {
		if strings.HasPrefix(line, "{") {
			_ = json.Unmarshal([]byte(line), &answer)
		}
	}
	if ctx.Err() != nil {
		return nil, fmt.Errorf("生成超过 %d 分钟", int(contestMasterBuild.Minutes()))
	}
	if runErr != nil || !answer.OK {
		msg := answer.Error
		if msg == "" {
			lines := strings.Split(strings.TrimSpace(stderr.String()), "\n")
			msg = lines[len(lines)-1]
		}
		return nil, fmt.Errorf("生成失败：%s", first(msg, 300))
	}
	var source map[string]any
	if b, err := os.ReadFile(filepath.Join(build, "SOURCE.json")); err != nil || json.Unmarshal(b, &source) != nil {
		return nil, errors.New("生成结果没有 SOURCE.json")
	}
	if source["mirror"] != target.Commit {
		return nil, errors.New("生成结果和目标镜像提交对不上")
	}
	source["base"], source["fetched_bytes"] = base, fetched
	source["build_seconds"] = float64(time.Since(started).Milliseconds()/100) / 10
	if err := writeJSON(filepath.Join(build, "SOURCE.json"), source, 0o644); err != nil {
		return nil, err
	}
	if contestLiveUsable(m.root, build) == nil {
		return nil, errors.New("生成的数据不完整，或者没有比包里的新")
	}
	key, _ := json.Marshal([]any{target.Commit, base})
	sum := sha256.Sum256(key)
	gen := hex.EncodeToString(sum[:])[:32]
	published := filepath.Join(m.dir, contestLiveName+"."+gen)
	if _, err := os.Stat(published); err != nil {
		if err := os.Rename(build, published); err != nil {
			return nil, err
		}
	}
	pending := filepath.Join(m.dir, contestLiveName+".current.pending")
	if err := os.WriteFile(pending, []byte(gen), 0o644); err != nil {
		return nil, err
	}
	if err := os.Rename(pending, filepath.Join(m.dir, contestLiveName+".current")); err != nil {
		return nil, err
	}
	now := time.Now()
	_ = os.Chtimes(published, now, now) // 目录时间 = 开始用它的时间（prune 按它算）
	m.prune(now)
	newest, _ := source["newest_season"].(string)
	log.Printf("竞技场：赛季数据更新到镜像 %s（%s），最新赛季 %s，引擎表 %d 张", first(target.Commit, 8), target.Date, newest, len(changed))
	return map[string]any{"state": "built", "newest_season": newest, "engine_tables": changed}, nil
}

// prune 删掉没有模拟还会读的旧数据：除了现在用的，接替它的那份已经用了 2 小时以上的
func (m *contestMaster) prune(now time.Time) {
	cur, _ := os.ReadFile(filepath.Join(m.dir, contestLiveName+".current"))
	current := contestLiveName + "." + strings.TrimSpace(string(cur))
	ents, err := os.ReadDir(m.dir)
	if err != nil {
		return
	}
	type folder struct {
		name string
		t    time.Time
	}
	var fs []folder
	for _, e := range ents {
		if name := e.Name(); e.IsDir() && strings.HasPrefix(name, contestLiveName+".") && contestGenerationRe.MatchString(strings.TrimPrefix(name, contestLiveName+".")) {
			if info, err := e.Info(); err == nil {
				fs = append(fs, folder{name, info.ModTime()})
			}
		}
	}
	sort.Slice(fs, func(i, j int) bool { return fs[i].t.Before(fs[j].t) })
	for i := 0; i+1 < len(fs); i++ {
		if fs[i].name != current && now.Sub(fs[i+1].t) > contestMasterRetired {
			_ = os.RemoveAll(filepath.Join(m.dir, fs[i].name))
		}
	}
}

func (m *contestMaster) attempt() {
	m.setState(map[string]any{"state": "checking"})
	rep, err := m.refresh()
	if err != nil {
		log.Printf("竞技场：赛季数据自动更新失败：%v", err)
		m.setState(map[string]any{"state": "failed", "message": err.Error()})
		return
	}
	m.setState(rep)
}

// contestMasterLoop 启动 2 分钟后看一次，之后每 6 小时一次
func (a *App) contestMasterLoop(ctx context.Context) {
	if !a.contest.ok() {
		return
	}
	if strings.EqualFold(os.Getenv("GKBENCH_CONTEST_AUTOUPDATE"), "off") {
		a.contestMasterState().setState(map[string]any{"state": "off", "message": "自动更新关着（GKBENCH_CONTEST_AUTOUPDATE=off）"})
		return
	}
	m := a.contestMasterState()
	t := time.NewTimer(contestMasterFirst)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		m.attempt()
		t.Reset(contestMasterEvery)
	}
}

// contestMasterState 这个服务的自动更新（第一次用到时建）
func (a *App) contestMasterState() *contestMaster {
	a.contestMasterOnce.Do(func() {
		m := a.newContestMaster()
		if m.commits == nil {
			m.commits = m.gitCommits
		}
		if m.tree == nil {
			m.tree = m.gitTree
		}
		if m.fetch == nil {
			m.fetch = contestHTTPGet
		}
		if m.build == nil {
			m.build = func(ctx context.Context, args []string) *exec.Cmd {
				c := exec.CommandContext(ctx, "nice", append([]string{"-n", "10", m.python, "-B",
					filepath.Join(m.root, "GKMSContest", "contest", "master_live.py")}, args...)...)
				c.Dir, c.Env = m.root, contestEnv()
				return c
			}
		}
		a.contestMasterM = m
	})
	return a.contestMasterM
}

// contestMasterInfo 赛季表接口里的 master：现在用的数据来自哪、上次检查的结果
func (a *App) contestMasterInfo() map[string]any {
	out := a.contestMasterState().getState()
	if _, s := contestLive(a.contest.Root); s != nil {
		out["from"], out["mirror"], out["date"], out["newest_season"] = "live", first(s.Mirror, 8), s.Date, s.NewestSeason
		out["built_at"] = int64(s.BuiltAt)
	} else {
		mirror, date, _ := contestPackageSource(a.contest.Root)
		out["from"], out["mirror"], out["date"] = "package", first(mirror, 8), date
	}
	return out
}
