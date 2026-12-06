package main

import "testing"

// 12-06 群友：竞技场选 P 道具只该列考试里有效果的、偶像卡自带或支援卡发的；目录给道具标 exam / src
func TestItemExamFlagFromMaster(t *testing.T) {
	on := itemThing(row{"id": "pitem_a", "name": "三色再動", "isExamEffect": true})
	off := itemThing(row{"id": "pitem_b", "name": "回体力", "isExamEffect": false})
	if !on.Exam || off.Exam {
		t.Fatalf("exam 应按 isExamEffect：%+v %+v", on, off)
	}
}

func TestSupportItemsMarkedFromSupportsJSON(t *testing.T) {
	items := map[string]Thing{"pitem_00-3-053-0": {Name: "a"}, "pitem_02-3-062-0": {Name: "b"}, "pitem_x": {Name: "c"}}
	n := markSupportItems(items, []byte(`{"cards":{"s_card-3-0001":{"events":[{"text":"…","item":"pitem_00-3-053-0"}],"abilities":["pitem_02-3-062-0"]}}}`))
	if n != 2 || items["pitem_00-3-053-0"].Src != "support" || items["pitem_02-3-062-0"].Src != "support" || items["pitem_x"].Src != "" {
		t.Fatalf("支援卡数据里出现的道具标 support：%d %+v", n, items)
	}
}
