package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
)

// 竞技场编成的统合码（GKMSCode，Gkmscode 开头）：编码、解码都由 gkbench/codes.py 做（字典在 gkbench/vendor/GKMSCode）。
// 单独一个子进程，第一次用到才起：不占引擎子进程，核对成绩在忙时复制编成码也不用等。
// 命令默认是引擎子进程的那个解释器加 -m gkbench.codes，要换用环境变量 GKBENCH_CODES。

const (
	contestCodeMaxBody   = 32 << 10
	contestCodePerMinute = 60
)

var (
	contestCodeLimit limiter
	contestCodeNote  = regexp.MustCompile(`^[0-9A-Za-z-]{0,160}$`)
)

func codesWorker(argv []string, dir string) *Worker {
	cmd := []string{argv[0], "-B", "-m", "gkbench.codes"}
	if v := strings.Fields(os.Getenv("GKBENCH_CODES")); len(v) > 0 {
		cmd = v
	}
	return &Worker{idx: 100, argv: cmd, dir: dir}
}

// handleContestCode POST /api/contest/code
//
//	{"op": "encode", "doc": 编成, "note"?} → {"text": 码}
//	{"op": "decode", "text": 码或链接}      → {"doc": 编成, "note": 备注或 null}
func (a *App) handleContestCode(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if contestCodeLimit.count(ip, time.Minute) >= contestCodePerMinute {
		fail(w, 429, "点得太快了，过一分钟再试")
		return
	}
	contestCodeLimit.add(ip)
	r.Body = http.MaxBytesReader(w, r.Body, contestCodeMaxBody)
	var body struct {
		Op   string         `json:"op"`
		Doc  map[string]any `json:"doc"`
		Note string         `json:"note"`
		Text string         `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		fail(w, 400, "请求体不是 JSON")
		return
	}
	req := map[string]any{"op": body.Op}
	switch {
	case body.Op == "encode" && body.Doc != nil && contestCodeNote.MatchString(body.Note):
		req["doc"], req["note"] = body.Doc, body.Note
	case body.Op == "decode":
		req["text"] = body.Text
	default:
		fail(w, 400, "请求不对")
		return
	}
	if a.codes == nil {
		fail(w, 503, "编成码暂时用不了，过一会再试")
		return
	}
	rep, _, err := a.codes.Call(req)
	if err != nil {
		if user, _ := rep["user"].(bool); user && errors.Is(err, errEngine) {
			msg, _ := rep["error"].(string)
			fail(w, 400, msg)
			return
		}
		log.Printf("编成码：%v", err)
		fail(w, 503, "编成码暂时用不了，过一会再试")
		return
	}
	if body.Op == "encode" {
		writeJSONResp(w, 200, map[string]any{"text": rep["text"]})
		return
	}
	writeJSONResp(w, 200, map[string]any{"doc": rep["doc"], "note": rep["note"]})
}
