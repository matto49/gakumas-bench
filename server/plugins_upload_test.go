package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"
)

type zipEntry struct {
	name, body string
	symlink    bool
}

func makeZip(t *testing.T, entries ...zipEntry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		hdr := &zip.FileHeader{Name: e.name, Method: zip.Deflate}
		if e.symlink {
			hdr.SetMode(0o777 | 1<<27) // os.ModeSymlink
		}
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte(e.body))
	}
	_ = zw.Close()
	return buf.Bytes()
}

func manifestJSON(id, ver string, extra string) string {
	return `{"id":"` + id + `","name":"示例","version":"` + ver + `","command":["python","main.py"]` + extra + `}`
}

// upload 发一个上传请求：multipart 里 package = zip，notes / readme 文本
func upload(t *testing.T, do func(string, string, string, string) *httptest.ResponseRecorder, id, user string, zipBytes []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("package", "plugin.zip")
	_, _ = fw.Write(zipBytes)
	_ = mw.WriteField("notes", "第一版")
	_ = mw.WriteField("readme", "# 示例插件")
	_ = mw.Close()
	return doMultipart(do, "/api/plugins/"+id+"/versions", user, mw.FormDataContentType(), body.Bytes())
}

func TestUploadVersionValidation(t *testing.T) {
	app, do := pluginApp(t)
	_ = do("POST", "/api/plugins", `{"id":"my-plugin","name":"示例","category":"exam"}`, "alice")

	good := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.0",
		`,"contributes":{"advisors":[{"kind":"produce_advisor","modes":["hif"],"pages":["ACTION_SELECT"]}]}`)}, zipEntry{name: "main.py", body: "print(1)"})
	if w := upload(t, do, "my-plugin", "bob", good); w.Code != 403 {
		t.Fatalf("别人也能传 %d %s", w.Code, w.Body.String())
	}
	w := upload(t, do, "my-plugin", "alice", good)
	if w.Code != 200 {
		t.Fatalf("合法包传不上 %d %s", w.Code, w.Body.String())
	}
	var m versionMeta
	_ = json.Unmarshal(w.Body.Bytes(), &m)
	sum := sha256.Sum256(good)
	if m.Status != "pending" || m.Version != "1.0.0" || m.SHA256 != hex.EncodeToString(sum[:]) || m.Size != int64(len(good)) {
		t.Fatalf("元数据不对：%+v", m)
	}

	bad := map[string][]byte{
		"路径穿越":        makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.1", "")}, zipEntry{name: "../evil", body: "x"}),
		"绝对路径":        makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.1", "")}, zipEntry{name: "/etc/x", body: "x"}),
		"符号链接":        makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.1", "")}, zipEntry{name: "link", body: "/etc/passwd", symlink: true}),
		"没有清单":        makeZip(t, zipEntry{name: "main.py", body: "x"}),
		"id 不一致":      makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("other-id", "1.0.1", "")}),
		"版本不是 semver": makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "v1", "")}),
		"不存在的页面": makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.1",
			`,"contributes":{"advisors":[{"kind":"produce_advisor","modes":["hif"],"pages":["NO_SUCH_PAGE"]}]}`)}),
		"不认识的种类": makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.1",
			`,"contributes":{"advisors":[{"kind":"magic","modes":["hif"]}]}`)}),
		"不是 zip": []byte("not a zip"),
	}
	for name, z := range bad {
		if w := upload(t, do, "my-plugin", "alice", z); w.Code != 400 {
			t.Errorf("%s 应拒收（400），得 %d %s", name, w.Code, w.Body.String())
		}
	}
	big := makeZip(t, zipEntry{name: "plugin.json", body: manifestJSON("my-plugin", "1.0.2", "")}, zipEntry{name: "blob", body: strings.Repeat("x", 1)})
	if w := uploadSized(t, do, "my-plugin", "alice", big, maxPluginZip+1); w.Code != 400 && w.Code != 413 {
		t.Errorf("超过上限应拒收，得 %d", w.Code)
	}

	// 已 approved 的同版本号不能覆盖；pending 的可以重传
	if w := upload(t, do, "my-plugin", "alice", good); w.Code != 200 {
		t.Fatalf("pending 的同版本应能重传 %d %s", w.Code, w.Body.String())
	}
	if err := app.store.setVersionStatus("my-plugin", "1.0.0", "approved", "admin", "", ""); err != nil {
		t.Fatal(err)
	}
	if w := upload(t, do, "my-plugin", "alice", good); w.Code != 409 {
		t.Fatalf("已上架的版本不能覆盖，得 %d", w.Code)
	}
	if w := upload(t, do, "no-such", "alice", good); w.Code != 404 {
		t.Fatalf("不存在的插件应 404，得 %d", w.Code)
	}
}

// uploadSized：上传一个内容长度为 n 的包（用来测大小上限，不真造 50MB 的 zip）
func uploadSized(t *testing.T, do func(string, string, string, string) *httptest.ResponseRecorder, id, user string, head []byte, n int) *httptest.ResponseRecorder {
	t.Helper()
	pad := make([]byte, n-len(head))
	return upload(t, do, id, user, append(append([]byte{}, head...), pad...))
}
