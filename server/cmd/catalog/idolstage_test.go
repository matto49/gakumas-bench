package main

import (
	"reflect"
	"testing"
)

func enumRow(name string, n int) map[string]any {
	return map[string]any{"name": name, "number": float64(n)}
}

func effects(names ...string) []any {
	var out []any
	for _, n := range names {
		out = append(out, map[string]any{"name": n})
	}
	return out
}

func TestIdolStages(t *testing.T) {
	limitRank := func(n int) map[string]any { return enumRow("IDOL_CARD_LEVEL_LIMIT_RANK_x", n) }
	potRank := func(n int) map[string]any { return enumRow("IDOL_CARD_POTENTIAL_RANK_x", n) }
	tables := map[string][]row{
		"IdolCard": {{"id": "i_card-a", "name": "卡", "produceVocal": float64(65), "produceVocalGrowthRatePermil": float64(200),
			"produceStamina": float64(31), "maxIdolCardLevelLimitRank": enumRow("IDOL_CARD_LEVEL_LIMIT_RANK_3", 3),
			"idolCardLevelLimitStatusUpId": "up", "idolCardLevelLimitProduceSkillId": "ls", "idolCardPotentialId": "pot", "idolCardPotentialProduceSkillId": "ps"}},
		"IdolCardLevelLimitStatusUp": {
			{"id": "up", "rank": limitRank(1), "effectTypes": effects("IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_PRODUCE_VO_DA_VI"), "produceVocal": float64(10), "produceDance": float64(10), "produceVisual": float64(10)},
			{"id": "up", "rank": limitRank(2), "effectTypes": effects("IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_PRODUCE_CARD_UPGRADE", "IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_NEW_THING"), "isIllustrationChange": true},
			{"id": "up", "rank": limitRank(3), "effectTypes": effects("IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_PRODUCE_STAMINA"), "effectValue": float64(3)},
			// 这张卡最多特训 3，第 4 阶段不该出现
			{"id": "up", "rank": limitRank(4), "effectTypes": effects("IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_PRODUCE_VO_DA_VI"), "produceVocal": float64(99)},
		},
		"IdolCardLevelLimitProduceSkill": {
			{"id": "ls", "rank": limitRank(3), "order": float64(2), "produceSkillId": "p_idol_skill-common-p_trigger-produce_start-no_description-enable", "produceSkillLevel": float64(1)},
			{"id": "ls", "rank": limitRank(3), "order": float64(1), "produceSkillId": "p_idol_skill-common-p_trigger-produce_start-no_description-sp", "produceSkillLevel": float64(2)},
		},
		"IdolCardPotential": {
			{"id": "pot", "rank": potRank(1), "effectTypes": effects("IDOL_CARD_POTENTIAL_EFFECT_TYPE_INITIAL_PRODUCE_ITEM_CHANGE")},
			{"id": "pot", "rank": potRank(2), "effectTypes": effects("IDOL_CARD_POTENTIAL_EFFECT_TYPE_PRODUCE_VO_DA_VI_GROWTH_RATE_PERMIL"), "produceVocalGrowthRatePermil": float64(10), "produceVisualGrowthRatePermil": float64(20)},
		},
		"IdolCardPotentialProduceSkill": {},
		"ProduceSkill": {
			{"id": "p_idol_skill-common-p_trigger-produce_start-no_description-sp", "level": float64(1), "produceDescriptions": []any{map[string]any{"text": "SP+5%"}}},
			{"id": "p_idol_skill-common-p_trigger-produce_start-no_description-sp", "level": float64(2), "produceDescriptions": []any{map[string]any{"text": "SP+10%"}}},
			{"id": "p_idol_skill-common-p_trigger-produce_start-no_description-enable", "level": float64(1), "produceEffectId1": "e1",
				"produceDescriptions": []any{map[string]any{"text": "未定義のパターン(Type: IdolCardProduceCardCustomizeEnable)"}}},
		},
		"ProduceEffect": {{"id": "e1", "produceEffectType": enumRow("PRODUCE_EFFECT_TYPE_IDOL_CARD_PRODUCE_CARD_CUSTOMIZE_ENABLE", 1)}},
	}
	doc, _ := buildDoc(func(name string) []row { return tables[name] }, zhTexts, func(string) string { return "" }, nil)
	d := doc["idols"].(map[string]Idol)["i_card-a"]
	if d.Params != [3]int{65, 0, 0} || d.Growth != [3]int{200, 0, 0} || d.Stamina != 31 {
		t.Fatalf("原值（特训 0、才能开花 0）不该变：%+v", d)
	}
	wantLimit := []IdolStage{
		{Params: &[3]int{10, 10, 10}},
		{Card: true, Illust: true, Other: []string{"IDOL_CARD_LEVEL_LIMIT_EFFECT_TYPE_NEW_THING"}},
		{Stamina: 3, Skills: []IdolSkill{{K: "sp", Text: "SP+10%"}, {K: "enable", Text: "固有技能卡可以定制"}}},
	}
	if !reflect.DeepEqual(d.Limit, wantLimit) {
		t.Fatalf("特训阶段不对：\n%+v\n想要\n%+v", d.Limit, wantLimit)
	}
	wantPot := []IdolStage{{Item: true}, {Growth: &[3]int{10, 0, 20}}}
	if !reflect.DeepEqual(d.Potential, wantPot) {
		t.Fatalf("才能开花阶段不对：%+v", d.Potential)
	}
}
