package main

// 插件市场：公开目录 / 详情 / 下载 / 评分，管理员审核 / 标官方 / 屏蔽（设计稿 5.2）。
//
//	GET  /api/plugins                                 目录：有 approved 版本且没屏蔽的插件（ETag），另附 blocked
//	GET  /api/plugins/{id}                            详情：目录项 + README + approved 版本列表
//	GET  /api/plugins/{id}/versions/{ver}/plugin.zip  下载（只给 approved、没屏蔽），X-Plugin-SHA256；同来源同版本 10 分钟内只计一次
//	POST /api/plugins/{id}/rating   {stars}           评分（登录，1–5，一人一票可改，作者不能自评）
//	GET  /api/admin/plugins/pending                   待审版本
//	POST /api/admin/plugins/{id}/versions/{ver}/review {approve, note}
//	POST /api/admin/plugins/{id}  {tier?, blocked?: {reason} | null}

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// reservedPluginIDs：客户端内置插件的 id 和内置考试引擎，外部插件不能占
var reservedPluginIDs = map[string]bool{"start": true, "plan": true, "library": true, "cockpit": true, "settings": true,
	"plugins": true, "gakumas-engine": true, "gakumas_engine": true}

type ratingSummary struct {
	Avg   float64 `json:"avg"`
	Count int     `json:"count"`
}

// catalogEntry：目录里的一项（客户端 extplugin.MarketEntry 按这个解析）
type catalogEntry struct {
	ID          string         `json:"id"`
	Name        string         `json:"name"`
	Description string         `json:"description,omitempty"`
	Author      string         `json:"author"`
	Category    string         `json:"category"`
	Tier        string         `json:"tier"`
	Homepage    string         `json:"homepage,omitempty"`
	Repo        string         `json:"repo,omitempty"`
	Version     string         `json:"version"`
	Updated     time.Time      `json:"updated"`
	SHA256      string         `json:"sha256"`
	Size        int64          `json:"size"`
	Manifest    pluginManifest `json:"manifest"`
	Rating      ratingSummary  `json:"rating"`
	Downloads   int            `json:"downloads"`
}

type pluginDetail struct {
	catalogEntry
	Readme   string        `json:"readme,omitempty"`
	Versions []versionMeta `json:"versions"`
}

// approvedVersions：approved 的版本，按上传时间排（最新在后）
func (s *Store) approvedVersions(id string) []versionMeta {
	out := []versionMeta{}
	for _, v := range s.pluginVersions(id) {
		if v.Status == "approved" {
			out = append(out, v)
		}
	}
	return out
}

func (s *Store) ratings(id string) map[string]int {
	m := map[string]int{}
	_ = readJSON(filepath.Join(s.pluginDir(id), "ratings.json"), &m)
	return m
}

func summarizeRatings(m map[string]int) ratingSummary {
	if len(m) == 0 {
		return ratingSummary{}
	}
	sum := 0
	for _, v := range m {
		sum += v
	}
	return ratingSummary{Avg: math.Round(float64(sum)/float64(len(m))*10) / 10, Count: len(m)}
}

// catalogEntryOf：插件的目录项（最新 approved 版本）；没有 approved 版本返回 false
func (s *Store) catalogEntryOf(p pluginInfo) (catalogEntry, bool) {
	vs := s.approvedVersions(p.ID)
	if len(vs) == 0 {
		return catalogEntry{}, false
	}
	v := vs[0]
	for _, x := range vs[1:] { // 按 semver 取最高的（不按上传先后：2.0.0 之后补传 1.0.1，最新版还是 2.0.0）
		if compareSemver(x.Version, v.Version) > 0 {
			v = x
		}
	}
	var m pluginManifest
	_ = readJSON(filepath.Join(s.versionDir(p.ID, v.Version), "plugin.json"), &m)
	desc := p.Description
	if m.Description != "" {
		desc = m.Description
	}
	return catalogEntry{ID: p.ID, Name: p.Name, Description: desc, Author: p.Owner, Category: p.Category, Tier: p.Tier,
		Homepage: p.Homepage, Repo: p.Repo, Version: v.Version, Updated: v.Uploaded, SHA256: v.SHA256, Size: v.Size,
		Manifest: m, Rating: summarizeRatings(s.ratings(p.ID)), Downloads: s.downloadTotal(p.ID)}, true
}

func (s *Store) catalog() (entries []catalogEntry, blocked []map[string]string) {
	entries, blocked = []catalogEntry{}, []map[string]string{}
	for _, p := range s.allPlugins() {
		if p.Blocked != nil {
			blocked = append(blocked, map[string]string{"id": p.ID, "reason": p.Blocked.Reason})
			continue
		}
		if e, ok := s.catalogEntryOf(p); ok {
			entries = append(entries, e)
		}
	}
	return entries, blocked
}

func (a *App) handlePluginCatalog(w http.ResponseWriter, r *http.Request, _ string) {
	entries, blocked := a.store.catalog()
	body, _ := json.Marshal(map[string]any{"plugins": entries, "blocked": blocked})
	sum := sha256.Sum256(body)
	etag := `"` + hex.EncodeToString(sum[:8]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "public, no-cache")
	if strings.Contains(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(body)
}

func (a *App) handlePluginDetail(w http.ResponseWriter, r *http.Request, _ string) {
	p, ok := a.store.pluginInfoOf(r.PathValue("id"))
	if !ok || p.Blocked != nil {
		fail(w, 404, "没有这个插件")
		return
	}
	e, ok := a.store.catalogEntryOf(p)
	if !ok {
		fail(w, 404, "这个插件还没有上架的版本")
		return
	}
	readme, _ := os.ReadFile(filepath.Join(a.store.versionDir(p.ID, e.Version), "README.md"))
	vs := a.store.approvedVersions(p.ID)
	sort.Slice(vs, func(i, j int) bool { return vs[i].Uploaded.After(vs[j].Uploaded) })
	writeJSONResp(w, 200, pluginDetail{catalogEntry: e, Readme: string(readme), Versions: vs})
}

// ---- 下载计数：同来源同版本 10 分钟内只计一次（来源只在内存里记，重启清空无妨）

const downloadDedup = 10 * time.Minute

var (
	downloadSeenMu sync.Mutex
	downloadSeen   = map[string]time.Time{}
)

func (s *Store) downloadsPath(id string) string {
	return filepath.Join(s.pluginDir(id), "downloads.json")
}

func (s *Store) countDownload(id, ver, src string, now time.Time) {
	key := s.Data + "|" + id + "|" + ver + "|" + src
	downloadSeenMu.Lock()
	last, seen := downloadSeen[key]
	if seen && now.Sub(last) < downloadDedup {
		downloadSeenMu.Unlock()
		return
	}
	downloadSeen[key] = now
	downloadSeenMu.Unlock()
	pluginMu.Lock()
	defer pluginMu.Unlock()
	m := map[string]int{}
	_ = readJSON(s.downloadsPath(id), &m)
	m[ver]++
	_ = os.MkdirAll(s.pluginDir(id), 0o755)
	_ = writeJSON(s.downloadsPath(id), m, 0o644)
}

func (s *Store) downloadTotal(id string) int {
	m := map[string]int{}
	_ = readJSON(s.downloadsPath(id), &m)
	n := 0
	for _, v := range m {
		n += v
	}
	return n
}

func (a *App) handlePluginDownload(w http.ResponseWriter, r *http.Request, _ string) {
	id, ver := r.PathValue("id"), r.PathValue("ver")
	p, ok := a.store.pluginInfoOf(id)
	if !ok || p.Blocked != nil || !semverRe.MatchString(ver) {
		http.NotFound(w, r)
		return
	}
	var m versionMeta
	if readJSON(filepath.Join(a.store.versionDir(id, ver), "meta.json"), &m) != nil || m.Status != "approved" {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(filepath.Join(a.store.versionDir(id, ver), "plugin.zip"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	a.store.countDownload(id, ver, clientIP(r), time.Now())
	w.Header().Set("X-Plugin-SHA256", m.SHA256)
	w.Header().Set("Content-Disposition", `attachment; filename="`+id+"-"+ver+`.zip"`)
	http.ServeContent(w, r, id+"-"+ver+".zip", m.Uploaded, f)
}

// ---- 评分

func (a *App) handlePluginRating(w http.ResponseWriter, r *http.Request, user string) {
	id := r.PathValue("id")
	p, ok := a.store.pluginInfoOf(id)
	if !ok {
		fail(w, 404, "没有这个插件")
		return
	}
	if p.Owner == user {
		fail(w, 403, "作者不能给自己的插件评分")
		return
	}
	var b struct {
		Stars int `json:"stars"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&b) != nil || b.Stars < 1 || b.Stars > 5 {
		fail(w, 400, "评分要 1–5 星")
		return
	}
	pluginMu.Lock()
	m := a.store.ratings(id)
	m[user] = b.Stars
	err := writeJSON(filepath.Join(a.store.pluginDir(id), "ratings.json"), m, 0o644)
	pluginMu.Unlock()
	if err != nil {
		fail(w, 500, "保存失败："+err.Error())
		return
	}
	writeJSONResp(w, 200, map[string]any{"rating": summarizeRatings(m), "mine": b.Stars})
}

// ---- 管理员

func (a *App) handlePluginPending(w http.ResponseWriter, r *http.Request, user string) {
	if !isAdmin(user) {
		fail(w, 403, "只有管理员能看")
		return
	}
	type item struct {
		Plugin   pluginInfo      `json:"plugin"`
		Version  versionMeta     `json:"version"`
		Manifest pluginManifest  `json:"manifest"`
		Previous *pluginManifest `json:"previous,omitempty"` // 上一个 approved 版本的清单（审核页比对权限变化）
	}
	out := []item{}
	for _, p := range a.store.allPlugins() {
		vs := a.store.approvedVersions(p.ID)
		var prev *pluginManifest
		if len(vs) > 0 {
			var pm pluginManifest
			if readJSON(filepath.Join(a.store.versionDir(p.ID, vs[len(vs)-1].Version), "plugin.json"), &pm) == nil {
				prev = &pm
			}
		}
		for _, v := range a.store.pluginVersions(p.ID) {
			if v.Status != "pending" {
				continue
			}
			var m pluginManifest
			_ = readJSON(filepath.Join(a.store.versionDir(p.ID, v.Version), "plugin.json"), &m)
			out = append(out, item{Plugin: p, Version: v, Manifest: m, Previous: prev})
		}
	}
	writeJSONResp(w, 200, map[string]any{"pending": out})
}

func (a *App) handlePluginReview(w http.ResponseWriter, r *http.Request, user string) {
	if !isAdmin(user) {
		fail(w, 403, "只有管理员能审核")
		return
	}
	id, ver := r.PathValue("id"), r.PathValue("ver")
	var b struct {
		Approve bool   `json:"approve"`
		Note    string `json:"note"`
		SHA256  string `json:"sha256"` // 审核员看过的那份包的 sha256（待审队列里给的）
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&b) != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	if len(b.SHA256) != 64 {
		fail(w, 400, "要带上审核的那份包的 sha256（待审队列里有）")
		return
	}
	if _, ok := a.store.pluginInfoOf(id); !ok || !semverRe.MatchString(ver) {
		fail(w, 404, "没有这个插件或版本")
		return
	}
	status := "rejected"
	if b.Approve {
		status = "approved"
	}
	if err := a.store.setVersionStatus(id, ver, status, user, strings.TrimSpace(b.Note), b.SHA256); err != nil {
		if errors.Is(err, errPackageChanged) {
			fail(w, 409, err.Error())
			return
		}
		fail(w, 404, "没有这个版本")
		return
	}
	writeJSONResp(w, 200, map[string]any{"id": id, "version": ver, "status": status})
}

func (a *App) handlePluginAdmin(w http.ResponseWriter, r *http.Request, user string) {
	if !isAdmin(user) {
		fail(w, 403, "只有管理员能改")
		return
	}
	id := r.PathValue("id")
	var b map[string]json.RawMessage
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&b) != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	pluginMu.Lock()
	defer pluginMu.Unlock()
	p, ok := a.store.pluginInfoOf(id)
	if !ok {
		fail(w, 404, "没有这个插件")
		return
	}
	if raw, has := b["tier"]; has {
		var tier string
		if json.Unmarshal(raw, &tier) != nil || (tier != "official" && tier != "community") {
			fail(w, 400, "tier 只能是 official 或 community")
			return
		}
		p.Tier = tier
	}
	if raw, has := b["blocked"]; has {
		if string(raw) == "null" {
			p.Blocked = nil
		} else {
			var blk struct {
				Reason string `json:"reason"`
			}
			if json.Unmarshal(raw, &blk) != nil || strings.TrimSpace(blk.Reason) == "" {
				fail(w, 400, "屏蔽要写原因")
				return
			}
			p.Blocked = &pluginBlock{Reason: strings.TrimSpace(blk.Reason), At: time.Now().UTC()}
		}
	}
	if err := writeJSON(a.store.pluginInfoPath(id), p, 0o644); err != nil {
		fail(w, 500, "保存失败："+err.Error())
		return
	}
	writeJSONResp(w, 200, p)
}

// handlePluginAdminDownload：管理员下载任意状态的版本包（审核时看代码），不计下载数
func (a *App) handlePluginAdminDownload(w http.ResponseWriter, r *http.Request, user string) {
	if !isAdmin(user) {
		fail(w, 403, "只有管理员能下载待审的包")
		return
	}
	id, ver := r.PathValue("id"), r.PathValue("ver")
	if _, ok := a.store.pluginInfoOf(id); !ok || !semverRe.MatchString(ver) {
		http.NotFound(w, r)
		return
	}
	p := filepath.Join(a.store.versionDir(id, ver), "plugin.zip")
	if _, err := os.Stat(p); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="`+id+"-"+ver+`.zip"`)
	http.ServeFile(w, r, p)
}

// compareSemver 比两个 semver（semverRe 认得的）：主.次.修订按数字比；修订号一样时没有预发布的大，预发布按点分段比
func compareSemver(a, b string) int {
	split := func(v string) ([3]int, string) {
		var n [3]int
		core, pre, _ := strings.Cut(strings.SplitN(v, "+", 2)[0], "-")
		for i, part := range strings.SplitN(core, ".", 3) {
			n[i], _ = strconv.Atoi(part)
		}
		return n, pre
	}
	na, pa := split(a)
	nb, pb := split(b)
	for i := range na {
		if na[i] != nb[i] {
			if na[i] < nb[i] {
				return -1
			}
			return 1
		}
	}
	switch {
	case pa == pb:
		return 0
	case pa == "":
		return 1
	case pb == "":
		return -1
	}
	xa, xb := strings.Split(pa, "."), strings.Split(pb, ".")
	for i := 0; i < len(xa) && i < len(xb); i++ {
		ia, ea := strconv.Atoi(xa[i])
		ib, eb := strconv.Atoi(xb[i])
		switch {
		case ea == nil && eb == nil && ia != ib:
			if ia < ib {
				return -1
			}
			return 1
		case (ea == nil) != (eb == nil): // 数字段比字母段小
			if ea == nil {
				return -1
			}
			return 1
		case ea != nil && xa[i] != xb[i]:
			return strings.Compare(xa[i], xb[i])
		}
	}
	return len(xa) - len(xb)
}
