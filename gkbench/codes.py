"""统合码 GKMSCode 的子进程：Go 服务器（server/contest_code.go）拉起它，按行收发 JSON，协议同 worker.py。

网页的竞技场编成码用它编、用它读。和 GKMS 引擎分开跑：这里只用标准库，不加载引擎，核对成绩在忙时也不用排队。
码的格式和字典在 vendor/GKMSCode（GKMSMainWheel 的公开版，AGPL-3.0）。

请求 {"op", "rid", ...}，回复 {"rid", "ok": true, ...} 或 {"rid", "ok": false, "error": 一句话, "user": 是不是码本身的问题}
  encode {doc, note?}   编成 → {text}。note 以明文放在码里，校验连它一起算
  decode {text}         码（或带 #c= 的链接、GKMS 网站以前的 #l= 链接）→ {doc, note}
"""
from __future__ import annotations

import json
import sys

from .vendor.GKMSCode import gkmscode as GC
from .vendor.GKMSCode.gkmscode import dictionary
from .vendor.GKMSCode.gkmscode.kinds import _cs_ok

KIND = "cs"             # 竞技场编成
MAX_TEXT = 4096
MAX_ODD = 1200          # 字典不认识的编号合起来最多几个字：编码用时随它平方涨


def check(doc):
    """只编页面那种编成。别的形状 GKMSCode 会原样写成 JSON（一两千字），这里不收，码就总是短的"""
    if not _cs_ok(doc, True):
        raise GC.CodeError("编成不完整，编不了码")
    index = dictionary.load().index
    ids = [("season", doc["season"]), ("idol", doc["idol"])] + [("item", x) for x in doc["items"]]
    for c in doc["main"] + doc["sub"]:
        if c:
            ids += [("card", c[0])] + [("custom", z) for z in c[2]]
    if sum(len(x) for t, x in ids if x and x not in index[t]) > MAX_ODD:
        raise GC.CodeError("编成里不认识的卡太多了，编不了码")


def handle(req):
    op = req["op"]
    if op == "encode":
        doc = req.get("doc")
        if not isinstance(doc, dict):
            raise GC.CodeError("没有编成")
        if doc.get("mode") == "#":
            doc.pop("pct", None)
        check(doc)
        return {"text": GC.encode(KIND, doc, note=req.get("note") or None)}
    if op == "decode":
        text = req.get("text")
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            raise GC.CodeError("要粘贴一个码")
        if GC.is_code(text) and GC.split(text)[0] != KIND:
            raise GC.CodeError("这是别的统合码，不是竞技场编成的")
        got = GC.read(text, kinds=(KIND,))
        return {"doc": got["doc"], "note": got["note"]}
    raise ValueError(f"未知操作 {op}")


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("rid")
            rep = dict(handle(req), rid=rid, ok=True)
        except GC.CodeError as e:
            rep = {"rid": rid, "ok": False, "error": str(e)[:200], "user": True}
        except Exception as e:                      # noqa: BLE001  一条坏请求不能让进程退出
            rep = {"rid": rid, "ok": False, "error": f"{type(e).__name__}: {e}"[:200]}
        sys.stdout.write(json.dumps(rep, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
