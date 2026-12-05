// gktools-ids：从 gakumas-tools 的 packages/gakumas-data/csv 生成仓库快照 server/gktools/ids.json（竞技场导入 gktools 链接用）。
//
//	go run ./cmd/gktools-ids -csv <gakumas-tools>/packages/gakumas-data/csv -source "<gakumas-tools 提交> <日期>"
//
// 网站平时不用它：链接里有快照没有的编号时，服务器自己去 GitHub 取（见 gktools.Store）
package main

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"

	"gkbench/server/gktools"
)

func main() {
	dir := flag.String("csv", "", "gakumas-data 的 csv 目录")
	source := flag.String("source", "", "来源：gakumas-tools 的提交和日期")
	out := flag.String("out", "gktools/ids.json", "写到哪")
	flag.Parse()
	if *dir == "" || *source == "" {
		flag.Usage()
		os.Exit(2)
	}
	texts := map[string]string{}
	for _, name := range []string{"skill_cards", "p_items", "customizations", "stages"} {
		b, err := os.ReadFile(filepath.Join(*dir, name+".csv"))
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		texts[name] = string(b)
	}
	ids, err := gktools.FromCSV(texts, *source)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if err := os.WriteFile(*out, gktools.Encode(ids), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("%s：技能卡 %d，P 道具 %d，定制 %d，舞台 %d\n", *out, len(ids.Cards), len(ids.Items), len(ids.Customs), len(ids.Stages))
}
