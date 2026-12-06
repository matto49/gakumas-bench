package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"gkbench/server/gktools"
)

// 赛季表：第 56 赛季三个舞台是 感性 / 理性 / 非凡（和游戏一样）
const importContestJSON = `{"PvpRateConfig": [
 {"id": "pvp_rate_config-56", "description": "S56", "stages": [
  {"stageType": "PvpRateStageType__1", "planType": "ProducePlanType_Plan1", "turn": 12, "produceItemIds": [], "vocal": 1, "dance": 1, "visual": 1},
  {"stageType": "PvpRateStageType__2", "planType": "ProducePlanType_Plan2", "turn": 12, "produceItemIds": [], "vocal": 1, "dance": 1, "visual": 1},
  {"stageType": "PvpRateStageType__3", "planType": "ProducePlanType_Plan3", "turn": 12, "produceItemIds": [], "vocal": 1, "dance": 1, "visual": 1}]}]}`

func importApp(t *testing.T) (*App, func(body string) (int, map[string]any), *int) {
	t.Helper()
	app, h, data := routesApp(t)
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "GKMSContest", "master"), 0o755)
	if err := os.WriteFile(filepath.Join(root, "GKMSContest", "master", "contest.json"), []byte(importContestJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	app.contest = ContestConf{Root: root, Python: "python3"}
	cat, err := os.ReadFile("gktools/testdata/catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(data, "static", "catalog.json"), cat, 0o644); err != nil {
		t.Fatal(err)
	}
	fetches := 0
	var mu sync.Mutex // 四个 CSV 是并发取的
	app.gktoolsIDs = gktools.NewStore("", func(string) ([]byte, error) {
		mu.Lock()
		fetches++
		mu.Unlock()
		return nil, errors.New("offline")
	})
	post := func(body string) (int, map[string]any) {
		w := doAssist(h, "POST", "/api/contest/import", body, "")
		var v map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &v)
		return w.Code, v
	}
	return app, post, &fetches
}

func TestContestImportGktoolsLink(t *testing.T) {
	_, post, fetches := importApp(t)
	link := "https://gktools.ris.moe/simulator/?stage=219&support_bonus=0.1&params=3000-800-3000-64&items=78-299-416-82" +
		"&cards=800-159-713-129-521-399_273-824-251-131-772-171&customizations=--27x1-36x1e56x1--50x2_38x1-21x1-38x1-56x2--"
	b, _ := json.Marshal(map[string]string{"text": link})
	code, v := post(string(b))
	if code != 200 {
		t.Fatalf("%d %v", code, v)
	}
	if v["season"] != "pvp_rate_config-56" || v["stage"] != 1.0 || v["idol"] != "i_card-hume-3-017" || v["support"] != 10.0 || v["stamina"] != 64.0 {
		t.Fatalf("loadout %v", v)
	}
	main := v["main"].([]any)
	if len(main) != 6 || len(v["sub"].([]any)) != 6 || len(v["items"].([]any)) != 4 {
		t.Fatalf("cards %v", v)
	}
	notes := v["notes"].([]any)
	if len(notes) != 1 || !strings.Contains(notes[0].(string), "第 57 赛季") {
		t.Fatalf("notes %v", notes)
	}
	if *fetches != 0 {
		t.Fatalf("every id is in the snapshot, no fetch expected: %d", *fetches)
	}
}

func TestContestImportUnknownIDFetchesOnceAndRefusals(t *testing.T) {
	_, post, fetches := importApp(t)
	code, v := post(`{"text":"cards=99999-159-0-0-0-0"}`)
	if code != 200 || len(v["main"].([]any)) != 1 || !strings.Contains(strings.Join(toStrings(v["notes"]), "\n"), "99999") {
		t.Fatalf("%d %v", code, v)
	}
	if *fetches != 4 { // 四个 CSV 都去取了一次（取不到，照样用快照）
		t.Fatalf("fetches %d", *fetches)
	}
	post(`{"text":"cards=99999-0-0-0-0-0"}`)
	if *fetches != 4 {
		t.Fatalf("fetched again within ten minutes: %d", *fetches)
	}
	for body, word := range map[string]string{
		`{"text":"https://gktools.ris.moe/simulator/?loadout=x"}`:          "协力",
		`{"text":"https://gktools.ris.moe/simulator/?stage=210&params=1"}`: "偶像之路",
		`{"text":""}`: "粘贴",
		`not json`:    "JSON",
	} {
		code, v := post(body)
		if code != 400 || !strings.Contains(v["detail"].(string), word) {
			t.Fatalf("%s: %d %v", body, code, v)
		}
	}
}

func TestContestImportWithoutCatalog(t *testing.T) {
	app, post, _ := importApp(t)
	_ = os.Remove(filepath.Join(app.store.Data, "static", "catalog.json"))
	if code, v := post(`{"text":"items=416-0-0-0"}`); code != 503 || !strings.Contains(v["detail"].(string), "目录") {
		t.Fatalf("%d %v", code, v)
	}
}

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}
