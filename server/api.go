package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"gkbench/server/gktools"
)

type App struct {
	store *Store
	pool  *Pool

	jobsMu sync.Mutex
	jobs   map[string]*Job

	hostedMu sync.Mutex
	hosted   map[string]*Hosted

	assistMu   sync.Mutex
	assists    map[string]*AssistSession // 出牌助手的会话（assist.go）
	assistPick func() assistCaller       // 测试里换成假的引擎子进程；nil 时用 pool

	contest           ContestConf // 竞技场模拟包（contest.go）
	contestMu         sync.Mutex
	contestJobs       map[string]*contestJob
	contestQueue      []*contestJob
	contestRunning    *contestJob
	contestRecent     []contestTiming                                 // 最近跑完的任务的用时（预计时间用，contest.go）
	contestCmd        func(ctx context.Context, dir string) *exec.Cmd // 测试里换成假的；nil 时跑真的包
	contestTimeout    time.Duration                                   // 0：120 秒
	contestQueueMax   int                                             // 0：20
	contestMasterOnce sync.Once                                       // 赛季数据自动更新（contest_master.go）
	contestMasterM    *contestMaster

	contestDone map[string]string // 跑完的模拟：任务内容和数据版本 → 任务 id（contest.go contestKey）

	codes *Worker // 编成码的子进程（contest_code.go）；nil 时接口回 503

	gktoolsMu  sync.Mutex
	gktoolsIDs *gktools.Store // 竞技场导入 gktools 链接用的编号表（contest_import.go）；nil 时第一次用到再建

	engineInfo any
	github     githubConf
}

// ---------------------------------------------------------------- 工具

func writeJSONResp(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSONResp(w, code, map[string]any{"detail": msg})
}

func newID(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func now() string { return time.Now().UTC().Format(time.RFC3339) }

// ---------------------------------------------------------------- 身份

type ctxKey struct{}

func (a *App) userOf(r *http.Request) (string, string) {
	tok := ""
	if h := r.Header.Get("Authorization"); strings.HasPrefix(strings.ToLower(h), "bearer ") {
		tok = strings.TrimSpace(h[7:])
	}
	if tok == "" {
		tok = r.URL.Query().Get("token")
	}
	if tok == "" {
		if c, err := r.Cookie("gkb_token"); err == nil {
			tok = c.Value
		}
	}
	if tok == "" {
		return "", ""
	}
	return a.store.lookupToken(tok), tok
}

// ---------------------------------------------------------------- 题库

func (a *App) handleMe(w http.ResponseWriter, r *http.Request, u string) {
	out := map[string]any{"user": u, "engine": a.engineInfo}
	out["has_password"] = a.hasPassword(u)
	out["admin"] = isAdmin(u)
	if p := a.store.userProfile(u); p != nil {
		out["github"], out["name"], out["avatar"] = p.Login, p.Name, p.Avatar
	}
	writeJSONResp(w, 200, out)
}

func (a *App) handleSets(w http.ResponseWriter, r *http.Request, u string) {
	out := []map[string]any{}
	cfg := a.store.SetConfigs()
	for _, s := range a.store.Sets() {
		seeds := a.store.Seeds(s)
		dev, test := 0, 0
		for _, rows := range seeds {
			for _, row := range rows {
				if row.Split == "test" {
					test++
				} else {
					dev++
				}
			}
		}
		var idols []string // 题里出现的偶像卡，按出现顺序去重，首页画头像用
		seen := map[string]bool{}
		for _, p := range a.store.Problems(s) {
			if id, _ := tagsOf(p)["idol"].(string); id != "" && !seen[id] {
				seen[id] = true
				idols = append(idols, id)
			}
		}
		c := cfg[s]
		out = append(out, map[string]any{"set": s, "problems": len(a.store.Problems(s)), "seeds": map[string]int{"dev": dev, "test": test},
			"template_seeds": TemplateSeeds, "idols": idols, "runs": len(a.store.Runs(s)), "public_seeds": c.PublicSeeds,
			"title": c.Title, "blurb": c.Blurb, "owner": c.Owner, "status": c.status(), "created": c.Created,
			"scenes": a.store.sceneCounts(s), "algos": a.store.algosOf(s), "can_edit": canEdit(c, u),
			"core": c.Core, "core_seeds": c.CoreSeeds})
	}
	writeJSONResp(w, 200, out)
}

// 题集里的题：题模板（审查存档原样）+ 便于展示的 name、family、tags + 每个固定种子的公开信息（不含种子本身）
func (a *App) handleProblems(w http.ResponseWriter, r *http.Request, u string) {
	set := r.PathValue("set")
	seeds := a.store.Seeds(set)
	core, _ := a.store.SetConfigs()[set].coreSet()
	out := []map[string]any{}
	for _, p := range a.store.Problems(set) {
		id, _ := p["id"].(string)
		rows := []map[string]any{}
		for _, s := range seeds[id] {
			row := map[string]any{"index": s.Index, "split": s.Split, "label": s.Label}
			if !secretSplit(s.Split) { // 种子只有约 21 亿种，exam_sha 和固定种子题编号都能穷举反推出种子
				row["exam_sha"], row["fixed_id"] = seedSha(s.Seed), s.FixedID
			}
			rows = append(rows, row)
		}
		out = append(out, map[string]any{"id": id, "name": nameOf(p), "family": metaOf(p)["family"], "tags": tagsOf(p),
			"scene": a.store.sceneOf(p), "archive": p, "seeds": rows, "core": core[id]})
	}
	writeJSONResp(w, 200, out)
}

// 开发集种子（本地跑要用）：题集开了 public_seeds 时谁都能下载，否则要令牌。测试集种子永不下发。
func (a *App) handleSeeds(w http.ResponseWriter, r *http.Request, u string) {
	set := r.PathValue("set")
	if u == "" && !a.store.SetConfigs()[set].PublicSeeds {
		fail(w, http.StatusUnauthorized, "这套题的种子没有公开，需要令牌")
		return
	}
	out := map[string][]SeedRow{}
	for pid, rows := range a.store.Seeds(set) {
		for _, s := range rows {
			if s.Split != "test" {
				out[pid] = append(out[pid], s)
			}
		}
	}
	writeJSONResp(w, 200, map[string]any{"schema": "gkbench.seeds.v2", "set": set, "problems": out})
}

// ---------------------------------------------------------------- 运行

func (a *App) handleRuns(w http.ResponseWriter, r *http.Request, u string) {
	writeJSONResp(w, 200, a.store.Runs(r.URL.Query().Get("set")))
}

func (a *App) handleRun(w http.ResponseWriter, r *http.Request, u string) {
	run := r.PathValue("run")
	info, err := a.store.RunInfo(run)
	if err != nil {
		fail(w, 404, "没有这次运行")
		return
	}
	idx, err := a.store.Index(run)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	secret := info["template_seeds"] != nil
	for i := range idx {
		idx[i].StepMs = nil
		if secret {
			idx[i].ExamSha = ""
		}
	}
	info["episodes"] = idx
	if d := algoDoc(info); d != nil {
		info["about"] = d
	}
	writeJSONResp(w, 200, info)
}

func (a *App) handleEpisode(w http.ResponseWriter, r *http.Request, u string) {
	run, pid := r.PathValue("run"), r.PathValue("id")
	si, err := strconv.Atoi(r.PathValue("seed"))
	if err != nil || !a.store.validName(run) {
		fail(w, 400, "参数不对")
		return
	}
	var found map[string]any // 逐局追加的运行里同一局可能重打过，取最后一次
	_ = ReadEpisodes(filepath.Join(a.store.RunDir(run), "episodes.jsonl.zst"), func(e map[string]any) bool {
		if e["id"] == pid && int(num(e["seed_index"])) == si {
			found = e
		}
		return true
	})
	if found == nil {
		fail(w, 404, "没有这一局")
		return
	}
	// 保密种子（测试集、题模板的固定种子）的逐步记录会暴露抽牌顺序，不公开；exam_sha 能穷举反推出种子，一律不下发
	if split := str(found["seed_split"]); secretSplit(split) {
		if u == "" {
			fail(w, http.StatusForbidden, "保密种子的逐步记录不公开，登录后可看")
			return
		}
		delete(found, "exam_sha")
		delete(found, "fixed_id")
	}
	// 只给裁判看的字段不下发到网页
	if steps, ok := found["steps"].([]any); ok {
		for _, st := range steps {
			if m, ok := st.(map[string]any); ok {
				delete(m, "private")
			}
		}
	}
	writeJSONResp(w, 200, found)
}

func (a *App) handleLeaderboard(w http.ResponseWriter, r *http.Request, u string) {
	q := r.URL.Query()
	kind := q.Get("kind")
	if kind == "" {
		kind = q.Get("mode") // 旧参数名
	}
	rows, err := a.store.Leaderboard(q.Get("set"), q.Get("base"), q.Get("group"), kind, q.Get("scope"))
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSONResp(w, 200, rows)
}

// ---------------------------------------------------------------- 上传（后台核对）

type Job struct {
	Job      string           `json:"job"`
	Run      string           `json:"run"`
	Status   string           `json:"status"` // queued running done rejected error
	Done     int              `json:"done"`
	Total    int              `json:"total"`
	Accepted int              `json:"accepted"`
	Rejected []map[string]any `json:"rejected"`
	Error    string           `json:"error,omitempty"`
	Added    []map[string]any `json:"added,omitempty"` // 上传题时：收下的题
	user     string
	mu       sync.Mutex
}

func (j *Job) snapshot() map[string]any {
	j.mu.Lock()
	defer j.mu.Unlock()
	rej := j.Rejected
	if len(rej) > 50 {
		rej = rej[:50]
	}
	return map[string]any{"job": j.Job, "run": j.Run, "status": j.Status, "done": j.Done, "total": j.Total,
		"accepted": j.Accepted, "rejected": rej, "error": j.Error, "added": j.Added}
}

func (a *App) handleUpload(w http.ResponseWriter, r *http.Request, u string) {
	r.Body = http.MaxBytesReader(w, r.Body, 256<<20)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		fail(w, 400, "表单不对："+err.Error())
		return
	}
	readPart := func(name string) ([]byte, error) {
		f, _, err := r.FormFile(name)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return io.ReadAll(f)
	}
	runRaw, err1 := readPart("run_json")
	epsRaw, err2 := readPart("episodes")
	if err1 != nil || err2 != nil {
		fail(w, 400, "要两个文件：run_json、episodes")
		return
	}
	var info map[string]any
	if json.Unmarshal(runRaw, &info) != nil || info["schema"] != "gkbench.run.v2" {
		fail(w, 400, "run.json 格式不对（要 gkbench.run.v2）")
		return
	}
	// 保密种子的运行：只有管理员（手里有保密种子、在自己机器上跑）能整次上传；别人只能托管跑
	if info["kind"] == "template" {
		if !isAdmin(u) {
			fail(w, 403, "题模板（保密种子）的成绩只能托管跑（gkbench eval），不能上传整次运行")
			return
		}
		if info["template_seeds"] != TemplateSeedsVersion {
			fail(w, 400, "保密种子运行要带 template_seeds="+TemplateSeedsVersion)
			return
		}
	}
	if privileged(info) && !isAdmin(u) {
		fail(w, 403, "看种子的理论上限只能由管理员上传")
		return
	}
	if n, err := countEpisodeLines(epsRaw, maxRunUploadEpisodes); err != nil {
		fail(w, 400, "episodes.jsonl.zst 读不了："+err.Error())
		return
	} else if n > maxRunUploadEpisodes {
		fail(w, 413, fmt.Sprintf("一次最多传 %d 局，请分批（新版 gkbench upload 会自动按题分批）", maxRunUploadEpisodes))
		return
	}
	runID := slug(fmt.Sprintf("%v-%s", info["run"], u))
	if _, err := os.Stat(a.store.RunDir(runID)); err == nil {
		fail(w, 409, "已经有运行 "+runID)
		return
	}
	a.jobsMu.Lock()
	for _, j := range a.jobs {
		if j.Run == runID && (j.Status == "queued" || j.Status == "running") {
			a.jobsMu.Unlock()
			fail(w, 409, "这次运行正在核对")
			return
		}
	}
	job := &Job{Job: newID(6), Run: runID, Status: "queued", user: u, Rejected: []map[string]any{}}
	a.jobs[job.Job] = job
	a.jobsMu.Unlock()
	tmp := filepath.Join(a.store.Data, "tmp", job.Job+".jsonl.zst")
	_ = os.MkdirAll(filepath.Dir(tmp), 0o755)
	if err := os.WriteFile(tmp, epsRaw, 0o600); err != nil {
		fail(w, 500, err.Error())
		return
	}
	go a.verify(job, info, tmp, u)
	writeJSONResp(w, 202, job.snapshot())
}

func (a *App) handleJob(w http.ResponseWriter, r *http.Request, u string) {
	a.jobsMu.Lock()
	j := a.jobs[r.PathValue("job")]
	a.jobsMu.Unlock()
	if j == nil || j.user != u {
		fail(w, 404, "没有这个任务")
		return
	}
	writeJSONResp(w, 200, j.snapshot())
}

func (a *App) verify(j *Job, info map[string]any, tmp string, u string) {
	defer os.Remove(tmp)
	info["set"] = canonicalSet(fmt.Sprint(info["set"]))
	set := fmt.Sprint(info["set"])
	setJob := func(f func()) { j.mu.Lock(); f(); j.mu.Unlock() }
	setJob(func() { j.Status = "running" })
	var eps []map[string]any
	if err := ReadEpisodes(tmp, func(e map[string]any) bool { eps = append(eps, e); return true }); err != nil {
		setJob(func() { j.Status, j.Error = "error", "读不了 episodes："+err.Error() })
		return
	}
	setJob(func() { j.Total = len(eps) })
	template := info["kind"] == "template"
	seeds := a.store.Seeds(set)
	if template { // 按服务器上的保密种子核对：格子号就是种子在这组里的下标
		ts, err := a.store.TemplateSeeds(set)
		if err != nil {
			setJob(func() { j.Status, j.Error = "error", "读不了保密种子："+err.Error() })
			return
		}
		seeds = map[string][]SeedRow{}
		for pid, l := range ts {
			for i, s := range l.Seeds {
				seeds[pid] = append(seeds[pid], SeedRow{Index: i, Seed: s, Split: "template", Label: "保密"})
			}
		}
	}
	ok := make([]bool, len(eps))
	reasons := make([]string, len(eps))
	// 多个引擎子进程并行核对
	work := make(chan int)
	var wg sync.WaitGroup
	for _, wk := range a.pool.workers {
		wg.Add(1)
		go func(wk *Worker) {
			defer wg.Done()
			for i := range work {
				e := eps[i]
				reasons[i] = a.check(wk, set, seeds, e)
				ok[i] = reasons[i] == ""
				setJob(func() {
					j.Done++
					if ok[i] {
						j.Accepted++
					} else {
						j.Rejected = append(j.Rejected, map[string]any{"id": e["id"], "seed_index": e["seed_index"], "reason": reasons[i]})
					}
				})
			}
		}(wk)
	}
	for i := range eps {
		work <- i
	}
	close(work)
	wg.Wait()
	var accepted []map[string]any
	for i, e := range eps {
		if ok[i] {
			e["run"] = j.Run
			accepted = append(accepted, e)
		}
	}
	if len(accepted) == 0 {
		setJob(func() { j.Status = "rejected" })
		return
	}
	// 上传的成绩一律是 self（自报）：服务器核对过分数，但证明不了算法没偷看种子；by 以令牌为准。
	// 例外：管理员在自己机器上跑的保密种子运行记为 internal（内置）；看种子的理论上限也是 internal
	mode := "self"
	if template || privileged(info) {
		mode = "internal"
	}
	if info["mode"] != mode && info["mode"] != nil {
		info["claimed_mode"] = info["mode"]
	}
	kind := "fixed"
	if template {
		kind = "template"
	}
	if !isAdmin(u) { // 「固定机器计时」只有管理员的评测机能声明
		delete(info, "fixed_machine")
		delete(info, "submission")
	}
	withAbout(info, info["about"]) // 整次上传的 run.json 里带的算法说明（含 family / family_name）和托管一样展开、限长
	info["run"], info["by"], info["mode"], info["uploaded"], info["kind"] = j.Run, u, mode, now(), kind
	info["verified"] = map[string]any{"accepted": len(accepted), "rejected": len(eps) - len(accepted), "engine": a.engineInfo}
	a.store.mu.Lock()
	err := a.store.WriteRun(j.Run, info, accepted)
	if err == nil {
		_ = writeJSON(filepath.Join(a.store.RunDir(j.Run), "rejected.json"), j.snapshot()["rejected"], 0o644)
	}
	a.store.mu.Unlock()
	if err != nil {
		setJob(func() { j.Status, j.Error = "error", err.Error() })
		return
	}
	setJob(func() { j.Status = "done" })
	log.Printf("上传 %s：收下 %d / %d", j.Run, len(accepted), len(eps))
}

// check 返回空字符串表示通过，否则是拒收原因
func (a *App) check(wk *Worker, set string, seeds map[string][]SeedRow, e map[string]any) string {
	pid := fmt.Sprint(e["id"])
	si := int(num(e["seed_index"]))
	var row *SeedRow
	for i := range seeds[pid] {
		if seeds[pid][i].Index == si {
			row = &seeds[pid][i]
		}
	}
	switch {
	case e["schema"] != "gkbench.episode.v2" || row == nil:
		return "没有这道题或种子"
	case row.Split == "test":
		return "测试集只能托管跑"
	case e["exam_sha"] != seedSha(row.Seed):
		return "种子哈希不符"
	}
	prob, err := a.store.Problem(set, pid)
	if err != nil {
		return "读不了题目"
	}
	rep, _, err := wk.Call(map[string]any{"op": "replay", "problem": prob, "seed": row.Seed, "episode": e})
	if err != nil {
		return "引擎出错：" + err.Error()
	}
	if v, _ := rep["verdict"].(bool); !v {
		return fmt.Sprint(rep["reason"])
	}
	// 题的身份信息以服务器的题库为准
	e["fixed_id"], e["family"], e["name"], e["tags"] = row.FixedID, metaOf(prob)["family"], nameOf(prob), tagsOf(prob)
	return ""
}

// ---------------------------------------------------------------- 我的

func (a *App) handleMyRuns(w http.ResponseWriter, r *http.Request, u string) {
	out := []map[string]any{}
	for _, info := range a.store.Runs("") {
		if info["by"] == u {
			out = append(out, info)
		}
	}
	writeJSONResp(w, 200, out)
}

func (a *App) handleMyJobs(w http.ResponseWriter, r *http.Request, u string) {
	a.jobsMu.Lock()
	var js []*Job
	for _, j := range a.jobs {
		if j.user == u {
			js = append(js, j)
		}
	}
	a.jobsMu.Unlock()
	out := []map[string]any{}
	for _, j := range js {
		out = append(out, j.snapshot())
	}
	writeJSONResp(w, 200, out)
}

// secretSplit 种子保密的局：测试集、题模板的固定种子
func secretSplit(split string) bool { return split == "test" || split == "template" }
