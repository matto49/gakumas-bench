package main

// 竞技场（网页 /contest）。模拟用 GKMS 的竞技场模拟运行包：作者保留所有权利，不进本仓库，
// 放在服务器（和私有仓库）里，Go 只认包的根目录 GKBENCH_CONTEST_ROOT 和解释器 GKBENCH_CONTEST_PYTHON。
// 没配或读不到时竞技场接口一律 503，网站其他部分不受影响。
//
// 赛季接口只把网页要用的字段从包的 GKMSContest/master/contest.json 挑出来，不原样转发。

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// ContestConf 竞技场模拟包的位置；Root 为空表示没装
type ContestConf struct {
	Root   string
	Python string
}

func (c ContestConf) ok() bool { return c.Root != "" && c.Python != "" }

const contestUnavailable = "竞技场模拟暂不可用"

type contestStage struct {
	StageType      string   `json:"stageType"`
	PlanType       string   `json:"planType"`
	Turn           int      `json:"turn"`
	ProduceItemIDs []string `json:"produceItemIds"`
	Vocal          int      `json:"vocal"`
	Dance          int      `json:"dance"`
	Visual         int      `json:"visual"`
	// 得分曲线：[[参数, Vo‰, Da‰, Vi‰], …]（包里 ProduceExamBattleScoreConfig，按参数从小到大）；页面用它在模拟前算得分倍率
	Curve [][4]int `json:"curve,omitempty"`
}

// contestRawStage 赛季表里的一关：页面要的白名单字段，加上取得分曲线用的编号（不发给页面）
type contestRawStage struct {
	contestStage
	ScoreConfigID string `json:"produceExamBattleScoreConfigId"`
}

type contestSeason struct {
	ID          string         `json:"id"`
	Description string         `json:"description"`
	Stages      []contestStage `json:"stages"`
}

type contestSeasons struct {
	Package string          `json:"package"`
	Seasons []contestSeason `json:"seasons"`
	MaxRuns int             `json:"max_runs"` // 一次最多跑几局：包 rev435 起 10000，更早 2000（contestMaxRuns）
}

var contestRevRe = regexp.MustCompile(`\brev(\d+)\b`)

// contestMaxRuns 包能跑的局数上限：模拟包 rev435 起收 10–10000 局（memory.SIM_RUNS），更早的包到 2000 为止
func contestMaxRuns(pkg string) int {
	if m := contestRevRe.FindStringSubmatch(pkg); m != nil {
		if rev, _ := strconv.Atoi(m[1]); rev >= 435 {
			return 10000
		}
	}
	return 2000
}

// loadScoreCurves 包里的得分曲线表，编号 → 按参数排好的点（和模拟包 formation.score_curve 读法一样）；表不在就是空的
func loadScoreCurves(path string) map[string][][4]int {
	out := map[string][][4]int{}
	b, err := os.ReadFile(path)
	if err != nil {
		return out
	}
	for _, line := range strings.Split(string(b), "\n") {
		if !strings.Contains(line, "\"decoded\"") {
			continue
		}
		var row struct {
			Status  string `json:"decode_status"`
			Decoded struct {
				ID        string `json:"id"`
				Parameter *int   `json:"parameter"`
				Vo        int    `json:"vocalPermil"`
				Da        int    `json:"dancePermil"`
				Vi        int    `json:"visualPermil"`
			} `json:"decoded"`
			Outer struct {
				Parameter *int `json:"Parameter"`
			} `json:"outer"`
		}
		if json.Unmarshal([]byte(line), &row) != nil || (row.Status != "" && row.Status != "decoded") || row.Decoded.ID == "" {
			continue
		}
		x := 0
		if row.Outer.Parameter != nil {
			x = *row.Outer.Parameter
		} else if row.Decoded.Parameter != nil {
			x = *row.Decoded.Parameter
		}
		out[row.Decoded.ID] = append(out[row.Decoded.ID], [4]int{x, row.Decoded.Vo, row.Decoded.Da, row.Decoded.Vi})
	}
	for _, pts := range out {
		sort.SliceStable(pts, func(i, j int) bool { return pts[i][0] < pts[j][0] })
	}
	return out
}

func seasonNumber(id string) int {
	n, _ := strconv.Atoi(id[strings.LastIndexByte(id, '-')+1:])
	return n
}

// contestDataPaths 赛季表和得分曲线表在哪：有可用的自动更新数据（contest_master.go）时用它的，否则用包里的
func contestDataPaths(root string) (table, curves, live string, src *contestLiveSource) {
	if dir, s := contestLive(root); s != nil {
		return filepath.Join(dir, "contest.json"), filepath.Join(dir, "tables", "ProduceExamBattleScoreConfig.jsonl"), dir, s
	}
	return filepath.Join(root, "GKMSContest", "master", "contest.json"),
		filepath.Join(root, "GakumasCLI", "ro", "master", "tables", "ProduceExamBattleScoreConfig.jsonl"), "", nil
}

// loadContestSeasons 读赛季表，只留白名单字段，赛季按编号从新到旧
func loadContestSeasons(root string) (*contestSeasons, error) {
	tablePath, curvePath, _, live := contestDataPaths(root)
	b, err := os.ReadFile(tablePath)
	if err != nil {
		return nil, err
	}
	var raw struct {
		PvpRateConfig []struct {
			ID          string            `json:"id"`
			Description string            `json:"description"`
			Stages      []contestRawStage `json:"stages"`
		} `json:"PvpRateConfig"`
	}
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, err
	}
	if len(raw.PvpRateConfig) == 0 {
		return nil, errors.New("contest.json 里没有赛季")
	}
	curves := loadScoreCurves(curvePath)
	out := &contestSeasons{}
	for _, rs := range raw.PvpRateConfig {
		cs := contestSeason{ID: rs.ID, Description: rs.Description, Stages: make([]contestStage, 0, len(rs.Stages))}
		for _, st := range rs.Stages {
			x := st.contestStage
			if x.ProduceItemIDs == nil {
				x.ProduceItemIDs = []string{}
			}
			x.Curve = curves[st.ScoreConfigID]
			cs.Stages = append(cs.Stages, x)
		}
		out.Seasons = append(out.Seasons, cs)
	}
	sort.SliceStable(out.Seasons, func(i, j int) bool {
		return seasonNumber(out.Seasons[i].ID) > seasonNumber(out.Seasons[j].ID)
	})
	if p, err := os.ReadFile(filepath.Join(root, "PACKAGE")); err == nil {
		out.Package = strings.TrimSpace(string(p))
	}
	out.MaxRuns = contestMaxRuns(out.Package)
	if live != nil {
		// 数据版本带上镜像提交：分享的结果按它判断重跑的数据是不是一样
		out.Package += " · 镜像 " + first(live.Mirror, 8)
	}
	return out, nil
}

// 赛季表按文件修改时间缓存（换包后自动重读）。键里除了 contest.json，还有 PACKAGE（决定 max_runs）和得分曲线表：
// 同一赛季内升级包时 contest.json 可能不变，只看它会一直用旧的局数上限 / 曲线，要重启服务才生效（#5 审查）
var contestSeasonCache struct {
	sync.Mutex
	root string
	key  string
	val  *contestSeasons
}

// contestSeasonsKey 拼出这几个文件的大小和修改时间；contest.json 读不到时报错，另两个缺了按空处理（老包没有曲线表）。
// 用着自动更新的数据时读的是它那份，键里也带上它的目录（换了新数据就重读）
func contestSeasonsKey(root string) (string, error) {
	tablePath, curvePath, live, _ := contestDataPaths(root)
	st, err := os.Stat(tablePath)
	if err != nil {
		return "", err
	}
	key := fmt.Sprintf("%s|%d:%d", live, st.Size(), st.ModTime().UnixNano())
	for _, p := range []string{
		filepath.Join(root, "PACKAGE"),
		curvePath,
	} {
		if st, err := os.Stat(p); err == nil {
			key += fmt.Sprintf("|%d:%d", st.Size(), st.ModTime().UnixNano())
		} else {
			key += "|-"
		}
	}
	return key, nil
}

func cachedContestSeasons(root string) (*contestSeasons, error) {
	key, err := contestSeasonsKey(root)
	if err != nil {
		return nil, err
	}
	c := &contestSeasonCache
	c.Lock()
	defer c.Unlock()
	if c.val != nil && c.root == root && c.key == key {
		return c.val, nil
	}
	v, err := loadContestSeasons(root)
	if err != nil {
		return nil, err
	}
	c.root, c.key, c.val = root, key, v
	return v, nil
}

func (a *App) handleContestSeasons(w http.ResponseWriter, r *http.Request) {
	if !a.contest.ok() {
		fail(w, 503, contestUnavailable)
		return
	}
	v, err := cachedContestSeasons(a.contest.Root)
	if err != nil {
		fail(w, 503, contestUnavailable)
		return
	}
	// master：赛季数据来自包还是自动更新、上次检查的结果（contest_master.go）
	writeJSONResp(w, 200, struct {
		*contestSeasons
		Master map[string]any `json:"master"`
	}{v, a.contestMasterInfo()})
}

// ---------------------------------------------------------------- 模拟任务
//
// 一个任务 = 一个子进程跑包里的 GKMSContest/contest/worker.py（包的约定：竞技场不和 GakumasCLI 同进程）。
// 全站同时只跑 1 个，其余排队（最多 contestQueueMax 个）；同一 IP 同时最多 1 个，每分钟最多提交 contestPerMinute 个。
// 任务目录 $DATA/contest/jobs/<id>/：job.json、result.json、progress.jsonl、worker.log；结束时写 state.json。
// 访客只看到一句话的错误，详情在 worker.log。

const (
	contestQueueDefault = 20
	contestPerMinute    = 6
	contestMaxBody      = 64 << 10
	contestKeep         = 7 * 24 * time.Hour
	contestSeedDefault  = 20261012
)

var contestSubmitLimit limiter

type contestJob struct {
	ID      string
	IP      string
	Dir     string
	Key     string // 任务内容和数据版本（contestKey）：跑完后同样的任务直接给这份结果
	State   string // queued / running / done / failed / canceled
	Err     string
	Runs    int
	cancel  context.CancelFunc
	created time.Time
	started time.Time
}

// ---------------------------------------------------------------- 预计时间
//
// 用最近 contestRecentMax 个跑完的任务的 timing（result.json：load 秒、games 秒、runs 局）取中位数：
// 一个任务预计 = 加载 + 局数 × 每局秒数。还没有跑完过的任务时用缺省值。

const (
	contestRecentMax      = 20
	contestLoadDefault    = 4.0
	contestPerGameDefault = 0.002
)

type contestTiming struct{ load, perGame float64 }

func median(xs []float64) float64 {
	ys := append([]float64(nil), xs...)
	sort.Float64s(ys)
	n := len(ys)
	if n%2 == 1 {
		return ys[n/2]
	}
	return (ys[n/2-1] + ys[n/2]) / 2
}

// readContestTiming 一个跑完的任务的加载秒数和每局秒数
func readContestTiming(dir string) (contestTiming, bool) {
	b, err := os.ReadFile(filepath.Join(dir, "result.json"))
	if err != nil {
		return contestTiming{}, false
	}
	var v struct {
		Runs   int `json:"runs"`
		Timing struct {
			Load  float64 `json:"load"`
			Games float64 `json:"games"`
		} `json:"timing"`
	}
	if json.Unmarshal(b, &v) != nil || v.Runs <= 0 || v.Timing.Games <= 0 {
		return contestTiming{}, false
	}
	return contestTiming{load: v.Timing.Load, perGame: v.Timing.Games / float64(v.Runs)}, true
}

// contestEstimateLocked 跑 runs 局预计要几秒（调用时持有 contestMu）
func (a *App) contestEstimateLocked(runs int) float64 {
	load, pg := contestLoadDefault, contestPerGameDefault
	if n := len(a.contestRecent); n > 0 {
		ls, ps := make([]float64, n), make([]float64, n)
		for i, t := range a.contestRecent {
			ls[i], ps[i] = t.load, t.perGame
		}
		load, pg = median(ls), median(ps)
	}
	return load + float64(runs)*pg
}

// contestRunningLeftLocked 正在跑的任务还要几秒：有进度按剩下的局数算，没有按开始以来的时间扣
func (a *App) contestRunningLeftLocked() float64 {
	j := a.contestRunning
	if j == nil {
		return 0
	}
	total := a.contestEstimateLocked(j.Runs)
	if p := lastProgress(j.Dir); p != nil {
		var v struct{ Done, Total int }
		if json.Unmarshal(p, &v) == nil && v.Total > 0 && v.Done > 0 {
			per := (total - a.contestEstimateLocked(0)) / float64(j.Runs)
			return math.Max(0, float64(v.Total-v.Done)*per)
		}
	}
	return math.Max(1, total-time.Since(j.started).Seconds())
}

// contestWaitLocked 排在 j 前面的任务（正在跑的那个加上队列里在它前面的）还要几秒；j 为 nil 时是整个队列
func (a *App) contestWaitLocked(j *contestJob) float64 {
	wait := a.contestRunningLeftLocked()
	for _, q := range a.contestQueue {
		if q == j {
			break
		}
		wait += a.contestEstimateLocked(q.Runs)
	}
	return wait
}

func round1(x float64) float64 { return math.Round(x*10) / 10 }

// handleContestEstimate GET /api/contest/estimate?runs=N：这么多局预计几秒、前面有几个任务、要等几秒
func (a *App) handleContestEstimate(w http.ResponseWriter, r *http.Request) {
	if !a.contest.ok() {
		fail(w, 503, contestUnavailable)
		return
	}
	runs, _ := strconv.Atoi(r.URL.Query().Get("runs"))
	runs = max(10, min(runs, 10000))
	a.contestMu.Lock()
	est, wait := a.contestEstimateLocked(runs), a.contestWaitLocked(nil)
	ahead := len(a.contestQueue)
	if a.contestRunning != nil {
		ahead++
	}
	a.contestMu.Unlock()
	writeJSONResp(w, 200, map[string]any{"seconds": round1(est), "wait": round1(wait), "ahead": ahead})
}

func (a *App) contestJobsDir() string { return filepath.Join(a.store.Data, "contest", "jobs") }

func (a *App) contestTimeoutOr() time.Duration {
	if a.contestTimeout > 0 {
		return a.contestTimeout
	}
	return 120 * time.Second
}

// contestTimeoutFor 超时按局数放宽：每 2000 局一份 contestTimeoutOr（10000 局是 5 份）
func (a *App) contestTimeoutFor(runs int) time.Duration {
	return a.contestTimeoutOr() * time.Duration(max(1, (runs+1999)/2000))
}

func (a *App) contestQueueMaxOr() int {
	if a.contestQueueMax > 0 {
		return a.contestQueueMax
	}
	return contestQueueDefault
}

// defaultContestCmd 真的子进程：nice 10，2 个进程，工作目录是包根
func (a *App) defaultContestCmd(ctx context.Context, dir string) *exec.Cmd {
	c := exec.CommandContext(ctx, "nice", "-n", "10", a.contest.Python, "-B",
		filepath.Join(a.contest.Root, "GKMSContest", "contest", "worker.py"),
		filepath.Join(dir, "job.json"), filepath.Join(dir, "result.json"),
		"--workers", "2", "--progress", filepath.Join(dir, "progress.jsonl"))
	c.Dir = a.contest.Root
	c.Env = append(contestEnv(), contestLiveEnv(a.contest.Root)...) // 自动更新的赛季数据（contest_master.go）
	return c
}

// contestEnv 模拟子进程只拿基础环境：服务自己的 GKMS* 变量（考试引擎的 GKMSCLIGPU_LIB 会让模拟包加载错的原生库）
// 和 GKBENCH_* 里的密钥都不给第三方代码
func contestEnv() []string {
	keep := map[string]bool{"PATH": true, "HOME": true, "LANG": true, "LC_ALL": true, "LC_CTYPE": true, "TMPDIR": true, "TZ": true, "USER": true}
	out := []string{}
	for _, kv := range os.Environ() {
		if k, _, ok := strings.Cut(kv, "="); ok && keep[k] {
			out = append(out, kv)
		}
	}
	return out
}

var contestIDRe = regexp.MustCompile(`^[0-9a-f]{16,64}$`)

func (a *App) handleContestSubmit(w http.ResponseWriter, r *http.Request) {
	if !a.contest.ok() {
		fail(w, 503, contestUnavailable)
		return
	}
	seasons, err := cachedContestSeasons(a.contest.Root)
	if err != nil {
		fail(w, 503, contestUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, contestMaxBody)
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	job, err := validateContestJob(body, seasons)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	// 种子是固定的，同一份编成、同样局数、同一版数据的结果一模一样：跑过就直接给，不排队也不算提交次数
	key := contestKey(a.contest.Root, job)
	if id := a.contestCached(key); id != "" {
		writeJSONResp(w, 200, map[string]any{"id": id, "position": 0, "cached": true})
		return
	}
	ip := clientIP(r)
	if contestSubmitLimit.count(ip, time.Minute) >= contestPerMinute {
		fail(w, 429, "提交得太频繁了，过一分钟再试")
		return
	}
	a.contestMu.Lock()
	if a.contestJobs == nil {
		a.contestJobs = map[string]*contestJob{}
	}
	for _, j := range a.contestJobs {
		if j.IP == ip && (j.State == "queued" || j.State == "running") {
			a.contestMu.Unlock()
			fail(w, 429, "你已经有一个模拟在跑了，等它结束或者先取消")
			return
		}
	}
	if len(a.contestQueue) >= a.contestQueueMaxOr() {
		a.contestMu.Unlock()
		fail(w, 429, "排队的人太多了，过几分钟再试")
		return
	}
	j := &contestJob{ID: newID(12), IP: ip, Key: key, State: "queued", created: time.Now()}
	j.Runs, _ = job["runs"].(int)
	j.Dir = filepath.Join(a.contestJobsDir(), j.ID)
	if err := os.MkdirAll(j.Dir, 0o755); err != nil {
		a.contestMu.Unlock()
		fail(w, 500, "建不了任务目录")
		return
	}
	if err := writeJSON(filepath.Join(j.Dir, "job.json"), job, 0o644); err != nil {
		a.contestMu.Unlock()
		fail(w, 500, "写不了任务")
		return
	}
	contestSubmitLimit.add(ip)
	a.contestJobs[j.ID] = j
	a.contestQueue = append(a.contestQueue, j)
	pos := len(a.contestQueue)
	if a.contestRunning != nil {
		pos++
	}
	a.contestNextLocked()
	if j.State == "running" {
		pos = 0
	}
	a.contestMu.Unlock()
	writeJSONResp(w, 200, map[string]any{"id": j.ID, "position": pos})
}

// contestKey 一个任务的结果由什么决定：任务内容（编成、舞台、局数、种子起点）和这时用的模拟包、赛季数据。
// 数据版本读不出来时回空，不缓存
func contestKey(root string, job map[string]any) string {
	ver, err := contestSeasonsKey(root)
	if err != nil {
		return ""
	}
	b, err := json.Marshal(job)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(append([]byte(root+"\n"+ver+"\n"), b...))
	return hex.EncodeToString(sum[:16])
}

func (a *App) contestRememberLocked(key, id string) {
	if a.contestDone == nil {
		a.contestDone = map[string]string{}
	}
	a.contestDone[key] = id
}

// contestCached 同样的任务跑完过、结果还在，就回它的 id；没有回空
func (a *App) contestCached(key string) string {
	a.contestMu.Lock()
	id := a.contestDone[key]
	a.contestMu.Unlock()
	if key == "" || id == "" {
		return ""
	}
	if contestResultOK(filepath.Join(a.contestJobsDir(), id)) {
		return id
	}
	a.contestMu.Lock()
	if a.contestDone[key] == id {
		delete(a.contestDone, key)
	}
	a.contestMu.Unlock()
	return ""
}

// contestNextLocked 没有任务在跑时启动队首（调用时持有 contestMu）
func (a *App) contestNextLocked() {
	if a.contestRunning != nil || len(a.contestQueue) == 0 {
		return
	}
	j := a.contestQueue[0]
	a.contestQueue = a.contestQueue[1:]
	ctx, cancel := context.WithTimeout(context.Background(), a.contestTimeoutFor(j.Runs))
	j.cancel, j.State, j.started = cancel, "running", time.Now()
	a.contestRunning = j
	mk := a.contestCmd
	if mk == nil {
		mk = a.defaultContestCmd
	}
	cmd := mk(ctx, j.Dir)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} // 连同 worker 起的子进程一起杀
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second
	if logf, err := os.Create(filepath.Join(j.Dir, "worker.log")); err == nil {
		cmd.Stdout, cmd.Stderr = logf, logf
		defer func() { go func() { <-ctx.Done(); logf.Close() }() }()
	}
	if err := cmd.Start(); err != nil {
		log.Printf("竞技场任务 %s 起不来：%v", j.ID, err)
		a.contestFinishLocked(j, "failed", "模拟器启动失败，过一会再试")
		cancel()
		return
	}
	go func() {
		err := cmd.Wait()
		tm, timed := readContestTiming(j.Dir)
		a.contestMu.Lock()
		defer a.contestMu.Unlock()
		switch {
		case j.State == "canceled":
			a.contestFinishLocked(j, "canceled", "已取消")
		case errors.Is(ctx.Err(), context.DeadlineExceeded):
			a.contestFinishLocked(j, "failed", "模拟超时了，少跑几局再试")
		case err != nil || !contestResultOK(j.Dir):
			log.Printf("竞技场任务 %s 失败：%v（详见 worker.log）", j.ID, err)
			a.contestFinishLocked(j, "failed", "模拟失败了，检查一下编成再试")
		default:
			if timed {
				a.contestRecent = append(a.contestRecent, tm)
				if len(a.contestRecent) > contestRecentMax {
					a.contestRecent = a.contestRecent[len(a.contestRecent)-contestRecentMax:]
				}
			}
			a.contestFinishLocked(j, "done", "")
		}
		cancel()
	}()
}

// contestFinishLocked 任务结束：记状态、落盘、启动下一个（调用时持有 contestMu）
func (a *App) contestFinishLocked(j *contestJob, state, msg string) {
	j.State, j.Err = state, msg
	st := map[string]any{"state": state, "error": msg}
	if state == "done" && j.Key != "" {
		st["key"] = j.Key
		a.contestRememberLocked(j.Key, j.ID)
	}
	_ = writeJSON(filepath.Join(j.Dir, "state.json"), st, 0o644)
	if a.contestRunning == j {
		a.contestRunning = nil
	}
	a.contestNextLocked()
}

func contestResultOK(dir string) bool {
	b, err := os.ReadFile(filepath.Join(dir, "result.json"))
	if err != nil {
		return false
	}
	var v struct {
		OK *bool `json:"ok"`
	}
	if json.Unmarshal(b, &v) != nil {
		return false
	}
	return v.OK == nil || *v.OK
}

// lastProgress progress.jsonl 的最后一行
func lastProgress(dir string) json.RawMessage {
	b, err := os.ReadFile(filepath.Join(dir, "progress.jsonl"))
	if err != nil {
		return nil
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	last := strings.TrimSpace(lines[len(lines)-1])
	if last == "" || !json.Valid([]byte(last)) {
		return nil
	}
	return json.RawMessage(last)
}

// contestSpeed 正在跑的任务的速度：每秒几局（rate）、开始跑了几秒（seconds）、还要几秒（eta）。速度取同一阶段第一行
// 到最后一行：第一行在第一局打完时写，第一局里有进程池启动的几秒，从 0 算会把速度算得太低。两行都有 seconds（包
// rev479 起）时用它当钟，否则用 at（写进度的时间，rev431 / rev474 也有）。进度最多一秒写一行，eta 扣掉最后一行写下
// 之后过去的时间。还算不出来（刚开始、只有一行）时返回 nil，页面用原来的估计
func contestSpeed(dir string, started, now time.Time) map[string]any {
	b, err := os.ReadFile(filepath.Join(dir, "progress.jsonl"))
	if err != nil {
		return nil
	}
	type row struct {
		Phase   string   `json:"phase"`
		Done    int      `json:"done"`
		Total   int      `json:"total"`
		Seconds *float64 `json:"seconds"`
		At      float64  `json:"at"`
	}
	var rows []row
	for _, line := range strings.Split(string(b), "\n") {
		var x row
		if line = strings.TrimSpace(line); line != "" && json.Unmarshal([]byte(line), &x) == nil {
			rows = append(rows, x)
		}
	}
	if len(rows) == 0 {
		return nil
	}
	last := rows[len(rows)-1]
	if last.Total <= 0 || last.Done <= 0 {
		return nil
	}
	rate := 0.0
	for _, first := range rows {
		if first.Phase != last.Phase {
			continue
		}
		dt := last.At - first.At
		if first.Seconds != nil && last.Seconds != nil {
			dt = *last.Seconds - *first.Seconds
		}
		if dt > 0 && last.Done > first.Done {
			rate = float64(last.Done-first.Done) / dt
		}
		break
	}
	if rate <= 0 {
		return nil
	}
	left := float64(last.Total-last.Done) / rate
	if last.At > 0 {
		left -= max(0, float64(now.UnixMilli())/1000-last.At)
	}
	return map[string]any{"rate": round1(rate), "seconds": round1(now.Sub(started).Seconds()), "eta": round1(max(0, left))}
}

func (a *App) handleContestGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !contestIDRe.MatchString(id) {
		fail(w, 404, "没有这个模拟")
		return
	}
	a.contestMu.Lock()
	j := a.contestJobs[id]
	var state, msg, dir string
	var started time.Time
	pos, eta := 0, 0.0
	if j != nil {
		state, msg, dir, started = j.State, j.Err, j.Dir, j.started
		if state == "queued" {
			for i, q := range a.contestQueue {
				if q == j {
					pos = i + 1
					if a.contestRunning != nil {
						pos++
					}
				}
			}
			eta = a.contestWaitLocked(j) + a.contestEstimateLocked(j.Runs)
		} else if state == "running" {
			eta = a.contestRunningLeftLocked()
		}
	}
	a.contestMu.Unlock()
	if j == nil { // 重启前的任务：看盘上的 state.json
		dir = filepath.Join(a.contestJobsDir(), id)
		b, err := os.ReadFile(filepath.Join(dir, "state.json"))
		if err != nil {
			fail(w, 404, "没有这个模拟")
			return
		}
		var st struct{ State, Error string }
		_ = json.Unmarshal(b, &st)
		state, msg = st.State, st.Error
	}
	out := map[string]any{"id": id, "state": state}
	switch state {
	case "queued":
		out["position"] = pos
		out["eta"] = round1(eta)
	case "running":
		if p := lastProgress(dir); p != nil {
			out["progress"] = p
		}
		if j != nil {
			out["eta"] = round1(eta)
			// 实时速度：有了就用它算还要几秒（比按最近任务的估计准）
			if sp := contestSpeed(dir, started, time.Now()); sp != nil {
				out["speed"] = sp
				out["eta"] = sp["eta"]
			}
		}
	case "done":
		b, err := os.ReadFile(filepath.Join(dir, "result.json"))
		if err != nil || !json.Valid(b) {
			out["state"], out["error"] = "failed", "结果读不出来，请重新模拟"
			break
		}
		out["result"] = json.RawMessage(b)
	default:
		out["error"] = msg
	}
	writeJSONResp(w, 200, out)
}

func (a *App) handleContestCancel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	a.contestMu.Lock()
	defer a.contestMu.Unlock()
	j := a.contestJobs[id]
	if j == nil {
		fail(w, 404, "没有这个模拟")
		return
	}
	switch j.State {
	case "queued":
		for i, q := range a.contestQueue {
			if q == j {
				a.contestQueue = append(a.contestQueue[:i], a.contestQueue[i+1:]...)
				break
			}
		}
		j.State = "canceled"
		a.contestFinishLocked(j, "canceled", "已取消")
	case "running":
		j.State = "canceled" // Wait 返回后记成 canceled
		j.cancel()
	}
	writeJSONResp(w, 200, map[string]any{"ok": true})
}

// contestRecover 启动时：上次没结束的任务标失败；超过 contestKeep 的任务目录删掉；还在的结果记进缓存
func (a *App) contestRecover() {
	ents, err := os.ReadDir(a.contestJobsDir())
	if err != nil {
		return
	}
	for _, e := range ents {
		dir := filepath.Join(a.contestJobsDir(), e.Name())
		if !e.IsDir() || !contestIDRe.MatchString(e.Name()) {
			continue
		}
		if info, err := e.Info(); err == nil && time.Since(info.ModTime()) > contestKeep {
			_ = os.RemoveAll(dir)
			continue
		}
		var st struct{ State, Key string }
		if err := readJSON(filepath.Join(dir, "state.json"), &st); os.IsNotExist(err) {
			_ = writeJSON(filepath.Join(dir, "state.json"), map[string]any{"state": "failed", "error": "服务重启了，请重新模拟"}, 0o644)
		} else if err == nil && st.State == "done" && st.Key != "" {
			a.contestMu.Lock()
			a.contestRememberLocked(st.Key, e.Name())
			a.contestMu.Unlock()
		}
	}
}

// ---------------------------------------------------------------- 校验
//
// 只收包「sim」任务认得的字段，数值卡范围，id 只收字母数字和 _-；job.json 由这里重新组装。

var contestIDField = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)

// 定制编号是效果拼出来的，比卡牌编号长得多（目录里最长 334 字符），单独放宽
var contestCustomizeID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,400}$`)

func intIn(v any, lo, hi int, name string) (int, error) {
	f, ok := v.(float64)
	if !ok || f != float64(int(f)) || int(f) < lo || int(f) > hi {
		return 0, fmt.Errorf("%s 要是 %d–%d 的整数", name, lo, hi)
	}
	return int(f), nil
}

func idField(v any, name string) (string, error) {
	s, ok := v.(string)
	if !ok || !contestIDField.MatchString(s) {
		return "", fmt.Errorf("%s 不对", name)
	}
	return s, nil
}

func vdv(v any, lo, hi int, name string) (map[string]any, error) {
	m, ok := v.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("%s 要有 vocal、dance、visual", name)
	}
	out := map[string]any{}
	for _, k := range []string{"vocal", "dance", "visual"} {
		n, err := intIn(m[k], lo, hi, name+"."+k)
		if err != nil {
			return nil, err
		}
		out[k] = n
	}
	return out, nil
}

func contestCards(v any, name string) ([]any, error) {
	if v == nil {
		return []any{}, nil
	}
	xs, ok := v.([]any)
	if !ok || len(xs) > 6 {
		return nil, fmt.Errorf("%s 最多 6 张", name)
	}
	out := []any{}
	for i, x := range xs {
		m, ok := x.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("%s 格式不对", name)
		}
		id, err := idField(m["id"], name+" 的卡")
		if err != nil {
			return nil, err
		}
		c := map[string]any{"id": id}
		if m["upgrade_count"] != nil {
			n, err := intIn(m["upgrade_count"], 0, 3, "强化次数")
			if err != nil {
				return nil, err
			}
			c["upgrade_count"] = n
		}
		if cs, ok := m["customizes"].([]any); ok && len(cs) > 0 {
			if len(cs) > 8 {
				return nil, fmt.Errorf("定制太多了")
			}
			var cus []any
			for _, x := range cs {
				cm, ok := x.(map[string]any)
				if !ok {
					return nil, fmt.Errorf("定制格式不对")
				}
				cid, ok := cm["id"].(string)
				if !ok || !contestCustomizeID.MatchString(cid) {
					return nil, fmt.Errorf("%s第 %d 张卡（%s）的定制编号不对", name, i+1, id)
				}
				n, err := intIn(cm["customize_count"], 1, 5, "定制次数")
				if err != nil {
					return nil, err
				}
				cus = append(cus, map[string]any{"id": cid, "customize_count": n})
			}
			c["customizes"] = cus
		}
		out = append(out, c)
	}
	return out, nil
}

func validateContestJob(body map[string]any, seasons *contestSeasons) (map[string]any, error) {
	sid, err := idField(body["season_id"], "赛季")
	if err != nil {
		return nil, err
	}
	var season *contestSeason
	for i := range seasons.Seasons {
		if seasons.Seasons[i].ID == sid {
			season = &seasons.Seasons[i]
		}
	}
	if season == nil {
		return nil, errors.New("没有这个赛季")
	}
	stage, err := intIn(body["stage"], 0, len(season.Stages)-1, "舞台")
	if err != nil {
		return nil, err
	}
	maxRuns := seasons.MaxRuns
	if maxRuns == 0 {
		maxRuns = 2000
	}
	runs, err := intIn(body["runs"], 10, maxRuns, "局数")
	if err != nil {
		return nil, err
	}
	support, err := intIn(body["support_permyriad"], 0, 2000, "支援加成（万分比）")
	if err != nil {
		return nil, err
	}
	seed := contestSeedDefault
	if body["seed_base"] != nil {
		if seed, err = intIn(body["seed_base"], 0, 1<<31-1, "seed_base"); err != nil {
			return nil, err
		}
	}
	lo, ok := body["loadout"].(map[string]any)
	if !ok {
		return nil, errors.New("缺编成")
	}
	idol, err := idField(lo["idol_card_id"], "偶像卡")
	if err != nil {
		return nil, err
	}
	params, err := vdv(lo["params"], 0, 6000, "参数")
	if err != nil {
		return nil, err
	}
	stamina, err := intIn(lo["stamina"], 1, 200, "体力")
	if err != nil {
		return nil, err
	}
	out := map[string]any{"idol_card_id": idol, "params": params, "stamina": stamina}
	if lo["bonus_permils"] != nil {
		b, err := vdv(lo["bonus_permils"], 0, 100000, "加成（千分比）")
		if err != nil {
			return nil, err
		}
		out["bonus_permils"] = b
	}
	items := []any{}
	if lo["items"] != nil {
		xs, ok := lo["items"].([]any)
		if !ok || len(xs) > 4 {
			return nil, errors.New("P 道具最多 4 个")
		}
		for _, x := range xs {
			id, err := idField(x, "P 道具")
			if err != nil {
				return nil, err
			}
			items = append(items, id)
		}
	}
	out["items"] = items
	if out["main_cards"], err = contestCards(lo["main_cards"], "主回忆技能卡"); err != nil {
		return nil, err
	}
	if out["sub_cards"], err = contestCards(lo["sub_cards"], "副回忆技能卡"); err != nil {
		return nil, err
	}
	return map[string]any{"kind": "sim", "season_id": sid, "stage": stage, "runs": runs,
		"seed_base": seed, "support_permyriad": support, "loadout": out}, nil
}

// contestGC 定期清理：内存里结束超过 contestKeep 的任务删掉，盘上超过 contestKeep 的任务目录删掉（运行中、排队中的不动）
func (a *App) contestGC(now time.Time) {
	a.contestMu.Lock()
	live := map[string]bool{}
	for id, j := range a.contestJobs {
		if j.State == "queued" || j.State == "running" {
			live[id] = true
			continue
		}
		if now.Sub(j.created) > contestKeep {
			delete(a.contestJobs, id)
			_ = os.RemoveAll(j.Dir)
		}
	}
	for key, id := range a.contestDone {
		if _, err := os.Stat(filepath.Join(a.contestJobsDir(), id)); err != nil {
			delete(a.contestDone, key)
		}
	}
	a.contestMu.Unlock()
	ents, err := os.ReadDir(a.contestJobsDir())
	if err != nil {
		return
	}
	for _, e := range ents {
		if !e.IsDir() || !contestIDRe.MatchString(e.Name()) || live[e.Name()] {
			continue
		}
		if info, err := e.Info(); err == nil && now.Sub(info.ModTime()) > contestKeep {
			_ = os.RemoveAll(filepath.Join(a.contestJobsDir(), e.Name()))
		}
	}
}

// contestGCLoop 每小时清理一次
func (a *App) contestGCLoop(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			a.contestGC(now)
		}
	}
}
