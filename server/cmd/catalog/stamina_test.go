package main

import (
	"strings"
	"testing"
)

func TestCardStamina(t *testing.T) {
	rows := []row{
		{"id": "p_card-x", "name": "花", "stamina": float64(5), "produceDescriptions": []any{map[string]any{"text": "效果"}}},
		{"id": "p_card-x", "name": "花+", "upgradeCount": float64(1), "stamina": float64(2), "produceDescriptions": []any{map[string]any{"text": "效果"}}},
		{"id": "p_card-y", "name": "集中", "produceDescriptions": []any{map[string]any{"text": "集中消費5"}}},
	}
	doc, _ := buildDoc(func(table string) []row {
		if table == "ProduceCard" {
			return rows
		}
		return nil
	}, texts{}, func(string) string { return "" }, nil)
	cards := doc["cards"].(map[string]*Card)
	x := cards["p_card-x"]
	if x.Up[0].Stamina == nil || *x.Up[0].Stamina != 5 || x.Up[1].Stamina == nil || *x.Up[1].Stamina != 2 {
		t.Fatalf("体力消耗没写进去：%+v", x.Up)
	}
	if y := cards["p_card-y"]; y.Up[0].Stamina != nil || y.Up[0].ForceStamina != nil {
		t.Fatalf("没有体力消耗的卡不该写：%+v", y.Up)
	}
}

func TestCardEvaluation(t *testing.T) {
	rows := []row{
		{"id": "p_card-x", "name": "花", "evaluation": float64(50)},
		{"id": "p_card-x", "name": "花+", "upgradeCount": float64(1), "evaluation": float64(68)},
		{"id": "p_card-y", "name": "集中"},
	}
	doc, _ := buildDoc(func(table string) []row {
		if table == "ProduceCard" {
			return rows
		}
		return nil
	}, texts{}, func(string) string { return "" }, nil)
	cards := doc["cards"].(map[string]*Card)
	x := cards["p_card-x"]
	if x.Up[0].Eval == nil || *x.Up[0].Eval != 50 || x.Up[1].Eval == nil || *x.Up[1].Eval != 68 {
		t.Fatalf("评价值没写进去：%+v", x.Up)
	}
	if y := cards["p_card-y"]; y.Up[0].Eval != nil {
		t.Fatalf("没有评价值的卡不该写：%+v", y.Up)
	}
}

func TestCardOwnerAndSource(t *testing.T) {
	rows := map[string][]row{
		"ProduceCard": {
			{"id": "p_card-ido", "name": "固有", "originIdolCardId": "i_card-a-3-001"},
			{"id": "p_card-ido", "name": "固有+", "upgradeCount": float64(1), "originIdolCardId": "i_card-a-3-001"},
			{"id": "p_card-star", "name": "启明星", "originPrimaStellaIdolCardId": "i_card-b-3-002"},
			{"id": "p_card-nasr", "name": "老师", "originCharacterId": "nasr"},
			{"id": "p_card-sup", "name": "支援", "originSupportCardId": "s_card-x"},
			{"id": "p_card-free", "name": "基础"},
		},
		"IdolCard": {{"id": "i_card-a-3-001", "name": "卡", "produceCardId": "p_card-ido", "secondProduceCardId": "p_card-ido2"}},
	}
	doc, _ := buildDoc(func(table string) []row { return rows[table] }, texts{}, func(string) string { return "" }, nil)
	cards := doc["cards"].(map[string]*Card)
	for id, want := range map[string][2]string{"p_card-ido": {"i_card-a-3-001", ""}, "p_card-star": {"i_card-b-3-002", ""},
		"p_card-nasr": {"char:nasr", ""}, "p_card-sup": {"", "support"}, "p_card-free": {"", ""}} {
		if c := cards[id]; c.Own != want[0] || c.Src != want[1] {
			t.Fatalf("%s: own %q src %q, want %v", id, c.Own, c.Src, want)
		}
	}
	if idol := doc["idols"].(map[string]Idol)["i_card-a-3-001"]; idol.Card != "p_card-ido" || idol.Card2 != "p_card-ido2" {
		t.Fatalf("idol cards %+v", idol)
	}
}

// 定制的种类：加效果的写 add:<考试效果类型>，改效果写 change，其余是成长效果类型；取第一档的
func TestCustomKind(t *testing.T) {
	grow := func(id, typ, exam string) row {
		r := row{"id": id, "effectType": map[string]any{"name": "PRODUCE_CARD_GROW_EFFECT_TYPE_" + typ}}
		if exam != "" {
			r["playProduceExamEffectId"] = exam
		}
		return r
	}
	rows := map[string][]row{
		"ProduceCard": {
			{"id": "p_card-x", "name": "卡"},
			{"id": "p_card-x", "name": "卡+", "upgradeCount": float64(1), "produceCardCustomizeIds": []any{"c-add", "c-lesson", "c-change"}},
		},
		"ProduceCardCustomize": {
			{"id": "c-add", "customizeCount": float64(1), "produceCardGrowEffectIds": []any{"g-add"}},
			{"id": "c-lesson", "customizeCount": float64(2), "produceCardGrowEffectIds": []any{"g-change"}},
			{"id": "c-lesson", "customizeCount": float64(1), "produceCardGrowEffectIds": []any{"g-lesson"}},
			{"id": "c-change", "customizeCount": float64(1), "produceCardGrowEffectIds": []any{"g-change", "g-lesson"}},
		},
		"ProduceCardGrowEffect": {
			grow("g-add", "EFFECT_ADD", "e_effect-exam_lesson-0006-01"),
			grow("g-lesson", "LESSON_ADD", ""),
			grow("g-change", "PLAY_TRIGGER_CHANGE", ""),
		},
	}
	doc, _ := buildDoc(func(table string) []row { return rows[table] }, texts{}, func(string) string { return "" }, nil)
	c := doc["cards"].(map[string]*Card)["p_card-x"]
	got := []string{}
	for _, d := range c.Custom.Dirs {
		got = append(got, d.ID+"="+d.Kind)
	}
	if want := "c-add=add:exam_lesson c-lesson=lesson_add c-change=change"; strings.Join(got, " ") != want {
		t.Fatalf("kinds %v", got)
	}
}
