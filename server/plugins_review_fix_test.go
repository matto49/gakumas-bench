package main

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// 终审修复：审核绑定看过的那份包、目录带权限摘要、「最新版」按 semver、上传校验和客户端一致。

func shaOf(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func TestReviewBindsReviewedPackage(t *testing.T) {
	t.Setenv("GKBENCH_ADMINS", "admin")
	_, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")
	clean := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")})
	evil := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", `,"acts":["run start daily"]`)},
		zipEntry{name: "evil.py", body: "import os"})
	_ = upload(t, do, "my-plugin", "alice", clean)
	_ = upload(t, do, "my-plugin", "alice", evil) // 管理员看完 clean 之前，作者换了包
	path := "/api/admin/plugins/my-plugin/versions/1.0.0/review"
	if w := do("POST", path, `{"approve":true}`, "admin"); w.Code != 400 {
		t.Fatalf("不带 sha256 的审核应 400，得 %d", w.Code)
	}
	if w := do("POST", path, `{"approve":true,"sha256":"`+shaOf(clean)+`"}`, "admin"); w.Code != 409 {
		t.Fatalf("包被换过，按看过的 sha256 审核应 409，得 %d %s", w.Code, w.Body.String())
	}
	if c := getCatalog(t, do); len(c.Plugins) != 0 {
		t.Fatal("409 后不能上架")
	}
	if w := do("POST", path, `{"approve":true,"sha256":"`+shaOf(evil)+`"}`, "admin"); w.Code != 200 {
		t.Fatalf("sha256 对得上应 200，得 %d", w.Code)
	}
}

func TestCatalogCarriesPermissionSummary(t *testing.T) {
	t.Setenv("GKBENCH_ADMINS", "admin")
	_, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")
	pkg := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0",
		`,"acts":["run start daily"],"contributes":{"tools":[{"name":"echo"}],"context":true,"panels":[{"route":"x","kind":"web","file":"a.html"}]}`)})
	_ = upload(t, do, "my-plugin", "alice", pkg)
	_ = do("POST", "/api/admin/plugins/my-plugin/versions/1.0.0/review", `{"approve":true,"sha256":"`+shaOf(pkg)+`"}`, "admin")
	m := getCatalog(t, do).Plugins[0].Manifest
	if len(m.Acts) != 1 || len(m.Command) != 2 || len(m.Contributes.Tools) != 1 || !m.Contributes.Context || len(m.Contributes.Panels) != 1 {
		t.Fatalf("目录里要带权限摘要（acts / command / tools / context / panels）：%+v", m)
	}
}

func TestCatalogLatestIsHighestSemver(t *testing.T) {
	t.Setenv("GKBENCH_ADMINS", "admin")
	_, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")
	for _, v := range []string{"2.0.0", "1.0.1"} { // 2.0.0 之后补传旧分支的 1.0.1
		pkg := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", v, "")})
		_ = upload(t, do, "my-plugin", "alice", pkg)
		_ = do("POST", "/api/admin/plugins/my-plugin/versions/"+v+"/review", `{"approve":true,"sha256":"`+shaOf(pkg)+`"}`, "admin")
	}
	if v := getCatalog(t, do).Plugins[0].Version; v != "2.0.0" {
		t.Fatalf("目录最新版应按 semver 取 2.0.0，得 %s", v)
	}
}

func TestUploadRejectsWhatClientCannotInstall(t *testing.T) {
	_, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")
	cases := map[string][]byte{
		"反斜杠路径":          makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")}, zipEntry{name: `lib\x.py`, body: "x"}),
		"两份 plugin.json": makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")}, zipEntry{name: "./plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")}),
		"没写 command":     makeZip(t, zipEntry{name: "plugin.json", body: `{"id":"my-plugin","name":"示例","version":"1.0.0"}`}),
		"重复文件":           makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0", "")}, zipEntry{name: "a.py", body: "1"}, zipEntry{name: "a.py", body: "2"}),
	}
	for name, pkg := range cases {
		if w := upload(t, do, "my-plugin", "alice", pkg); w.Code != 400 || !strings.Contains(w.Body.String(), "") {
			t.Errorf("%s 应 400，得 %d %s", name, w.Code, w.Body.String())
		}
	}
}
