package main

import "testing"

// 12-29 用户：换卡（话题沸腾、脚光这些）在卡牌图鉴里显示成「初始」。它们自己没有解锁等级，等级在 ProduceCardConversion 的条件里
func TestConversionCardsTakeTheLevelOfTheirCondition(t *testing.T) {
	cards := map[string]*Card{"a": {Name: "コール＆レスポンス", Unlock: 11}, "b": {Name: "脚光"}, "c": {Name: "話題沸騰"}, "d": {Name: "愛嬌"}}
	n, odd := markConversions(cards, []row{
		{"beforeProduceCardId": "a", "afterProduceCardId": "b", "conditionSetId": "cd_producer_level-075"},
		{"beforeProduceCardId": "d", "afterProduceCardId": "c", "conditionSetId": "cd_something-1"},
		{"beforeProduceCardId": "d", "afterProduceCardId": "没有这张", "conditionSetId": "cd_producer_level-100"},
	})
	if n != 2 || cards["b"].Unlock != 75 || cards["b"].From != "a" || cards["a"].Unlock != 11 || cards["a"].From != "" {
		t.Fatalf("%d %+v %+v", n, cards["a"], cards["b"])
	}
	if len(odd) != 1 || odd[0] != "c" || cards["c"].Unlock != 0 || cards["c"].From != "d" {
		t.Fatalf("条件不是 P 等级的要报出来、不乱标：%v %+v", odd, cards["c"])
	}
}
