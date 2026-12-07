package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type catalogResp struct {
	Plugins []catalogEntry `json:"plugins"`
	Blocked []struct {
		ID     string `json:"id"`
		Reason string `json:"reason"`
	} `json:"blocked"`
}

func getCatalog(t *testing.T, do func(string, string, string, string) *httptest.ResponseRecorder) catalogResp {
	t.Helper()
	w := do("GET", "/api/plugins", "", "")
	if w.Code != 200 {
		t.Fatalf("目录 %d %s", w.Code, w.Body.String())
	}
	var c catalogResp
	if err := json.Unmarshal(w.Body.Bytes(), &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestReviewCatalogDownloadRating(t *testing.T) {
	t.Setenv("GKBENCH_ADMINS", "admin")
	app, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","description":"一句话","category":"exam"}`, "alice")
	pkg := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0",
		`,"contributes":{"advisors":[{"kind":"exam_advisor","modes":["hif"]}]}`)})
	if w := upload(t, do, "my-plugin", "alice", pkg); w.Code != 200 {
		t.Fatalf("上传 %d %s", w.Code, w.Body.String())
	}
	if c := getCatalog(t, do); len(c.Plugins) != 0 {
		t.Fatalf("没审核就进了目录：%+v", c.Plugins)
	}
	review := `{"approve":true,"note":"ok","sha256":"` + shaOf(pkg) + `"}`
	if w := do("POST", "/api/admin/plugins/my-plugin/versions/1.0.0/review", review, "bob"); w.Code != 403 {
		t.Fatalf("非管理员也能审 %d", w.Code)
	}
	if w := do("GET", "/api/admin/plugins/pending", "", "admin"); w.Code != 200 || !strings.Contains(w.Body.String(), "1.0.0") {
		t.Fatalf("待审队列 %d %s", w.Code, w.Body.String())
	}
	if w := do("POST", "/api/admin/plugins/my-plugin/versions/1.0.0/review", review, "admin"); w.Code != 200 {
		t.Fatalf("审核 %d %s", w.Code, w.Body.String())
	}
	c := getCatalog(t, do)
	if len(c.Plugins) != 1 {
		t.Fatalf("审核后不在目录：%+v", c)
	}
	e := c.Plugins[0]
	if e.ID != "my-plugin" || e.Version != "1.0.0" || e.Tier != "community" || e.SHA256 == "" || e.Size == 0 ||
		e.Author != "alice" || len(e.Manifest.Contributes.Advisors) != 1 {
		t.Fatalf("目录项不对：%+v", e)
	}

	// 新版本 pending：目录照旧是 1.0.0，详情只列 approved
	pkg2 := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.1.0", "")})
	_ = upload(t, do, "my-plugin", "alice", pkg2)
	if v := getCatalog(t, do).Plugins[0].Version; v != "1.0.0" {
		t.Fatalf("pending 的新版本进了目录：%s", v)
	}
	w := do("GET", "/api/plugins/my-plugin", "", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), "# 示例插件") || strings.Contains(w.Body.String(), "1.1.0") {
		t.Fatalf("详情 %d %s", w.Code, w.Body.String())
	}

	// 下载：只给 approved，带 sha256 头，计数
	w = do("GET", "/api/plugins/my-plugin/versions/1.0.0/plugin.zip", "", "")
	if w.Code != 200 || w.Body.Len() != len(pkg) || w.Header().Get("X-Plugin-SHA256") != e.SHA256 {
		t.Fatalf("下载 %d len=%d sha=%q", w.Code, w.Body.Len(), w.Header().Get("X-Plugin-SHA256"))
	}
	_ = do("GET", "/api/plugins/my-plugin/versions/1.0.0/plugin.zip", "", "") // 同一来源 10 分钟内不重复计
	if w := do("GET", "/api/plugins/my-plugin/versions/1.1.0/plugin.zip", "", ""); w.Code != 404 {
		t.Fatalf("pending 版本能下载 %d", w.Code)
	}
	if d := getCatalog(t, do).Plugins[0].Downloads; d != 1 {
		t.Fatalf("下载数应为 1，得 %d", d)
	}

	// 评分：作者不能自评、1–5、一人一票可改
	if w := do("POST", "/api/plugins/my-plugin/rating", `{"stars":5}`, ""); w.Code != 401 {
		t.Fatalf("没登录能评 %d", w.Code)
	}
	if w := do("POST", "/api/plugins/my-plugin/rating", `{"stars":5}`, "alice"); w.Code != 403 {
		t.Fatalf("作者能给自己评 %d", w.Code)
	}
	if w := do("POST", "/api/plugins/my-plugin/rating", `{"stars":6}`, "bob"); w.Code != 400 {
		t.Fatalf("6 星应 400，得 %d", w.Code)
	}
	_ = do("POST", "/api/plugins/my-plugin/rating", `{"stars":5}`, "bob")
	_ = do("POST", "/api/plugins/my-plugin/rating", `{"stars":3}`, "carol")
	_ = do("POST", "/api/plugins/my-plugin/rating", `{"stars":4}`, "bob")
	if r := getCatalog(t, do).Plugins[0].Rating; r.Count != 2 || r.Avg != 3.5 {
		t.Fatalf("评分 %+v", r)
	}

	// ETag
	w1 := do("GET", "/api/plugins", "", "")
	req := httptest.NewRequest("GET", "/api/plugins", nil)
	req.Header.Set("If-None-Match", w1.Header().Get("ETag"))
	rec := httptest.NewRecorder()
	app.routes(t.TempDir(), t.TempDir()).ServeHTTP(rec, req)
	if w1.Header().Get("ETag") == "" || rec.Code != 304 {
		t.Fatalf("ETag 没生效：etag=%q code=%d", w1.Header().Get("ETag"), rec.Code)
	}

	// 标官方、屏蔽
	if w := do("POST", "/api/admin/plugins/my-plugin", `{"tier":"official"}`, "admin"); w.Code != 200 {
		t.Fatalf("标官方 %d %s", w.Code, w.Body.String())
	}
	if tier := getCatalog(t, do).Plugins[0].Tier; tier != "official" {
		t.Fatalf("tier %s", tier)
	}
	if w := do("POST", "/api/admin/plugins/my-plugin", `{"blocked":{"reason":"会上传存档"}}`, "admin"); w.Code != 200 {
		t.Fatalf("屏蔽 %d", w.Code)
	}
	c = getCatalog(t, do)
	if len(c.Plugins) != 0 || len(c.Blocked) != 1 || c.Blocked[0].ID != "my-plugin" || c.Blocked[0].Reason != "会上传存档" {
		t.Fatalf("屏蔽后目录 %+v", c)
	}
	if w := do("GET", "/api/plugins/my-plugin/versions/1.0.0/plugin.zip", "", ""); w.Code != 404 {
		t.Fatalf("屏蔽后还能下载 %d", w.Code)
	}
	if w := do("POST", "/api/admin/plugins/my-plugin", `{"blocked":null}`, "admin"); w.Code != 200 || len(getCatalog(t, do).Plugins) != 1 {
		t.Fatalf("解除屏蔽 %d", w.Code)
	}
}

func TestDownloadCountDedup(t *testing.T) {
	s := &Store{Data: t.TempDir()}
	now := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	s.countDownload("p", "1.0.0", "1.1.1.1", now)
	s.countDownload("p", "1.0.0", "1.1.1.1", now.Add(5*time.Minute))  // 10 分钟内同来源：不计
	s.countDownload("p", "1.0.0", "2.2.2.2", now.Add(5*time.Minute))  // 别的来源：计
	s.countDownload("p", "1.0.0", "1.1.1.1", now.Add(11*time.Minute)) // 过了 10 分钟：计
	if n := s.downloadTotal("p"); n != 3 {
		t.Fatalf("下载数应为 3，得 %d", n)
	}
}

func TestReservedPluginIDs(t *testing.T) {
	_, do := pluginApp(t)
	for _, id := range []string{"settings", "library", "gakumas-engine"} {
		b := `{"id":"` + id + `","name":"x","category":"tools"}`
		if w := do("POST", "/api/plugins", b, "alice"); w.Code != 400 {
			t.Errorf("保留 id %s 应 400，得 %d", id, w.Code)
		}
	}
}

func TestAdminDownloadsPendingPackage(t *testing.T) {
	t.Setenv("GKBENCH_ADMINS", "admin")
	_, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")
	pkg := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")})
	_ = upload(t, do, "my-plugin", "alice", pkg)
	path := "/api/admin/plugins/my-plugin/versions/1.0.0/plugin.zip"
	if w := do("GET", path, "", "bob"); w.Code != 403 {
		t.Fatalf("非管理员能下待审包 %d", w.Code)
	}
	w := do("GET", path, "", "admin")
	if w.Code != 200 || w.Body.Len() != len(pkg) {
		t.Fatalf("管理员下待审包 %d len=%d", w.Code, w.Body.Len())
	}
	if w := do("GET", "/api/plugins/my-plugin/versions/1.0.0/plugin.zip", "", ""); w.Code != 404 {
		t.Fatalf("待审包公开接口应 404，得 %d", w.Code)
	}
}
