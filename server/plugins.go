package main

// 初星助手插件市场（hiro-gakumas-hero docs/ryugi/specs/2026-12-07-plugin-market-design.md 第 5 节）。
// 作者用 GitHub 登录后建插件、上传版本，管理员审核通过才上架；客户端从 /api/plugins 拿目录、下载包按 sha256 核对。
//
//	$DATA/plugins/<id>/plugin.json                 上架信息 pluginInfo
//	$DATA/plugins/<id>/versions/<ver>/plugin.json  作者上传的清单
//	$DATA/plugins/<id>/versions/<ver>/plugin.zip   包
//	$DATA/plugins/<id>/versions/<ver>/meta.json    versionMeta（sha256、审核状态…）
//	$DATA/plugins/<id>/ratings.json                {用户名: 1–5}
//	$DATA/plugins/<id>/downloads.json              {<版本>: 次数}
//
//	POST /api/plugins        {id, name, description, category, homepage?, repo?}  建插件（登录），先到先得
//	GET  /api/me/plugins     我的插件和各版本审核状态

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// pluginMu：插件目录下所有文件的读改写都在这一把锁里（量很小，不分插件）
var pluginMu sync.Mutex

// pluginIDRe：小写字母数字和连字符，3–40，字母数字开头结尾（同客户端 extplugin 的 id 规则）
var pluginIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$`)

var pluginCategories = map[string]bool{"exam": true, "produce": true, "source": true, "tools": true}

type pluginInfo struct {
	ID          string        `json:"id"`
	Owner       string        `json:"owner"`
	Name        string        `json:"name"`
	Description string        `json:"description,omitempty"`
	Category    string        `json:"category"`
	Homepage    string        `json:"homepage,omitempty"`
	Repo        string        `json:"repo,omitempty"`
	Tier        string        `json:"tier"` // official | community
	Created     time.Time     `json:"created"`
	Blocked     *pluginBlock  `json:"blocked,omitempty"`
	Versions    []versionMeta `json:"versions,omitempty"` // 只在「我的插件」里带
}

type pluginBlock struct {
	Reason string    `json:"reason"`
	At     time.Time `json:"at"`
}

func validPluginID(id string) bool { return pluginIDRe.MatchString(id) }

func (s *Store) pluginsDir() string         { return filepath.Join(s.Data, "plugins") }
func (s *Store) pluginDir(id string) string { return filepath.Join(s.pluginsDir(), id) }
func (s *Store) pluginInfoPath(id string) string {
	return filepath.Join(s.pluginDir(id), "plugin.json")
}

var errPluginExists = errors.New("插件 id 已被占用")

type createPluginReq struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Category    string `json:"category"`
	Homepage    string `json:"homepage"`
	Repo        string `json:"repo"`
}

func (r createPluginReq) check() string {
	switch {
	case !validPluginID(r.ID):
		return "插件 id 只能用小写字母、数字和连字符，3–40 个字符，字母或数字开头结尾"
	case reservedPluginIDs[r.ID]:
		return "这个 id 是保留的（初星助手内置插件在用）"
	case strings.TrimSpace(r.Name) == "" || len([]rune(r.Name)) > 40:
		return "名称不能为空，最多 40 个字"
	case len([]rune(r.Description)) > 200:
		return "简介最多 200 个字"
	case !pluginCategories[r.Category]:
		return "分类只能是 exam、produce、source、tools"
	}
	return ""
}

// createPlugin：先到先得；owner 是当前用户，缺省社区档
func (s *Store) createPlugin(owner string, r createPluginReq) (pluginInfo, error) {
	pluginMu.Lock()
	defer pluginMu.Unlock()
	if _, err := os.Stat(s.pluginInfoPath(r.ID)); err == nil {
		return pluginInfo{}, errPluginExists
	}
	info := pluginInfo{ID: r.ID, Owner: owner, Name: strings.TrimSpace(r.Name), Description: strings.TrimSpace(r.Description),
		Category: r.Category, Homepage: r.Homepage, Repo: r.Repo, Tier: "community", Created: time.Now().UTC()}
	if err := os.MkdirAll(s.pluginDir(r.ID), 0o755); err != nil {
		return pluginInfo{}, err
	}
	return info, writeJSON(s.pluginInfoPath(r.ID), info, 0o644)
}

// pluginInfoOf 读一个插件的上架信息；不存在返回 false
func (s *Store) pluginInfoOf(id string) (pluginInfo, bool) {
	var info pluginInfo
	if !validPluginID(id) || readJSON(s.pluginInfoPath(id), &info) != nil {
		return pluginInfo{}, false
	}
	return info, true
}

// allPlugins：所有插件的上架信息，按 id 排
func (s *Store) allPlugins() []pluginInfo {
	ents, _ := os.ReadDir(s.pluginsDir())
	out := []pluginInfo{}
	for _, e := range ents {
		if info, ok := s.pluginInfoOf(e.Name()); ok && e.IsDir() {
			out = append(out, info)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (s *Store) listMyPlugins(user string) []pluginInfo {
	out := []pluginInfo{}
	for _, p := range s.allPlugins() {
		if p.Owner == user {
			p.Versions = s.pluginVersions(p.ID)
			out = append(out, p)
		}
	}
	return out
}

func (a *App) handleCreatePlugin(w http.ResponseWriter, r *http.Request, user string) {
	var req createPluginReq
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req) != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	if msg := req.check(); msg != "" {
		fail(w, 400, msg)
		return
	}
	info, err := a.store.createPlugin(user, req)
	if errors.Is(err, errPluginExists) {
		fail(w, 409, err.Error())
		return
	}
	if err != nil {
		fail(w, 500, "保存失败："+err.Error())
		return
	}
	writeJSONResp(w, 200, info)
}

func (a *App) handleMyPlugins(w http.ResponseWriter, r *http.Request, user string) {
	writeJSONResp(w, 200, map[string]any{"plugins": a.store.listMyPlugins(user)})
}

// versionMeta：一个版本的元数据（$DATA/plugins/<id>/versions/<ver>/meta.json）
type versionMeta struct {
	Version    string     `json:"version"`
	SHA256     string     `json:"sha256"`
	Size       int64      `json:"size"`
	Uploaded   time.Time  `json:"uploaded"`
	Notes      string     `json:"notes,omitempty"`
	Status     string     `json:"status"` // pending | approved | rejected
	Reviewer   string     `json:"reviewer,omitempty"`
	Reviewed   *time.Time `json:"reviewed,omitempty"`
	ReviewNote string     `json:"review_note,omitempty"`
}

func (s *Store) versionDir(id, ver string) string {
	return filepath.Join(s.pluginDir(id), "versions", ver)
}

// pluginVersions：这个插件的所有版本元数据，按上传时间排（新的在后）
func (s *Store) pluginVersions(id string) []versionMeta {
	ents, _ := os.ReadDir(filepath.Join(s.pluginDir(id), "versions"))
	out := []versionMeta{}
	for _, e := range ents {
		var m versionMeta
		if e.IsDir() && readJSON(filepath.Join(s.versionDir(id, e.Name()), "meta.json"), &m) == nil {
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Uploaded.Before(out[j].Uploaded) })
	return out
}
