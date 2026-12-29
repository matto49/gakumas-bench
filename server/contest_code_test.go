package main

import (
	"encoding/json"
	"fmt"
	"os/exec"
	"strings"
	"testing"
)

// 编成码接口（contest_code.go）：用真的子进程 gkbench.codes 跑一个来回。它只要 Python 标准库，不用引擎
func codeApp(t *testing.T) func(body string) (int, map[string]any) {
	t.Helper()
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("没有 python3")
	}
	app, h, _ := routesApp(t)
	app.codes = codesWorker([]string{py}, "..")
	t.Cleanup(app.codes.stop)
	contestCodeLimit = limiter{}
	return func(body string) (int, map[string]any) {
		w := doAssist(h, "POST", "/api/contest/code", body, "10.8.0.1")
		var v map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &v)
		return w.Code, v
	}
}

const codeDoc = `{"v":1,"season":"pvp_rate_config-58","stage":2,"mode":"#","support":1.88,"params":[2100,2700,1200],"stamina":57,
 "idol":"i_card-hmsz-3-018","items":["pitem_02-3-398-1",null,null,null],
 "main":[["p_card-02-ido-3_208",1,{}],null,null,null,null,null],"sub":[null,null,null,null,null,null]}`

func TestContestCodeRoundTrip(t *testing.T) {
	post := codeApp(t)
	code, v := post(`{"op":"encode","note":"R-rs-1a","doc":` + codeDoc + `}`)
	text, _ := v["text"].(string)
	if code != 200 || !strings.HasPrefix(text, "GkmscodeC") || len(text) > 90 {
		t.Fatalf("%d %v", code, v)
	}
	b, _ := json.Marshal(map[string]string{"op": "decode", "text": "https://gakumas.wiki/contest#c=" + text})
	code, v = post(string(b))
	var want map[string]any
	_ = json.Unmarshal([]byte(codeDoc), &want)
	if code != 200 || v["note"] != "R-rs-1a" || fmt.Sprint(v["doc"]) != fmt.Sprint(want) {
		t.Fatalf("%d %v", code, v)
	}
}

func TestContestCodeSaysWhatIsWrong(t *testing.T) {
	post := codeApp(t)
	for body, want := range map[string]string{
		`{"op":"decode","text":"GkmscodeCabcdefgh"}`:     "码对不上",
		`{"op":"decode","text":""}`:                      "要粘贴一个码",
		`{"op":"encode","doc":{"v":1}}`:                  "编成不完整",
		`{"op":"encode","note":"a b","doc":{"v":1}}`:     "请求不对",
		`{"op":"convert","text":"GkmscodeCabcdefghijk"}`: "请求不对",
	} {
		code, v := post(body)
		if msg, _ := v["detail"].(string); code != 400 || !strings.Contains(msg, want) {
			t.Errorf("%s: %d %v，要有「%s」", body, code, v, want)
		}
	}
}

func TestContestCodeLimited(t *testing.T) {
	post := codeApp(t)
	for range contestCodePerMinute {
		contestCodeLimit.add("10.8.0.1")
	}
	if code, _ := post(`{"op":"decode","text":"x"}`); code != 429 {
		t.Fatalf("code %d", code)
	}
}
