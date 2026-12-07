package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

// pluginApp：插件市场接口的测试服务（同 tierVoteApp 的做法）。user 为空 = 不带令牌。
func pluginApp(t *testing.T) (*App, func(method, path, body, user string) *httptest.ResponseRecorder) {
	t.Helper()
	app := &App{store: &Store{Data: t.TempDir()}, jobs: map[string]*Job{}}
	mux := app.routes(t.TempDir(), t.TempDir())
	toks := map[string]string{}
	return app, func(method, path, body, user string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" && strings.HasPrefix(body, "{") {
			r.Header.Set("Content-Type", "application/json")
		}
		if strings.HasPrefix(body, "--") { // multipart：第一行是 --<boundary>
			b := strings.TrimPrefix(strings.SplitN(body, "\r\n", 2)[0], "--")
			r.Header.Set("Content-Type", "multipart/form-data; boundary="+b)
		}
		if user != "" {
			if toks[user] == "" {
				toks[user], _ = app.store.issueToken(user, "cli", "", 0)
			}
			r.Header.Set("Authorization", "Bearer "+toks[user])
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
}

func TestCreatePluginOwnerAndIDRules(t *testing.T) {
	_, do := pluginApp(t)
	body := `{"id":"my-plugin","name":"我的插件","description":"一句话","category":"exam"}`
	if w := do("POST", "/api/plugins", body, ""); w.Code != 401 {
		t.Fatalf("没登录也能建 %d", w.Code)
	}
	w := do("POST", "/api/plugins", body, "alice")
	if w.Code != 200 {
		t.Fatalf("建插件失败 %d %s", w.Code, w.Body.String())
	}
	var got pluginInfo
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	if got.ID != "my-plugin" || got.Owner != "alice" || got.Tier != "community" || got.Category != "exam" {
		t.Fatalf("建出来的不对：%+v", got)
	}
	if w := do("POST", "/api/plugins", body, "bob"); w.Code != 409 {
		t.Fatalf("重复 id 应 409，得 %d", w.Code)
	}
	for _, bad := range []string{"My-Plugin", "ab", "has_underscore", "-lead", strings.Repeat("a", 41), "../x"} {
		b := `{"id":"` + bad + `","name":"x","category":"exam"}`
		if w := do("POST", "/api/plugins", b, "alice"); w.Code != 400 {
			t.Errorf("非法 id %q 应 400，得 %d", bad, w.Code)
		}
	}
	if w := do("POST", "/api/plugins", `{"id":"no-cat","name":"x","category":"weird"}`, "alice"); w.Code != 400 {
		t.Errorf("非法分类应 400，得 %d", w.Code)
	}
	_ = do("POST", "/api/plugins", `{"id":"bobs-plugin","name":"b","category":"tools"}`, "bob")
	w = do("GET", "/api/me/plugins", "", "alice")
	if w.Code != 200 {
		t.Fatalf("我的插件 %d", w.Code)
	}
	var mine struct {
		Plugins []pluginInfo `json:"plugins"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &mine)
	if len(mine.Plugins) != 1 || mine.Plugins[0].ID != "my-plugin" {
		t.Fatalf("我的插件只该有自己的：%+v", mine.Plugins)
	}
}

// doMultipart：multipart 请求体交给 do（do 按 -- 开头认出来、带上 boundary）
func doMultipart(do func(string, string, string, string) *httptest.ResponseRecorder, path, user, _ string, body []byte) *httptest.ResponseRecorder {
	return do("POST", path, string(body), user)
}
