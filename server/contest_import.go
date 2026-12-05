package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sync"

	"gkbench/server/gktools"
)

// 竞技场：从 gktools（Gakumas Tools，gktools.ris.moe）模拟器的链接导入编成。换算在 gktools 包里，
// 这里接上目录（$DATA/static/catalog.json，日文）、赛季表和编号表。

const contestImportMaxBody = 8 << 10

// gktoolsStore 编号表：从 GitHub 取的那份存在 $DATA/contest/gktools_ids.json，没有就用仓库快照
func (a *App) gktoolsStore() *gktools.Store {
	a.gktoolsMu.Lock()
	defer a.gktoolsMu.Unlock()
	if a.gktoolsIDs == nil {
		a.gktoolsIDs = gktools.NewStore(filepath.Join(a.store.Data, "contest", "gktools_ids.json"), nil)
	}
	return a.gktoolsIDs
}

// 目录按文件大小和修改时间缓存（换了目录马上生效）
var importCatalogCache struct {
	sync.Mutex
	key  string
	game *gktools.Game
}

func importGame(path string) (*gktools.Game, error) {
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprintf("%s|%d|%d", path, st.Size(), st.ModTime().UnixNano())
	importCatalogCache.Lock()
	defer importCatalogCache.Unlock()
	if importCatalogCache.key == key {
		return importCatalogCache.game, nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var c gktools.Catalog
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, err
	}
	importCatalogCache.key, importCatalogCache.game = key, gktools.NewGame(&c)
	return importCatalogCache.game, nil
}

// handleContestImport POST /api/contest/import {"text": <gktools 模拟器链接>}
// → 页面编成里要换的字段（链接里没有的是 null，页面保持原样）和没带上的东西（notes），见 gktools.Result
func (a *App) handleContestImport(w http.ResponseWriter, r *http.Request) {
	if !a.contest.ok() {
		fail(w, 503, contestUnavailable)
		return
	}
	seasons, err := cachedContestSeasons(a.contest.Root)
	if err != nil {
		fail(w, 503, contestUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, contestImportMaxBody)
	var body struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	f, err := gktools.Parse(body.Text)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	game, err := importGame(filepath.Join(a.store.Data, "static", "catalog.json"))
	if err != nil {
		fail(w, 503, "卡牌目录还没生成，导入不了")
		return
	}
	store := a.gktoolsStore()
	ids := store.Get()
	if gktools.Missing(f, ids) {
		// 链接里有表里没有的编号（gktools 加了新卡）：去 GitHub 取新表，十分钟最多一次；取不到就用手上的表
		if ok, err := store.Refresh(); err != nil {
			log.Printf("gktools 编号表取不到：%v", err)
		} else if ok {
			ids = store.Get()
		}
	}
	ss := make([]gktools.Season, 0, len(seasons.Seasons))
	for _, s := range seasons.Seasons {
		plans := make([]string, len(s.Stages))
		for i, st := range s.Stages {
			plans[i] = gktools.PlanOf(st.PlanType)
		}
		ss = append(ss, gktools.Season{ID: s.ID, Number: seasonNumber(s.ID), Plans: plans})
	}
	res, err := gktools.Resolve(f, ids, game, ss)
	var refused *gktools.Refused
	if errors.As(err, &refused) {
		fail(w, 400, err.Error())
		return
	}
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	writeJSONResp(w, 200, res)
}
