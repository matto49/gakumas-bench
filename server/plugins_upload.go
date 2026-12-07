package main

// 插件市场：上传版本（设计稿 5.2 / 5.3）。
//
//	POST /api/plugins/{id}/versions   multipart：package = plugin.zip，notes = 更新说明，readme = 说明（markdown，可空）
//
// 清单只认包里的 plugin.json（一份为准，不另传）；校验通过存成 pending，等管理员审核。

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const maxPluginZip = 50 << 20 // 包最大 50 MB

//go:embed plugin_rules.json
var pluginRulesJSON []byte

// pluginRules：advisors 能写的种类 / 模式 / 页面，和 hiro 的 PRODUCE_PAGES、FIELD_CATALOG 对齐（文件里写着来源提交）
var pluginRules = func() struct {
	Kinds        []string `json:"kinds"`
	Modes        []string `json:"modes"`
	ProducePages []string `json:"produce_pages"`
	SourcePages  []string `json:"source_pages"`
	Trust        []string `json:"trust"`
} {
	var r struct {
		Kinds        []string `json:"kinds"`
		Modes        []string `json:"modes"`
		ProducePages []string `json:"produce_pages"`
		SourcePages  []string `json:"source_pages"`
		Trust        []string `json:"trust"`
	}
	if err := json.Unmarshal(pluginRulesJSON, &r); err != nil {
		panic("plugin_rules.json 读不出来：" + err.Error())
	}
	return r
}()

var semverRe = regexp.MustCompile(`^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$`)

// requiresRe：requires.hiro 的写法（同客户端：>=0.1.1、0.1.1、^0.1 这类；只核大概形状）
var requiresRe = regexp.MustCompile(`^(>=|<=|>|<|=|\^|~)?\s*\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?$`)

// pluginManifest：上传时要核的清单字段（客户端 extplugin.Manifest 的子集 + 市场新增字段）
type pluginManifest struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Category    string `json:"category"`
	UsesHidden  bool   `json:"uses_hidden"`
	// Acts / Command / Contributes 的工具、上下文、面板是用户要同意的权限：原样带进目录和审核页，客户端装之前显示、更新时比差异
	Acts     []string `json:"acts,omitempty"`
	Command  []string `json:"command,omitempty"`
	Requires struct {
		Hiro string `json:"hiro"`
	} `json:"requires"`
	Contributes struct {
		Advisors []advisorDecl    `json:"advisors"`
		Tools    []map[string]any `json:"tools,omitempty"`
		Context  bool             `json:"context,omitempty"`
		Panels   []map[string]any `json:"panels,omitempty"`
	} `json:"contributes"`
}

type advisorDecl struct {
	Kind  string   `json:"kind"`
	Modes []string `json:"modes,omitempty"`
	Pages []string `json:"pages,omitempty"`
	Trust string   `json:"trust,omitempty"`
}

func inList(xs []string, v string) bool {
	for _, x := range xs {
		if x == v {
			return true
		}
	}
	return false
}

// validateManifest：清单字段合法、id 和 URL 里的一致
func validateManifest(id string, m pluginManifest) error {
	switch {
	case m.ID != id:
		return fmt.Errorf("包里 plugin.json 的 id 是 %q，和插件 %q 不一致", m.ID, id)
	case !semverRe.MatchString(m.Version):
		return fmt.Errorf("version %q 不是 semver（如 1.2.3）", m.Version)
	case len(m.Command) == 0 || strings.TrimSpace(m.Command[0]) == "":
		return errors.New("plugin.json 没写怎么启动（command），客户端装不上")
	case strings.TrimSpace(m.Name) == "":
		return errors.New("plugin.json 缺 name")
	case m.Category != "" && !pluginCategories[m.Category]:
		return fmt.Errorf("category %q 不认识（exam / produce / source / tools）", m.Category)
	case m.Requires.Hiro != "" && !requiresRe.MatchString(m.Requires.Hiro):
		return fmt.Errorf("requires.hiro %q 写法不对（如 >=0.1.3）", m.Requires.Hiro)
	}
	seen := map[string]bool{}
	for _, a := range m.Contributes.Advisors {
		if !inList(pluginRules.Kinds, a.Kind) {
			return fmt.Errorf("advisors 里的种类 %q 不认识", a.Kind)
		}
		if seen[a.Kind] {
			return fmt.Errorf("advisors 里 %s 写了不止一项（每种最多一项）", a.Kind)
		}
		seen[a.Kind] = true
		for _, md := range a.Modes {
			if !inList(pluginRules.Modes, md) {
				return fmt.Errorf("%s 的模式 %q 不认识", a.Kind, md)
			}
		}
		pages := pluginRules.ProducePages
		if a.Kind == "observation_source" {
			pages = pluginRules.SourcePages
		}
		for _, p := range a.Pages {
			if !inList(pages, p) {
				return fmt.Errorf("%s 的页面 %q 不在允许列表里", a.Kind, p)
			}
		}
		if a.Trust != "" && !inList(pluginRules.Trust, a.Trust) {
			return fmt.Errorf("%s 的 trust %q 只能是 save / screen / infer", a.Kind, a.Trust)
		}
	}
	return nil
}

// validateZip：能打开、没有绝对路径 / .. / 符号链接，根目录有 plugin.json；返回解析出的清单
func validateZip(raw []byte) (pluginManifest, error) {
	var m pluginManifest
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return m, errors.New("不是 zip 包")
	}
	var manifest []byte
	seen := map[string]bool{}
	for _, f := range zr.File {
		name := f.Name
		if strings.Contains(name, "\\") { // 客户端（zipEntryPath）不认反斜杠路径：审核通过也装不上
			return m, fmt.Errorf("包里的路径 %q 用了反斜杠，请用 / 分隔（打包工具换成 zip -r 或 7z 的 zip 格式）", name)
		}
		clean := path.Clean(name)
		if !strings.HasSuffix(name, "/") {
			if seen[clean] { // 客户端解包用 O_EXCL，重复的文件装不上；两份 plugin.json 审核看到的也不一定是装上的那份
				return m, fmt.Errorf("包里 %q 出现了不止一次", clean)
			}
			seen[clean] = true
		}
		if strings.HasPrefix(name, "/") || strings.HasPrefix(clean, "../") || clean == ".." || filepath.IsAbs(name) ||
			(len(name) > 1 && name[1] == ':') {
			return m, fmt.Errorf("包里有不安全的路径 %q", name)
		}
		if f.Mode()&os.ModeSymlink != 0 {
			return m, fmt.Errorf("包里不能有符号链接（%s）", name)
		}
		if clean == "plugin.json" {
			rc, err := f.Open()
			if err != nil {
				return m, err
			}
			manifest, err = io.ReadAll(io.LimitReader(rc, 1<<20))
			_ = rc.Close()
			if err != nil {
				return m, err
			}
		}
	}
	if manifest == nil {
		return m, errors.New("包的根目录没有 plugin.json")
	}
	if err := json.Unmarshal(manifest, &m); err != nil {
		return m, fmt.Errorf("plugin.json 不是合法 JSON：%v", err)
	}
	return m, nil
}

var (
	errVersionLocked = errors.New("这个版本已经上架，不能覆盖；请升版本号再传")
	errNotOwner      = errors.New("只有插件作者能传新版本")
	errNoPlugin      = errors.New("没有这个插件")
)

// uploadVersion：校验后存包、清单、元数据（pending）。同版本号 pending / rejected 的可以重传，approved 的不行
func (s *Store) uploadVersion(user, id string, raw []byte, notes, readme string) (versionMeta, error) {
	info, ok := s.pluginInfoOf(id)
	if !ok {
		return versionMeta{}, errNoPlugin
	}
	if info.Owner != user {
		return versionMeta{}, errNotOwner
	}
	if len(raw) > maxPluginZip {
		return versionMeta{}, fmt.Errorf("包超过 %d MB 上限", maxPluginZip>>20)
	}
	m, err := validateZip(raw)
	if err != nil {
		return versionMeta{}, err
	}
	if err := validateManifest(id, m); err != nil {
		return versionMeta{}, err
	}
	pluginMu.Lock()
	defer pluginMu.Unlock()
	dir := s.versionDir(id, m.Version)
	var old versionMeta
	if readJSON(filepath.Join(dir, "meta.json"), &old) == nil && old.Status == "approved" {
		return versionMeta{}, errVersionLocked
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return versionMeta{}, err
	}
	sum := sha256.Sum256(raw)
	meta := versionMeta{Version: m.Version, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(raw)), Uploaded: time.Now().UTC(),
		Notes: strings.TrimSpace(notes), Status: "pending"}
	if err := os.WriteFile(filepath.Join(dir, "plugin.zip"), raw, 0o644); err != nil {
		return versionMeta{}, err
	}
	if err := writeJSON(filepath.Join(dir, "plugin.json"), m, 0o644); err != nil {
		return versionMeta{}, err
	}
	if err := os.WriteFile(filepath.Join(dir, "README.md"), []byte(readme), 0o644); err != nil {
		return versionMeta{}, err
	}
	return meta, writeJSON(filepath.Join(dir, "meta.json"), meta, 0o644)
}

// setVersionStatus：审核结果写进 meta（管理员接口和测试用）
// errPackageChanged：审核的那份包（sha256）已经不是现在存着的包（作者在审核中途重传了）
var errPackageChanged = errors.New("这个版本的包在你审核时被作者重传过，sha256 对不上；请刷新待审队列，重新看现在这份")

// setVersionStatus：审核结果写进 meta。sha256 不空时要和存着的包一致（审核绑定管理员看过的那份，防审核中途换包）。
func (s *Store) setVersionStatus(id, ver, status, reviewer, note, sha string) error {
	pluginMu.Lock()
	defer pluginMu.Unlock()
	p := filepath.Join(s.versionDir(id, ver), "meta.json")
	var m versionMeta
	if err := readJSON(p, &m); err != nil {
		return err
	}
	if sha != "" && !strings.EqualFold(sha, m.SHA256) {
		return errPackageChanged
	}
	now := time.Now().UTC()
	m.Status, m.Reviewer, m.Reviewed, m.ReviewNote = status, reviewer, &now, note
	return writeJSON(p, m, 0o644)
}

func (a *App) handleUploadVersion(w http.ResponseWriter, r *http.Request, user string) {
	id := r.PathValue("id")
	r.Body = http.MaxBytesReader(w, r.Body, maxPluginZip+(1<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		fail(w, 400, "要用 multipart 上传（package = plugin.zip）："+err.Error())
		return
	}
	f, _, err := r.FormFile("package")
	if err != nil {
		fail(w, 400, "缺 package（plugin.zip）")
		return
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, maxPluginZip+1))
	if err != nil {
		fail(w, 400, "读包失败："+err.Error())
		return
	}
	meta, err := a.store.uploadVersion(user, id, raw, r.FormValue("notes"), r.FormValue("readme"))
	switch {
	case errors.Is(err, errNoPlugin):
		fail(w, 404, err.Error())
	case errors.Is(err, errNotOwner):
		fail(w, 403, err.Error())
	case errors.Is(err, errVersionLocked):
		fail(w, 409, err.Error())
	case err != nil:
		fail(w, 400, err.Error())
	default:
		writeJSONResp(w, 200, meta)
	}
}
