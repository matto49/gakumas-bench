package main

import (
	"reflect"
	"testing"
)

// 偶像卡的实装顺序取主数据 order（游戏图鉴「新しい順」用的排序值），日期取 viewStartTime（初始卡没有）；角色取 characterId
func TestIdolReleaseAndCharacter(t *testing.T) {
	rows := map[string][]row{
		"IdolCard": {
			// 主数据解出来是数字；gakumasu-diff 是字符串，两种都认
			{"id": "i_card-kcna-3-019", "characterId": "kcna", "name": "新", "order": float64(1989450309980), "viewStartTime": float64(1793930400000)},
			{"id": "i_card-kcna-3-000", "characterId": "kcna", "name": "初始", "order": "1999900309999"},
			{"id": "i_card-hume-3-022", "characterId": "hume", "name": "没日期", "order": float64(1989800809977)},
		},
		"Character": {
			{"id": "kcna", "lastName": "倉本", "firstName": "千奈", "order": float64(60)},
			{"id": "hume", "lastName": "花海", "firstName": "佑芽", "order": float64(100)},
			{"id": "trvo", "lastName": "ボーカル", "firstName": "トレーナー", "order": float64(9999)},
		},
	}
	doc, _ := buildDoc(func(table string) []row { return rows[table] }, texts{}, func(string) string { return "" }, nil)
	idols := doc["idols"].(map[string]Idol)
	newer, first, noDate := idols["i_card-kcna-3-019"], idols["i_card-kcna-3-000"], idols["i_card-hume-3-022"]
	if newer.Chara != "kcna" || noDate.Chara != "hume" {
		t.Fatalf("角色没写进去：%+v %+v", newer, noDate)
	}
	if !(newer.Rel > noDate.Rel && noDate.Rel > first.Rel && first.Rel > 0) {
		t.Fatalf("实装顺序不对：新 %d、没日期 %d、初始 %d", newer.Rel, noDate.Rel, first.Rel)
	}
	if newer.Date != "2026-11-06" || first.Date != "" || noDate.Date != "" {
		t.Fatalf("日期：%q %q %q", newer.Date, first.Date, noDate.Date)
	}
	// 只列有偶像卡的角色，按游戏里的角色顺序
	charas := doc["charas"].([]Chara)
	want := []Chara{{ID: "kcna", Name: "倉本千奈"}, {ID: "hume", Name: "花海佑芽"}}
	if !reflect.DeepEqual(charas, want) {
		t.Fatalf("角色列表 %+v", charas)
	}
}

// 回忆能力属于哪些剧本：MemoryAbility.produceGroupIds → ProduceGroup.type
func TestMemoryScenario(t *testing.T) {
	rows := map[string][]row{
		"ProduceSkill": {{"id": "sk-hif", "produceDescriptions": []any{map[string]any{"text": "H.I.F 的"}}}, {"id": "sk-any", "produceDescriptions": []any{map[string]any{"text": "没标的"}}}},
		"MemoryAbility": {
			{"id": "m-hif", "skillId": "sk-hif", "produceGroupIds": []any{"produce_group-003"}},
			{"id": "m-any", "skillId": "sk-any"},
		},
		"ProduceGroup": {{"id": "produce_group-003", "type": map[string]any{"name": "PRODUCE_TYPE_HATSUBOSHI_IDOL_FESTIVAL"}}},
	}
	doc, _ := buildDoc(func(table string) []row { return rows[table] }, texts{}, func(string) string { return "" }, nil)
	mem := doc["memories"].(map[string]Thing)
	if got := mem["m-hif"].Scen; !reflect.DeepEqual(got, []string{"HATSUBOSHI_IDOL_FESTIVAL"}) {
		t.Fatalf("剧本 %v", got)
	}
	if got := mem["m-any"].Scen; got != nil {
		t.Fatalf("没标剧本的不该写：%v", got)
	}
}
