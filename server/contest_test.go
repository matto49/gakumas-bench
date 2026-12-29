package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// 竞技场接口（contest.go）。测试只用假的包目录：最小的 contest.json 和 PACKAGE，不用真的模拟包。

const fakeContestJSON = `{
 "PvpRateConfig": [
  {"id": "pvp_rate_config-9", "description": "S9", "secretField": 1, "stages": [
   {"stageType": "PvpRateStageType__1", "planType": "ProducePlanType_Common", "turn": 12, "produceItemIds": ["pitem_a"], "vocal": 356, "dance": 267, "visual": 267, "bgmAssetId": "x"},
   {"stageType": "PvpRateStageType__2", "planType": "ProducePlanType_Plan2", "turn": 12, "produceItemIds": ["pitem_b"], "vocal": 300, "dance": 300, "visual": 300},
   {"stageType": "PvpRateStageType__3", "planType": "ProducePlanType_Plan2", "turn": 8, "produceItemIds": [], "vocal": 100, "dance": 200, "visual": 300}]},
  {"id": "pvp_rate_config-56", "description": "S56", "stages": [
   {"stageType": "PvpRateStageType__1", "planType": "ProducePlanType_Plan1", "turn": 10, "produceItemIds": ["pitem_c"], "vocal": 1, "dance": 2, "visual": 3}]}
 ],
 "PvpRateCommonProduceCard": [],
 "PvpRateUnitSlotUnlock": []
}`

// fakeContestRoot 一个假的包目录
func fakeContestRoot(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "GKMSContest", "master")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "contest.json"), []byte(fakeContestJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(root, "PACKAGE"), []byte("3ad8f9b rev431 S56 2026-11-16\n"), 0o644)
	return root
}

func TestContestSeasonsWhitelistedAndNewestFirst(t *testing.T) {
	app, h, _ := routesApp(t)
	app.contest = ContestConf{Root: fakeContestRoot(t), Python: "python3"}
	w := serve(h, "GET", "/api/contest/seasons")
	if w.Code != 200 {
		t.Fatalf("code %d: %s", w.Code, w.Body)
	}
	var got struct {
		Package string           `json:"package"`
		Seasons []map[string]any `json:"seasons"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Package != "3ad8f9b rev431 S56 2026-11-16" {
		t.Fatalf("package %q", got.Package)
	}
	if len(got.Seasons) != 2 || got.Seasons[0]["id"] != "pvp_rate_config-56" || got.Seasons[1]["id"] != "pvp_rate_config-9" {
		t.Fatalf("seasons order %v", got.Seasons)
	}
	if _, ok := got.Seasons[1]["secretField"]; ok {
		t.Fatal("season field not whitelisted")
	}
	stages := got.Seasons[1]["stages"].([]any)
	if len(stages) != 3 {
		t.Fatalf("stages %v", stages)
	}
	st := stages[0].(map[string]any)
	if _, ok := st["bgmAssetId"]; ok {
		t.Fatal("stage field not whitelisted")
	}
	for _, k := range []string{"stageType", "planType", "turn", "produceItemIds", "vocal", "dance", "visual"} {
		if _, ok := st[k]; !ok {
			t.Fatalf("stage misses %s: %v", k, st)
		}
	}
	if st["turn"].(float64) != 12 || st["planType"] != "ProducePlanType_Common" {
		t.Fatalf("stage values %v", st)
	}
}

func TestContestUnavailableWithoutPackage(t *testing.T) {
	app, h, _ := routesApp(t)
	app.contest = ContestConf{}
	if w := serve(h, "GET", "/api/contest/seasons"); w.Code != 503 {
		t.Fatalf("no root: code %d", w.Code)
	}
	app.contest = ContestConf{Root: t.TempDir(), Python: "python3"}
	if w := serve(h, "GET", "/api/contest/seasons"); w.Code != 503 {
		t.Fatalf("empty root: code %d", w.Code)
	}
}

// ---------------------------------------------------------------- 模拟任务

// fakeContest 把模拟子进程换成 sh 脚本：script 在任务目录里运行，可以读 job.json、写 progress.jsonl / result.json
func fakeContest(t *testing.T, script string) (*App, http.Handler, string) {
	t.Helper()
	app, h, data := routesApp(t)
	app.contest = ContestConf{Root: fakeContestRoot(t), Python: "python3"}
	app.contestCmd = func(ctx context.Context, dir string) *exec.Cmd {
		c := exec.CommandContext(ctx, "sh", "-c", script)
		c.Dir = dir
		return c
	}
	return app, h, data
}

const okWorker = `printf '{"done":1,"total":2}\n' > progress.jsonl; printf '{"ok":true,"stats":{"n":10,"mean":123}}' > result.json`

var simIP int

func postSim(h http.Handler, body, ip string) *httptest.ResponseRecorder {
	if ip == "" {
		simIP++
		ip = fmt.Sprintf("10.9.0.%d", simIP%250+1)
	}
	return doAssist(h, "POST", "/api/contest/sims", body, ip)
}

func validSim() map[string]any {
	return map[string]any{
		"season_id": "pvp_rate_config-9", "stage": 1, "runs": 100, "support_permyriad": 188,
		"loadout": map[string]any{
			"idol_card_id": "i_card-hmsz-3-020", "stamina": 52,
			"params":     map[string]any{"vocal": 3791, "dance": 1504, "visual": 2114},
			"items":      []any{"pitem_01-3-341-0"},
			"main_cards": []any{map[string]any{"id": "p_card-01-ido-3_241", "upgrade_count": 1, "customizes": []any{map[string]any{"id": "c1", "customize_count": 1}}}},
			"sub_cards":  []any{map[string]any{"id": "p_card-00-sup-3_093"}},
			"evil":       "drop me",
		},
		"kind": "optimize",
	}
}

func simBody(m map[string]any) string { b, _ := json.Marshal(m); return string(b) }

// waitSim 轮询到不再是 queued / running
func waitSim(t *testing.T, h http.Handler, id string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		w := serve(h, "GET", "/api/contest/sims/"+id)
		var v map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &v)
		if s := v["state"]; s != "queued" && s != "running" {
			return v
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatalf("sim %s never finished", id)
	return nil
}

func TestContestSimRunsAndReturnsResult(t *testing.T) {
	_, h, data := fakeContest(t, okWorker)
	w := postSim(h, simBody(validSim()), "")
	if w.Code != 200 {
		t.Fatalf("code %d: %s", w.Code, w.Body)
	}
	var rep struct {
		ID       string `json:"id"`
		Position int    `json:"position"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	if len(rep.ID) < 16 {
		t.Fatalf("id %q", rep.ID)
	}
	v := waitSim(t, h, rep.ID)
	if v["state"] != "done" {
		t.Fatalf("state %v", v)
	}
	if v["result"].(map[string]any)["stats"].(map[string]any)["mean"].(float64) != 123 {
		t.Fatalf("result %v", v["result"])
	}
	// job.json 由服务器重新组装：kind 固定 sim，多余字段丢掉
	b, err := os.ReadFile(filepath.Join(data, "contest", "jobs", rep.ID, "job.json"))
	if err != nil {
		t.Fatal(err)
	}
	var job map[string]any
	_ = json.Unmarshal(b, &job)
	if job["kind"] != "sim" {
		t.Fatalf("kind %v", job["kind"])
	}
	if _, ok := job["loadout"].(map[string]any)["evil"]; ok {
		t.Fatal("unknown loadout field kept")
	}
	if job["seed_base"] == nil {
		t.Fatal("seed_base default missing")
	}
}

// 同一份编成、同样局数、同一版数据：结果直接给，不再跑；改了编成、局数或换了包才重跑。重启后也认得
func TestContestSimSameJobIsNotRunAgain(t *testing.T) {
	app, h, data := fakeContest(t, `echo x >> ../../ran; `+okWorker)
	ran := func() int {
		b, _ := os.ReadFile(filepath.Join(data, "contest", "ran"))
		return strings.Count(string(b), "x")
	}
	submit := func(h http.Handler, m map[string]any) (string, bool) {
		t.Helper()
		w := postSim(h, simBody(m), "")
		var rep struct {
			ID     string `json:"id"`
			Cached bool   `json:"cached"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &rep)
		if w.Code != 200 || waitSim(t, h, rep.ID)["state"] != "done" {
			t.Fatalf("code %d: %s", w.Code, w.Body)
		}
		return rep.ID, rep.Cached
	}
	first, cached := submit(h, validSim())
	if again, hit := submit(h, validSim()); cached || !hit || again != first || ran() != 1 {
		t.Fatalf("again %s hit %v ran %d", again, hit, ran())
	}
	more := validSim()
	more["runs"] = 200
	if id, hit := submit(h, more); hit || id == first || ran() != 2 {
		t.Fatalf("more runs: hit %v ran %d", hit, ran())
	}
	// 重启：内存里的没了，从盘上的 state.json 认回来
	app.contestJobs, app.contestDone = nil, nil
	app.contestRecover()
	if id, hit := submit(h, validSim()); !hit || id != first || ran() != 2 {
		t.Fatalf("after restart: hit %v ran %d", hit, ran())
	}
	// 换了包：结果可能不一样，重跑
	_ = os.WriteFile(filepath.Join(app.contest.Root, "PACKAGE"), []byte("aaaaaaa rev607 S58 2026-12-17\n"), 0o644)
	if _, hit := submit(h, validSim()); hit || ran() != 3 {
		t.Fatalf("new package: hit %v ran %d", hit, ran())
	}
	// 结果被清掉了：重跑
	_ = os.RemoveAll(filepath.Join(data, "contest", "jobs"))
	if _, hit := submit(h, validSim()); hit || ran() != 4 {
		t.Fatalf("result gone: hit %v ran %d", hit, ran())
	}
}

func TestContestSimRejectsBadInput(t *testing.T) {
	_, h, _ := fakeContest(t, okWorker)
	bad := []func(m map[string]any){
		func(m map[string]any) { m["runs"] = 5 },
		func(m map[string]any) { m["runs"] = 2001 },
		func(m map[string]any) { m["stage"] = 3 },
		func(m map[string]any) { m["season_id"] = "pvp_rate_config-99" },
		func(m map[string]any) { m["season_id"] = "../../etc" },
		func(m map[string]any) { m["support_permyriad"] = 2001 },
		func(m map[string]any) { m["loadout"].(map[string]any)["stamina"] = 0 },
		func(m map[string]any) { m["loadout"].(map[string]any)["params"].(map[string]any)["vocal"] = 6001 },
		func(m map[string]any) { m["loadout"].(map[string]any)["params"].(map[string]any)["dance"] = 1.5 },
		func(m map[string]any) { m["loadout"].(map[string]any)["idol_card_id"] = "a;rm -rf" },
		func(m map[string]any) { m["loadout"].(map[string]any)["items"] = []any{"a", "b", "c", "d", "e"} },
		func(m map[string]any) {
			cs := []any{}
			for i := 0; i < 7; i++ {
				cs = append(cs, map[string]any{"id": "p_card-x"})
			}
			m["loadout"].(map[string]any)["main_cards"] = cs
		},
	}
	for i, f := range bad {
		m := validSim()
		f(m)
		if w := postSim(h, simBody(m), ""); w.Code != 400 {
			t.Fatalf("case %d: code %d %s", i, w.Code, w.Body)
		}
	}
}

func TestContestSimOneActivePerIP(t *testing.T) {
	_, h, _ := fakeContest(t, "sleep 1; "+okWorker)
	if w := postSim(h, simBody(validSim()), "10.8.0.1"); w.Code != 200 {
		t.Fatalf("first %d", w.Code)
	}
	if w := postSim(h, simBody(validSim()), "10.8.0.1"); w.Code != 429 {
		t.Fatalf("second same ip %d", w.Code)
	}
	if w := postSim(h, simBody(validSim()), "10.8.0.2"); w.Code != 200 {
		t.Fatalf("other ip %d", w.Code)
	}
}

func TestContestSimQueueFull(t *testing.T) {
	app, h, _ := fakeContest(t, "sleep 2; "+okWorker)
	app.contestQueueMax = 2
	codes := []int{}
	for i := 0; i < 4; i++ {
		codes = append(codes, postSim(h, simBody(validSim()), "").Code)
	}
	// 1 个在跑 + 2 个排队，第 4 个满了
	if fmt.Sprint(codes) != "[200 200 200 429]" {
		t.Fatalf("codes %v", codes)
	}
}

func TestContestSimCancelRunning(t *testing.T) {
	_, h, _ := fakeContest(t, "sleep 5; "+okWorker)
	w := postSim(h, simBody(validSim()), "")
	var rep map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	id := rep["id"].(string)
	time.Sleep(200 * time.Millisecond)
	if d := doAssist(h, "DELETE", "/api/contest/sims/"+id, "", "10.7.0.1"); d.Code != 200 {
		t.Fatalf("delete %d", d.Code)
	}
	start := time.Now()
	v := waitSim(t, h, id)
	if v["state"] != "canceled" || time.Since(start) > 3*time.Second {
		t.Fatalf("state %v after %v", v["state"], time.Since(start))
	}
}

func TestContestSimTimeoutAndFailure(t *testing.T) {
	app, h, _ := fakeContest(t, "sleep 5; "+okWorker)
	app.contestTimeout = 300 * time.Millisecond
	w := postSim(h, simBody(validSim()), "")
	var rep map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	v := waitSim(t, h, rep["id"].(string))
	if v["state"] != "failed" || v["error"] != "模拟超时了，少跑几局再试" {
		t.Fatalf("timeout: %v", v)
	}

	_, h2, _ := fakeContest(t, `printf '{"ok":false,"error":"Traceback secret path /opt/x"}' > result.json; exit 1`)
	w = postSim(h2, simBody(validSim()), "")
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	v = waitSim(t, h2, rep["id"].(string))
	if v["state"] != "failed" || strings.Contains(fmt.Sprint(v), "secret") {
		t.Fatalf("failure leaks or wrong: %v", v)
	}
}

func TestContestSimRunningShowsProgress(t *testing.T) {
	_, h, _ := fakeContest(t, `printf '{"done":3,"total":10,"partial":{"n":3,"mean":5}}\n' > progress.jsonl; sleep 2; `+okWorker)
	w := postSim(h, simBody(validSim()), "")
	var rep map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	id := rep["id"].(string)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var v map[string]any
		_ = json.Unmarshal(serve(h, "GET", "/api/contest/sims/"+id).Body.Bytes(), &v)
		if p, ok := v["progress"].(map[string]any); ok && p["done"].(float64) == 3 {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("progress never shown")
}

// 速度：同一阶段第一行到最后一行；rev479 起的包用行里的 seconds 当钟，更早的包用 at；只有一行时算不出来
func TestContestSpeed(t *testing.T) {
	dir := t.TempDir()
	started := time.Unix(1000, 0)
	write := func(rows string) {
		if err := os.WriteFile(filepath.Join(dir, "progress.jsonl"), []byte(rows), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"phase":"load","done":1,"total":1,"at":1001.0}` + "\n" +
		`{"phase":"games","done":100,"total":2000,"at":1004.0}` + "\n" +
		`{"phase":"games","done":500,"total":2000,"at":1006.0}` + "\n")
	sp := contestSpeed(dir, started, time.Unix(1006, 500_000_000))
	if sp["rate"] != 200.0 || sp["seconds"] != 6.5 || sp["eta"] != 7.0 { // 400 局 / 2 秒；还剩 1500 局 = 7.5 秒，最后一行写下后又过了 0.5 秒
		t.Fatalf("at-based %v", sp)
	}
	// rev480 的一次 10000 局：第一局（含进程池启动）5.37 秒，之后每秒约 600 局；只按 done / seconds 算会是每秒 0 局
	write(`{"phase":"memory","done":1,"total":10000,"seconds":5.37,"at":1003.9}` + "\n" +
		`{"phase":"memory","done":2501,"total":10000,"seconds":9.37,"at":1008.0}` + "\n")
	if sp := contestSpeed(dir, started, time.Unix(1008, 0)); sp["rate"] != 625.0 || sp["eta"] != 12.0 {
		t.Fatalf("seconds-based %v", sp)
	}
	write(`{"phase":"games","done":300,"total":1000,"at":1004.0}` + "\n")
	if sp := contestSpeed(dir, started, time.Unix(1004, 0)); sp != nil {
		t.Fatalf("one row without seconds: %v", sp)
	}
}

func TestContestSimRunningShowsSpeed(t *testing.T) {
	now := time.Now().Unix() // 整秒：两行的 at 正好差 2 秒（按 0.1 秒各自取整会差出 1.9 / 2.1）
	rows := fmt.Sprintf(`{"phase":"games","done":10,"total":100,"at":%d}\n{"phase":"games","done":50,"total":100,"at":%d}\n`, now-2, now)
	_, h, _ := fakeContest(t, "printf '"+rows+"' > progress.jsonl; sleep 2; "+okWorker)
	w := postSim(h, simBody(validSim()), "")
	var rep map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	id := rep["id"].(string)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var v map[string]any
		_ = json.Unmarshal(serve(h, "GET", "/api/contest/sims/"+id).Body.Bytes(), &v)
		if sp, ok := v["speed"].(map[string]any); ok {
			if sp["rate"] != 20.0 || v["eta"] != sp["eta"] || sp["eta"].(float64) > 2.5 {
				t.Fatalf("speed %v eta %v", sp, v["eta"])
			}
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("speed never shown")
}

func TestContestRecoverMarksLeftoversFailed(t *testing.T) {
	app, h, data := fakeContest(t, okWorker)
	dir := filepath.Join(data, "contest", "jobs", "deadbeefdeadbeefdeadbeef")
	_ = os.MkdirAll(dir, 0o755)
	_ = os.WriteFile(filepath.Join(dir, "job.json"), []byte(`{}`), 0o644)
	old := filepath.Join(data, "contest", "jobs", "0123456789abcdef0123")
	_ = os.MkdirAll(old, 0o755)
	past := time.Now().Add(-8 * 24 * time.Hour)
	_ = os.Chtimes(old, past, past)
	app.contestRecover()
	var v map[string]any
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/sims/deadbeefdeadbeefdeadbeef").Body.Bytes(), &v)
	if v["state"] != "failed" || v["error"] != "服务重启了，请重新模拟" {
		t.Fatalf("leftover %v", v)
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("old job dir not cleaned")
	}
	if w := serve(h, "GET", "/api/contest/sims/..%2F..%2Fetc"); w.Code != 404 {
		t.Fatalf("bad id %d", w.Code)
	}
}

func TestContestSimUnavailable(t *testing.T) {
	app, h, _ := routesApp(t)
	app.contest = ContestConf{}
	if w := postSim(h, simBody(validSim()), ""); w.Code != 503 {
		t.Fatalf("code %d", w.Code)
	}
}

func TestContestGCDropsOldFinishedJobs(t *testing.T) {
	app, _, data := fakeContest(t, okWorker)
	jobs := filepath.Join(data, "contest", "jobs")
	mk := func(id, state string, age time.Duration) *contestJob {
		dir := filepath.Join(jobs, id)
		_ = os.MkdirAll(dir, 0o755)
		j := &contestJob{ID: id, State: state, Dir: dir, created: time.Now().Add(-age)}
		app.contestJobs[id] = j
		return j
	}
	app.contestJobs = map[string]*contestJob{}
	mk("aaaaaaaaaaaaaaaaaaaaaaaa", "done", 8*24*time.Hour)
	mk("bbbbbbbbbbbbbbbbbbbbbbbb", "running", 8*24*time.Hour)
	mk("cccccccccccccccccccccccc", "failed", time.Hour)
	app.contestGC(time.Now())
	if _, ok := app.contestJobs["aaaaaaaaaaaaaaaaaaaaaaaa"]; ok {
		t.Fatal("old finished job kept in memory")
	}
	if _, err := os.Stat(filepath.Join(jobs, "aaaaaaaaaaaaaaaaaaaaaaaa")); !os.IsNotExist(err) {
		t.Fatal("old finished job dir kept")
	}
	if _, ok := app.contestJobs["bbbbbbbbbbbbbbbbbbbbbbbb"]; !ok {
		t.Fatal("running job dropped")
	}
	if _, ok := app.contestJobs["cccccccccccccccccccccccc"]; !ok {
		t.Fatal("recent job dropped")
	}
}

func TestContestCmdDropsEngineEnv(t *testing.T) {
	t.Setenv("GKMSCLIGPU_LIB", "/opt/gkbench/GKMSProject/GakumasCLI/native/build/libgkmscore.so")
	t.Setenv("GKMS_ROOT", "/opt/gkbench/GKMSProject")
	t.Setenv("GKMS_UINET_REPO", "/opt/gkbench/GKMSUINet")
	t.Setenv("GKBENCH_GITHUB_CLIENT_SECRET", "s3cret")
	app, _, _ := fakeContest(t, okWorker)
	cmd := app.defaultContestCmd(context.Background(), t.TempDir())
	if cmd.Env == nil {
		t.Fatal("contest subprocess inherits the whole server env (考试引擎的 GKMSCLIGPU_LIB 会让模拟包加载错的原生库)")
	}
	for _, kv := range cmd.Env {
		if strings.HasPrefix(kv, "GKMS") || strings.HasPrefix(kv, "GKBENCH_") {
			t.Fatalf("server env leaked into contest subprocess: %s", kv)
		}
	}
	hasPath := false
	for _, kv := range cmd.Env {
		hasPath = hasPath || strings.HasPrefix(kv, "PATH=")
	}
	if !hasPath {
		t.Fatal("PATH dropped")
	}
}

func TestContestMaxRunsFollowsPackage(t *testing.T) {
	for pkg, want := range map[string]int{"3ad8f9b rev431 S56 2026-11-16": 2000, "1c90e7e rev474 S56": 10000, "x rev435 S56": 10000, "": 2000, "garbage": 2000} {
		if got := contestMaxRuns(pkg); got != want {
			t.Fatalf("%q: %d, want %d", pkg, got, want)
		}
	}
	app := &App{}
	if app.contestTimeoutFor(100) != 120*time.Second || app.contestTimeoutFor(2000) != 120*time.Second || app.contestTimeoutFor(10000) != 600*time.Second {
		t.Fatal("timeout by runs")
	}
}

// 关上的得分曲线：按参数排好，编号本身不发给页面；包新旧决定局数上限
func TestContestSeasonsCarryCurvesAndMaxRuns(t *testing.T) {
	root := fakeContestRoot(t)
	js := strings.Replace(fakeContestJSON, `"vocal": 1, "dance": 2, "visual": 3}`, `"vocal": 1, "dance": 2, "visual": 3, "produceExamBattleScoreConfigId": "cfg-56-1"}`, 1)
	_ = os.WriteFile(filepath.Join(root, "GKMSContest", "master", "contest.json"), []byte(js), 0o644)
	tables := filepath.Join(root, "GakumasCLI", "ro", "master", "tables")
	_ = os.MkdirAll(tables, 0o755)
	rows := `{"decode_status":"decoded","decoded":{"id":"cfg-56-1","parameter":900,"vocalPermil":9450,"dancePermil":5400,"visualPermil":12150},"outer":{"Id":"cfg-56-1","Parameter":900}}
{"decode_status":"decoded","decoded":{"id":"cfg-56-1","vocalPermil":1,"dancePermil":1,"visualPermil":1},"outer":{"Id":"cfg-56-1","Parameter":0}}
{"decode_status":"failed","decoded":{"id":"cfg-56-1","parameter":500,"vocalPermil":7,"dancePermil":7,"visualPermil":7}}
`
	_ = os.WriteFile(filepath.Join(tables, "ProduceExamBattleScoreConfig.jsonl"), []byte(rows), 0o644)
	_ = os.WriteFile(filepath.Join(root, "PACKAGE"), []byte("1c90e7e rev474 S56\n"), 0o644)
	app, h, _ := routesApp(t)
	app.contest = ContestConf{Root: root, Python: "python3"}
	w := serve(h, "GET", "/api/contest/seasons")
	var got struct {
		MaxRuns int `json:"max_runs"`
		Seasons []struct {
			Stages []map[string]any `json:"stages"`
		} `json:"seasons"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.MaxRuns != 10000 {
		t.Fatalf("max_runs %d", got.MaxRuns)
	}
	st := got.Seasons[0].Stages[0]
	if fmt.Sprint(st["curve"]) != "[[0 1 1 1] [900 9450 5400 12150]]" {
		t.Fatalf("curve %v", st["curve"])
	}
	if _, ok := st["produceExamBattleScoreConfigId"]; ok {
		t.Fatal("score config id sent to the page")
	}
	if _, ok := got.Seasons[1].Stages[0]["curve"]; ok {
		t.Fatal("stage without a config got a curve")
	}
	// 新包收 10000 局
	_, h2, _ := fakeContest(t, okWorker) // 旧包（rev431）
	app.contestCmd = func(ctx context.Context, dir string) *exec.Cmd {
		c := exec.CommandContext(ctx, "sh", "-c", okWorker)
		c.Dir = dir
		return c
	}
	m := validSim()
	m["runs"] = 10000
	m["season_id"], m["stage"] = "pvp_rate_config-56", 0
	if w := postSim(h, simBody(m), ""); w.Code != 200 {
		t.Fatalf("10000 runs on rev474: %d %s", w.Code, w.Body)
	}
	if w := postSim(h2, simBody(validSim()), ""); w.Code != 200 {
		t.Fatalf("old package normal run: %d %s", w.Code, w.Body)
	}
	m2 := validSim()
	m2["runs"] = 2010
	if w := postSim(h2, simBody(m2), ""); w.Code != 400 {
		t.Fatalf("2010 runs on rev431 should be refused: %d %s", w.Code, w.Body)
	}
}

// 预计时间：没有跑完过的任务时用缺省值，有了按最近任务的中位数；排队中的任务带 eta
func TestContestEstimate(t *testing.T) {
	timed := `printf '{"ok":true,"runs":100,"stats":{"n":100,"mean":1},"timing":{"load":2,"games":1,"workers":2}}' > result.json`
	app, h, _ := fakeContest(t, timed)
	var e struct {
		Seconds, Wait float64
		Ahead         int
	}
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/estimate?runs=1000").Body.Bytes(), &e)
	if e.Seconds != 6 || e.Ahead != 0 || e.Wait != 0 {
		t.Fatalf("default estimate %+v", e)
	}
	w := postSim(h, simBody(validSim()), "")
	var rep struct{ ID string }
	_ = json.Unmarshal(w.Body.Bytes(), &rep)
	if v := waitSim(t, h, rep.ID); v["state"] != "done" {
		t.Fatalf("state %v", v)
	}
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/estimate?runs=1000").Body.Bytes(), &e)
	if e.Seconds != 12 { // 加载 2 秒 + 1000 局 × 0.01 秒
		t.Fatalf("estimate after one job %+v", e)
	}
	// 一个跑着不结束的任务 + 一个排队的：排队的带位置和 eta
	app.contestCmd = func(ctx context.Context, dir string) *exec.Cmd {
		c := exec.CommandContext(ctx, "sh", "-c", "sleep 5")
		c.Dir = dir
		return c
	}
	other := validSim() // 换一份编成：和上面一样的那份跑过了，会直接给结果
	other["support_permyriad"] = 200
	a := postSim(h, simBody(other), "")
	b := postSim(h, simBody(other), "")
	var ra, rb struct{ ID string }
	_ = json.Unmarshal(a.Body.Bytes(), &ra)
	_ = json.Unmarshal(b.Body.Bytes(), &rb)
	var q map[string]any
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/sims/"+rb.ID).Body.Bytes(), &q)
	if q["state"] != "queued" || q["position"].(float64) != 2 || q["eta"].(float64) < 2 {
		t.Fatalf("queued %v", q)
	}
	var r map[string]any
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/sims/"+ra.ID).Body.Bytes(), &r)
	if r["state"] != "running" || r["eta"] == nil {
		t.Fatalf("running %v", r)
	}
	_ = json.Unmarshal(serve(h, "GET", "/api/contest/estimate?runs=100").Body.Bytes(), &e)
	if e.Ahead != 2 || e.Wait <= 0 {
		t.Fatalf("estimate with queue %+v", e)
	}
	serve(h, "DELETE", "/api/contest/sims/"+rb.ID)
	serve(h, "DELETE", "/api/contest/sims/"+ra.ID)
}

// #5 审查：同一赛季内升级包（contest.json 不变、只换 PACKAGE）也要重读，局数上限跟着包走，不用重启
func TestContestSeasonsReloadWhenOnlyPackageChanges(t *testing.T) {
	root := fakeContestRoot(t)
	v, err := cachedContestSeasons(root)
	if err != nil {
		t.Fatal(err)
	}
	if v.MaxRuns != 2000 {
		t.Fatalf("rev431 应为 2000：%d", v.MaxRuns)
	}
	pkg := filepath.Join(root, "PACKAGE")
	if err := os.WriteFile(pkg, []byte("3ad8f9b rev474 S56 2026-11-30\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	later := time.Now().Add(time.Minute)
	if err := os.Chtimes(pkg, later, later); err != nil {
		t.Fatal(err)
	}
	v, err = cachedContestSeasons(root)
	if err != nil {
		t.Fatal(err)
	}
	if v.MaxRuns != 10000 {
		t.Fatalf("只换 PACKAGE 后应重读成 10000：%d", v.MaxRuns)
	}
}

// 定制编号比卡牌编号长：目录里最长的 334 字符要收，401 字符不收，报错说是哪张卡
func TestContestLongCustomizeID(t *testing.T) {
	_, h, _ := fakeContest(t, okWorker)
	long := "p_card_custom-040_070-g_effect-effect_add-e_effect-exam_add_grow_effect-p_card_search-hold-all-0_0-g_effect-lesson_add-5"
	for len(long) < 334 {
		long += "-g_effect-lesson_add-5"
	}
	long = long[:334]
	m := validSim()
	lo := m["loadout"].(map[string]any)
	lo["main_cards"] = []any{map[string]any{"id": "p_card-00-act-2_009", "upgrade_count": 0,
		"customizes": []any{map[string]any{"id": long, "customize_count": 1}}}}
	if w := postSim(h, simBody(m), ""); w.Code != 200 {
		t.Fatalf("334-char customize id refused: %d %s", w.Code, w.Body)
	}
	lo["main_cards"] = []any{map[string]any{"id": "p_card-00-act-2_009", "upgrade_count": 0,
		"customizes": []any{map[string]any{"id": strings.Repeat("a", 401), "customize_count": 1}}}}
	w := postSim(h, simBody(m), "9.9.9.9")
	if w.Code != 400 || !strings.Contains(w.Body.String(), "第 1 张卡（p_card-00-act-2_009）的定制编号不对") {
		t.Fatalf("401-char customize id: %d %s", w.Code, w.Body)
	}
}
