package gktools

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// 一份真的 gktools 链接（2026-12-05 群里贴的）：舞台 219 是第 57 赛季舞台 2（理性），网站的数据到第 56 赛季
const usersLink = "https://gktools.ris.moe/simulator/?stage=219&support_bonus=0.1&params=3000-800-3000-64&items=78-299-416-82" +
	"&cards=800-159-713-129-521-399_273-824-251-131-772-171" +
	"&customizations=--27x1-36x1e56x1--50x2_38x1-21x1-38x1-56x2--"

var testSeasons = []Season{
	{ID: "pvp_rate_config-56", Number: 56, Plans: []string{"sense", "logic", "anomaly"}},
	{ID: "pvp_rate_config-55", Number: 55, Plans: []string{"sense", "logic", "anomaly"}},
}

func testGame(t *testing.T) *Game {
	t.Helper()
	b, err := os.ReadFile("testdata/catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var c Catalog
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	return NewGame(&c)
}

func resolve(t *testing.T, link string) (*Result, error) {
	t.Helper()
	f, err := Parse(link)
	if err != nil {
		return nil, err
	}
	return Resolve(f, Snapshot(), testGame(t), testSeasons)
}

func cards(xs ...any) []Card {
	var out []Card
	for i := 0; i < len(xs); i += 3 {
		c := Card{ID: xs[i].(string), Up: xs[i+1].(int), Cz: []CardPick{}}
		if m, ok := xs[i+2].([]CardPick); ok {
			c.Cz = m
		}
		out = append(out, c)
	}
	return out
}

func TestUsersLink(t *testing.T) {
	r, err := resolve(t, usersLink)
	if err != nil {
		t.Fatal(err)
	}
	// 第 57 赛季网站还没有：放到第 56 赛季的理性舞台（舞台 2），说一句
	if r.Season == nil || *r.Season != "pvp_rate_config-56" || r.Stage == nil || *r.Stage != 1 {
		t.Fatalf("season/stage %v %v", r.Season, r.Stage)
	}
	if len(r.Notes) != 1 || !strings.Contains(r.Notes[0], "第 57 赛季") {
		t.Fatalf("notes %q", r.Notes)
	}
	if *r.Support != 10 || *r.Params != [3]int{3000, 800, 3000} || *r.Stamina != 64 {
		t.Fatalf("numbers %v %v %v", *r.Support, *r.Params, *r.Stamina)
	}
	// 夢を創るステッキ 是 花海佑芽「真っ白いページと水彩の主人公」的固有 P 道具（理性・干劲）
	if *r.Idol != "i_card-hume-3-017" {
		t.Fatalf("idol %s", *r.Idol)
	}
	if want := []string{"pitem_00-3-026-0", "pitem_02-3-137-0", "pitem_02-3-302-0", "pitem_00-3-010-0"}; !reflect.DeepEqual(*r.Items, want) {
		t.Fatalf("items %v", *r.Items)
	}
	wantMain := cards(
		"p_card-02-ido-3_176", 1, nil,
		"p_card-00-men-3_003", 1, nil,
		"p_card-02-men-2_100", 1, []CardPick{{"p_card_custom-wrapper-p_card-02-men-2_100-b-01", 1}}, // 元気追加
		"p_card-02-men-2_004", 1, []CardPick{{"p_card_custom-070-g_effect-initial_add", 1}, // 開始時手札に入る
			{"p_card_custom-040_070-g_effect-aggressive_add-1-g_effect-aggressive_add-4", 1}},
		"p_card-02-men-3_040", 1, nil,
		"p_card-02-act-2_062", 1, []CardPick{{"p_card_custom-040_070-g_effect-lesson_depend_block_add-200-g_effect-lesson_depend_block_add-600", 2}},
	)
	wantSub := cards(
		"p_card-02-ido-3_067", 1, []CardPick{{"p_card_custom-p_card-02-ido-3_067-2", 1}},
		"p_card-02-sup-3_195", 1, []CardPick{{"p_card_custom-wrapper-p_card-02-sup-3_195-b-01", 1}},
		"p_card-00-sup-3_026", 1, []CardPick{{"p_card_custom-100-g_effect-effect_add-e_effect-exam_playable_value_add-01", 1}},
		"p_card-02-men-2_054", 1, []CardPick{{"p_card_custom-040_070-g_effect-aggressive_add-1-g_effect-aggressive_add-4", 2}},
		"p_card-02-act-3_186", 1, nil,
		"p_card-02-men-3_002", 1, nil,
	)
	if !reflect.DeepEqual(*r.Main, wantMain) {
		t.Fatalf("main\n got %+v\nwant %+v", *r.Main, wantMain)
	}
	if !reflect.DeepEqual(*r.Sub, wantSub) {
		t.Fatalf("sub\n got %+v\nwant %+v", *r.Sub, wantSub)
	}
	// 页面要的写法：cz 是 [编号, 档]
	b, _ := json.Marshal((*r.Main)[2])
	if string(b) != `{"id":"p_card-02-men-2_100","up":1,"cz":[["p_card_custom-wrapper-p_card-02-men-2_100-b-01",1]]}` {
		t.Fatalf("json %s", b)
	}
	// 网站有第 57 赛季以后就放到第 57 赛季的舞台 2，不再提示
	r2, _ := Resolve(mustParse(t, usersLink), Snapshot(), testGame(t),
		append([]Season{{ID: "pvp_rate_config-57", Number: 57, Plans: []string{"sense", "logic", "anomaly"}}}, testSeasons...))
	if *r2.Season != "pvp_rate_config-57" || *r2.Stage != 1 || len(r2.Notes) != 0 {
		t.Fatalf("with S57: %v %v %q", *r2.Season, *r2.Stage, r2.Notes)
	}
}

func mustParse(t *testing.T, s string) map[string]string {
	t.Helper()
	f, err := Parse(s)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// 始まりの合図+：gktools 列的是 好調+ / パラメータ追加 / コスト値-，游戏是 コスト / 好調 / パラメータ追加，按顺序配会全错
func TestPairsByKindWhereTheOrderDiffers(t *testing.T) {
	ids, g := Snapshot(), testGame(t)
	var gid string
	for k, v := range ids.Cards {
		if v == "始まりの合図+" {
			gid = k
		}
	}
	pairs := pair(ids.CardCustoms[gid], g.dirs["p_card-01-men-2_036"], ids)
	got := map[string]string{}
	for cid, d := range pairs {
		got[ids.Customs[itoa(cid)].Alias] = d.id
	}
	want := map[string]string{
		"goodConditionTurns2": "p_card_custom-040_070-g_effect-parameter_buff_turn_add-1-g_effect-parameter_buff_turn_add-3",
		"scoreAdd1_6":         "p_card_custom-070-g_effect-effect_add-e_effect-exam_lesson-0006-01",
		"cost1":               "p_card_custom-020-g_effect-cost_reduce-2",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("pairs %v", got)
	}
	// 整条链接走一遍：三个都带上，档数不超过游戏的上限
	r, err := resolve(t, "cards="+gid+"-0-0-0-0-0&customizations=52x3e3x1e29x1")
	if err != nil {
		t.Fatal(err)
	}
	c := (*r.Main)[0]
	if c.ID != "p_card-01-men-2_036" || c.Up != 1 || len(c.Cz) != 3 || c.Cz[0].N != 2 {
		t.Fatalf("card %+v notes %q", c, r.Notes)
	}
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func TestRefusedLinks(t *testing.T) {
	for _, c := range []struct{ link, word string }{
		{"", "粘贴"},
		{"https://gktools.ris.moe/simulator/?loadout=stage%3D1", "协力"},
		{"https://gktools.ris.moe/simulator/?stage=exam-1&params=1-1-1-1", "培育考试"},
		{"https://gktools.ris.moe/simulator/?foo=1", "认不出"},
		{"https://gktools.ris.moe/simulator/?stage=210&params=1-1-1-1", "偶像之路"}, // stages.csv 的 idolRoad
		{"https://gktools.ris.moe/simulator/?stage=121&params=1-1-1-1", "协力"},   // linkContest
	} {
		_, err := resolve(t, c.link)
		var ref *Refused
		if !errors.As(err, &ref) || !strings.Contains(err.Error(), c.word) {
			t.Fatalf("%q: %v", c.link, err)
		}
	}
}

func TestUnknownIDsAreLeftOutAndSaid(t *testing.T) {
	r, err := resolve(t, "cards=99999-159-0-0-0-0&items=99998-0-0-0")
	if err != nil {
		t.Fatal(err)
	}
	if len(*r.Main) != 1 || (*r.Main)[0].ID != "p_card-00-men-3_003" || len(*r.Items) != 0 {
		t.Fatalf("main %v items %v", *r.Main, *r.Items)
	}
	joined := strings.Join(r.Notes, "\n")
	if !strings.Contains(joined, "技能卡 99999") || !strings.Contains(joined, "P 道具 99998") || !strings.Contains(joined, "没认出偶像") {
		t.Fatalf("notes %q", r.Notes)
	}
	if !Missing(mustParse(t, "cards=99999-0-0-0-0-0"), Snapshot()) || Missing(mustParse(t, usersLink), Snapshot()) {
		t.Fatal("Missing")
	}
	// 游戏数据里没有的名字（培育用的 P 道具）也说
	ids := Snapshot()
	ids.Items["99997"] = "ポーチ"
	r, _ = Resolve(mustParse(t, "items=99997-0-0-0"), ids, testGame(t), testSeasons)
	if !strings.Contains(strings.Join(r.Notes, "\n"), "「ポーチ」游戏数据里没有") {
		t.Fatalf("notes %q", r.Notes)
	}
}

// 链接里没写的字段是 nil（页面保持原样）；百分比填法不改参数，说一句
func TestLeftOutFieldsAndPercents(t *testing.T) {
	r, err := resolve(t, "stage=194&enter_percents=1&params=1500-1200-1800-40&cards=0-0-0-0-0-0")
	if err != nil {
		t.Fatal(err)
	}
	if r.Params != nil || r.Stamina != nil || r.Support != nil || r.Items != nil || r.Sub != nil || r.Idol != nil {
		t.Fatalf("left-out fields set: %+v", r)
	}
	if *r.Season != "pvp_rate_config-56" || *r.Stage != 1 || len(*r.Main) != 0 {
		t.Fatalf("stage %v %v main %v", *r.Season, *r.Stage, *r.Main)
	}
	if !strings.Contains(strings.Join(r.Notes, "\n"), "百分比") {
		t.Fatalf("notes %q", r.Notes)
	}
	// 只有查询串、或者贴的是本站带查询串的地址，也认
	for _, s := range []string{"items=416-0-0-0", "/contest?items=416-0-0-0", "gktools.ris.moe/simulator/?items=416-0-0-0"} {
		r, err := resolve(t, s)
		if err != nil || r.Idol == nil || *r.Idol != "i_card-hume-3-017" || r.Params != nil {
			t.Fatalf("%q: %v %+v", s, err, r)
		}
	}
}

func TestStoreUsesTheSnapshotThenFetchesAtMostEveryTenMinutes(t *testing.T) {
	dir := t.TempDir()
	csv := map[string]string{
		"skill_cards":    "id,name,availableCustomizations\n1,アピールの基本,\n2,アピールの基本+,\"3,4\"\n",
		"p_items":        "id,name\n1,はつぼしブローチ\n",
		"customizations": "id,alias,name,type,price,max\n3,score1_6,パラメータ+,score,70,1\n",
		"stages":         "id,name,type,preview,season,stage,round,plan\n1,シーズン1 ステージ1,contest,FALSE,1,1,,free\n",
	}
	var calls []string
	fail := false
	s := NewStore(filepath.Join(dir, "gktools_ids.json"), func(u string) ([]byte, error) {
		calls = append(calls, u)
		if fail {
			return nil, errors.New("offline")
		}
		name := u[strings.LastIndexByte(u, '/')+1 : len(u)-4]
		return []byte(csv[name]), nil
	})
	now := time.Unix(1000, 0)
	s.now = func() time.Time { return now }
	if len(s.Get().Cards) != 935 {
		t.Fatal("before a fetch the snapshot is used")
	}
	if ok, err := s.Refresh(); !ok || err != nil || len(calls) != 4 {
		t.Fatalf("refresh %v %v %d", ok, err, len(calls))
	}
	got := s.Get()
	if !reflect.DeepEqual(got.Cards, map[string]string{"1": "アピールの基本", "2": "アピールの基本+"}) ||
		!reflect.DeepEqual(got.CardCustoms["2"], []int{3, 4}) || got.Stages["1"] != (Stage{"contest", 1, 1, "free"}) {
		t.Fatalf("fetched %+v", got)
	}
	now = now.Add(FetchEvery - time.Second)
	if ok, _ := s.Refresh(); ok || len(calls) != 4 {
		t.Fatal("fetched again within ten minutes")
	}
	now = now.Add(2 * time.Second)
	fail = true
	if ok, err := s.Refresh(); ok || err == nil {
		t.Fatal("a failed fetch should say so")
	}
	if len(s.Get().Cards) != 2 {
		t.Fatal("a failed fetch keeps the copy in use")
	}
	// 重启后读上次取到的那份
	again := NewStore(filepath.Join(dir, "gktools_ids.json"), nil)
	if len(again.Get().Cards) != 2 {
		t.Fatal("restart should read the saved copy")
	}
}
