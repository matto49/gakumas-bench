package main

import (
	"path/filepath"
	"reflect"
	"testing"
)

// 看牌序的算法（表头 sees_seed、算法说明 sees=seed、内置说明写了 seed）：排行拆「只看画面 / 看牌序」双赛道展示，同名两类运行不合并

func TestSeesSeedInfo(t *testing.T) {
	cases := []struct {
		name string
		info map[string]any
		want bool
	}{
		{"表头 sees_seed", map[string]any{"algo": "external:x", "sees_seed": true}, true},
		{"说明 sees=seed", map[string]any{"algo": "external:uihorizon", "summary": "反推种子", "sees": "seed"}, true},
		{"说明 sees=screen", map[string]any{"algo": "external:uinet", "summary": "只看画面", "sees": "screen"}, false},
		{"内置说明是 seed（没写表头）", map[string]any{"algo": "external:oracle"}, true},
		{"内置说明是 screen", map[string]any{"algo": "external:greedy"}, false},
		{"什么都没写", map[string]any{"algo": "external:hiro-rules"}, false},
	}
	for _, c := range cases {
		if got := seesSeedInfo(c.info); got != c.want {
			t.Errorf("%s：seesSeedInfo = %v，应为 %v", c.name, got, c.want)
		}
	}
}

// 同一个算法名下既有反推种子的运行、又有只看画面的运行（huochai67 的 gakumas-engine-pimc-dev）：
// 不能合成一行，否则表头取最新那次，最新是只看画面时，看牌序那些局的成绩会跟着上榜
func TestMergeRunsKeepsSeesSeedSeparate(t *testing.T) {
	info := func(run, fin string, seed bool) map[string]any {
		m := map[string]any{"run": run, "finished": fin, "kind": "template", "algo": "external:pimc-dev", "label": "pimc-dev",
			"step_seconds": 5, "by": "huochai67", "mode": "hosted", "engine": map[string]any{"rules_version": 67},
			"summary": "x", "sees": "screen"}
		if seed {
			m["sees"] = "seed"
		}
		return m
	}
	seed := lbRun{info: info("seed", "2026-11-26T06:00:00Z", true), names: []string{"seed"}, eps: map[key]EpisodeSummary{{"A", 0}: {Score: 100}}}
	screen := lbRun{info: info("screen", "2026-11-27T06:00:00Z", false), names: []string{"screen"}, eps: map[key]EpisodeSummary{{"B", 0}: {Score: 50}}}
	out := mergeRuns([]lbRun{seed, screen}, false)
	if len(out) != 2 {
		t.Fatalf("看牌序和只看画面的运行应分成两行，得到 %d 行", len(out))
	}
	for _, r := range out {
		if seesSeedInfo(r.info) && r.eps[key{"B", 0}].Score != 0 || !seesSeedInfo(r.info) && r.eps[key{"A", 0}].Score != 0 {
			t.Fatalf("两类运行的局混到了一行：%v %v", r.info["run"], r.eps)
		}
	}
}

// 题集信息里「N 种算法跑过」的名单：不含理论上限，包含只看画面和看牌序的算法
func TestAlgosOfIncludesSeesSeed(t *testing.T) {
	s := &Store{Data: t.TempDir()}
	write := func(run string, extra map[string]any) {
		m := map[string]any{"schema": "gkbench.run.v2", "run": run, "set": "hif", "label": run}
		for k, v := range extra {
			m[k] = v
		}
		writeRun(t, s, run, "hif", run)
		if err := writeJSON(filepath.Join(s.RunDir(run), "run.json"), m, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("uinet", map[string]any{"algo": "external:uinet"})
	write("oracle-30s", map[string]any{"algo": "external:oracle", "privileged": true})
	write("seedlock", map[string]any{"algo": "external:seedlock", "summary": "反推种子", "sees": "seed"})
	write("ex-seed", map[string]any{"algo": "external:ex-seed", "sees_seed": true})
	write("asahi", map[string]any{"algo": "external:official-ai", "sees_seed": true})
	if got, want := s.algosOf("hif"), []string{"asahi", "ex-seed", "seedlock", "uinet"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("algosOf = %v，应为 %v", got, want)
	}
}
