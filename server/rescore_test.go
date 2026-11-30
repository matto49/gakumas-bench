package main

import (
	"path/filepath"
	"testing"
)

// 换规则重算：新运行的 rescore.from_run 指向的旧运行不再上榜，新运行按新规则版本算分母
func TestLeaderboardSkipsRescoredRuns(t *testing.T) {
	s := &Store{Data: t.TempDir()}
	writeTemplateRun(t, s, "old", "algo", map[string][]float64{"A": {10, 20}})
	writeTemplateRun(t, s, "old-r67", "algo", map[string][]float64{"A": {11, 21}})
	writeTemplateRun(t, s, "bk-r67", "best-known", map[string][]float64{"A": {22, 42}})
	patch := func(run string, f func(m map[string]any)) {
		p := filepath.Join(s.RunDir(run), "run.json")
		var m map[string]any
		if err := readJSON(p, &m); err != nil {
			t.Fatal(err)
		}
		f(m)
		if err := writeJSON(p, m, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	patch("old-r67", func(m map[string]any) {
		m["engine"] = map[string]any{"rules_version": 67}
		m["rescore"] = map[string]any{"from_run": "old", "from_rules": 59}
	})
	patch("bk-r67", func(m map[string]any) {
		m["engine"] = map[string]any{"rules_version": 67}
		m["privileged"] = true
	})
	rows, err := s.Leaderboard("hif", "", "", "template", "")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, r := range rows {
		if r.Label == "algo" {
			n++
			if r.Run != "old-r67" {
				t.Fatalf("上榜的应是重算后的运行：%+v", r)
			}
			if r.VsOracle == nil {
				t.Fatalf("重算后的运行应有分母：%+v", r)
			}
		}
	}
	if n != 1 {
		t.Fatalf("algo 应只有一行，实际 %d：%+v", n, rows)
	}
}
