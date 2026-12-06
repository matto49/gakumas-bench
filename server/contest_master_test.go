package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const (
	masterPkgMirror = "1111111111111111111111111111111111111111"
	masterEngine    = "2222222222222222222222222222222222222222"
	masterTarget    = "3333333333333333333333333333333333333333"
	masterVersion   = "4444444444444444444444444444444444444444444444444444444444444444"
)

// 假的包：S56 的赛季表、11-16 的镜像提交、一张带镜像来源的引擎表、master_live.py（只要它在）
func masterPackage(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	write := func(rel, body string) {
		p := filepath.Join(root, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("GKMSContest/master/contest.json", `{"PvpRateConfig":[{"id":"pvp_rate_config-56","description":"S56","stages":[{"stageType":"PvpRateStageType__1","planType":"ProducePlanType_Plan1","turn":12,"produceItemIds":[]}]}]}`)
	write("GKMSContest/ai_master/current/SOURCE.md", "# Source\n\nvertesan/gakumasu-diff `"+masterPkgMirror+" 2026-11-16T15:04:58+00:00 "+strings.Repeat("9", 64)+"`\n")
	write("GakumasCLI/ro/master/tables/ProduceExamBattleScoreConfig.jsonl", `{"id":"x","source":"gakumasu-diff@2222222 (2026-11-20)"}`+"\n")
	write("GKMSContest/contest/master_live.py", "# the builder\n")
	write("PACKAGE", "a92240a rev480 S56\n")
	return root
}

// 假的生成器：照 master_live.py 的样子写出 S57 的数据，最后一行 {"ok": true}
const masterFakeBuilder = `while [ $# -gt 0 ]; do case "$1" in --out) out="$2";; --commit) commit="$2";; --engine-tables) tables="$2";; esac; shift; done
mkdir -p "$out/ai_master" "$out/tables"
echo "$tables" > "$out/engine_tables.txt"
echo '{"PvpRateConfig":[{"id":"pvp_rate_config-56","description":"S56","stages":[]},{"id":"pvp_rate_config-57","description":"S57","stages":[{"stageType":"PvpRateStageType__2","planType":"ProducePlanType_Plan2","turn":12,"produceItemIds":["pitem_02-0-006-0-035"]}]}]}' > "$out/contest.json"
echo '{}' > "$out/strings.json"
set -- $commit
echo "{\"mirror\": \"$1\", \"date\": \"$2\", \"master_version\": \"$3\", \"built_at\": 1764900000, \"newest_season\": \"pvp_rate_config-57\"}" > "$out/SOURCE.json"
echo 'converting...'
echo '{"ok": true, "newest_season": "pvp_rate_config-57"}'`

func masterApp(t *testing.T) (*App, *contestMaster, *[]string) {
	t.Helper()
	app, _, data := routesApp(t)
	app.contest = ContestConf{Root: masterPackage(t), Python: "python3"}
	dir := filepath.Join(data, "contest")
	setContestLiveDir(dir)
	t.Cleanup(func() { setContestLiveDir("") })
	var urls []string
	m := &contestMaster{root: app.contest.Root, python: "python3", dir: dir, state: map[string]any{"state": "idle"},
		commits: func() ([]mirrorCommit, error) {
			return []mirrorCommit{{masterTarget, "2026-11-27T02:05:02Z", masterVersion}, {masterEngine, "2026-11-20T00:00:00Z", "x"}}, nil
		},
		tree: func(commit string) (map[string]string, error) {
			if commit == masterTarget {
				return map[string]string{"ProduceExamBattleScoreConfig.yaml": "b2", "ProduceCard.yaml": "c1"}, nil
			}
			return map[string]string{"ProduceExamBattleScoreConfig.yaml": "b1", "ProduceCard.yaml": "c1"}, nil
		},
		fetch: func(url string) ([]byte, error) { urls = append(urls, url); return []byte("rows: []\n"), nil },
		build: func(ctx context.Context, args []string) *exec.Cmd {
			return exec.CommandContext(ctx, "sh", append([]string{"-c", masterFakeBuilder, "sh"}, args...)...)
		},
	}
	app.contestMasterOnce.Do(func() {})
	app.contestMasterM = m
	return app, m, &urls
}

func TestContestMasterBuildsANewSeason(t *testing.T) {
	app, m, urls := masterApp(t)
	rep, err := m.refresh()
	if err != nil || rep["state"] != "built" || rep["newest_season"] != "pvp_rate_config-57" {
		t.Fatalf("refresh %v %v", rep, err)
	}
	// 三张赛季表 + 七张 AI 表 + 引擎主数据里变了的那一张（ProduceCard 没变，不下）
	if len(*urls) != 11 || !strings.Contains((*urls)[10], masterTarget+"/ProduceExamBattleScoreConfig.yaml") {
		t.Fatalf("fetched %v", *urls)
	}
	dir, src := contestLive(app.contest.Root)
	if src == nil || src.Mirror != masterTarget || src.Base["engine_mirror"] != "2222222" {
		t.Fatalf("live %q %+v", dir, src)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "engine_tables.txt")); strings.TrimSpace(string(b)) != "ProduceExamBattleScoreConfig" {
		t.Fatalf("engine tables passed to the builder: %q", b)
	}
	// 赛季表接口：S57 在最前，数据版本带镜像提交，master 说明来源
	seasons, err := cachedContestSeasons(app.contest.Root)
	if err != nil || seasons.Seasons[0].ID != "pvp_rate_config-57" || seasons.Package != "a92240a rev480 S56 · 镜像 33333333" || seasons.MaxRuns != 10000 {
		t.Fatalf("seasons %+v %v", seasons, err)
	}
	if info := app.contestMasterInfo(); info["from"] != "live" || info["newest_season"] != "pvp_rate_config-57" {
		t.Fatalf("info %v", info)
	}
	// 模拟子进程读这份数据
	env := strings.Join(app.defaultContestCmd(context.Background(), t.TempDir()).Env, "\n")
	for _, want := range []string{"GKMS_CONTEST_TABLE=" + filepath.Join(dir, "contest.json"), "GKMS_CONTEST_MASTER=" + filepath.Join(dir, "tables"),
		"GKMS_CONTEST_AI_MASTER=" + filepath.Join(dir, "ai_master"), "GKMSCLIGPU_STRINGS=" + filepath.Join(dir, "strings.json")} {
		if !strings.Contains(env, want) {
			t.Fatalf("worker env lacks %s:\n%s", want, env)
		}
	}
	// 再看一次：已经是最新的，不再下载
	if rep, _ := m.refresh(); rep["state"] != "current" || len(*urls) != 11 {
		t.Fatalf("second refresh %v %d", rep, len(*urls))
	}
}

func TestContestMasterKeepsThePackageWhenItIsNewerOrUnsupported(t *testing.T) {
	app, m, urls := masterApp(t)
	if _, err := m.refresh(); err != nil {
		t.Fatal(err)
	}
	// 换了一个数据就是这个镜像提交的包：自动更新的那份不用了，也不再生成
	_ = os.WriteFile(filepath.Join(app.contest.Root, "GKMSContest", "ai_master", "current", "SOURCE.md"),
		[]byte("`"+masterTarget+" 2026-11-27T02:05:02+00:00 "+masterVersion+"`\n"), 0o644)
	if dir, _ := contestLive(app.contest.Root); dir != "" {
		t.Fatalf("live data still used after a newer package: %s", dir)
	}
	if rep, _ := m.refresh(); rep["state"] != "package" || len(*urls) != 11 {
		t.Fatalf("refresh %v", rep)
	}
	// 包里没有生成器：什么都不做
	_ = os.Remove(filepath.Join(app.contest.Root, "GKMSContest", "contest", "master_live.py"))
	if rep, _ := m.refresh(); rep["state"] != "unsupported" {
		t.Fatalf("refresh %v", rep)
	}
}

func TestContestMasterFailedBuildKeepsTheDataInUse(t *testing.T) {
	app, m, _ := masterApp(t)
	m.build = func(ctx context.Context, args []string) *exec.Cmd {
		return exec.CommandContext(ctx, "sh", "-c", `echo '{"ok": false, "error": "PvpRateConfig 读不出来"}'; exit 1`)
	}
	if _, err := m.refresh(); err == nil || !strings.Contains(err.Error(), "PvpRateConfig 读不出来") {
		t.Fatalf("err %v", err)
	}
	if dir, _ := contestLive(app.contest.Root); dir != "" {
		t.Fatal("a failed build must not be used")
	}
	if s, _ := cachedContestSeasons(app.contest.Root); s.Seasons[0].ID != "pvp_rate_config-56" {
		t.Fatalf("seasons %v", s.Seasons[0].ID)
	}
	m.commits = func() ([]mirrorCommit, error) { return nil, errors.New("offline") }
	m.attempt()
	if st := m.getState(); st["state"] != "failed" || !strings.Contains(st["message"].(string), "offline") {
		t.Fatalf("state %v", st)
	}
}

// 被换下的旧数据：接替它的那份用了 2 小时以上才删，现在用的永远不删
func TestContestMasterPrune(t *testing.T) {
	_, m, _ := masterApp(t)
	now := time.Now()
	mk := func(gen string, age time.Duration) string {
		p := filepath.Join(m.dir, contestLiveName+"."+gen)
		_ = os.MkdirAll(p, 0o755)
		_ = os.Chtimes(p, now.Add(-age), now.Add(-age))
		return p
	}
	a := mk(strings.Repeat("a", 32), 5*time.Hour)
	b := mk(strings.Repeat("b", 32), 3*time.Hour)
	c := mk(strings.Repeat("c", 32), time.Hour)
	_ = os.WriteFile(filepath.Join(m.dir, contestLiveName+".current"), []byte(strings.Repeat("c", 32)), 0o644)
	m.prune(now)
	for p, keep := range map[string]bool{a: false, b: true, c: true} {
		if _, err := os.Stat(p); (err == nil) != keep {
			t.Fatalf("%s kept=%v", filepath.Base(p), err == nil)
		}
	}
}
