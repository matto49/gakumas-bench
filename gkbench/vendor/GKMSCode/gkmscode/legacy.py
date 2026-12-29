# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The codes GKMSCode replaces, read and (where nothing has to be recomputed) written: ``GKSP1:``, ``GKAS1:``, the
contest simulator's document or ``#l=`` link, ``GS1`` / ``GP1`` (with the server's key), ``GR1``, ``GU0`` / ``GU1``.
``SP-`` / ``AS-`` / ``CS-`` short codes are a library's keys: the website looks the document up and passes it here."""
from __future__ import annotations

import base64
import json
import zlib

from .ac import CodeError


def _b64(body):
    return base64.urlsafe_b64decode(body + "=" * (-len(body) % 4))


def read(text, *, keys_file=None):
    """(kind, document) of an old code, as ``encode`` takes it."""
    if isinstance(text, dict):
        if text.get("v") == 1 and "main" in text:
            return "cs", text
        raise CodeError("看不懂这份内容")
    text = "".join(str(text or "").split())
    if "#c=" in text:
        text = text.split("#c=", 1)[1]
    if "#l=" in text:
        return "cs", json.loads(_b64(text.split("#l=", 1)[1]).decode("utf-8"))
    if text.startswith("GKSP1:"):
        doc = json.loads(zlib.decompress(_b64(text[6:])).decode("utf-8"))
        return "sp", {"stages": doc.get("stages") or {}}
    if text.startswith("GKAS1:"):
        try:
            from GakumasCLI.saves import saves as S
        except ImportError:
            raise CodeError("这里没有审查存档模块，读不了 GKAS1: 码") from None
        save = S.from_code(text)
        return "as", {"loadout": save["loadout"], "prefix": save["prefix"], "objective": save["objective"]}
    if text[:3] in ("GS1", "GP1"):
        try:
            from GakumasCLI import seedcode as SC
        except ImportError:
            raise CodeError("这里没有旧种子码模块，读不了 GS1 / GP1 码") from None
        reg, keys = SC.Registry.load(), SC.load_keys(keys_file)
        if text.startswith("GS1"):
            gs = SC.decode_gs(reg, text, keys)
            return "gs", {"d": gs["d"], "s": gs["s"], "x": gs["x"], "e": {"rules": gs["e"]["rules"]}}
        gp = SC.decode_gp(reg, text, keys)
        return "gp", {"r": gp["r"], "chk": int(gp["s"]) & 0xFFFF}
    if text[:2] in ("GR", "GU") and text[2:3] in ("0", "1"):
        body = _b64(text[3:])
        obj = json.loads((zlib.decompress(body, -15) if text[2] == "1" else body).decode("utf-8"))
        if text[:2] == "GR":
            return "gr", {"d": obj["d"], "x": obj.get("x") or []}
        return "gu", {"d": obj["d"]}
    raise CodeError("这不是认识的旧码")


def write(kind, doc):
    """The old code of a decoded document, for the sites that still read only those (gkmstest's GR / GU, a station's
    控分 dialog's GKSP1:); None where the old code needs what the engine recomputes."""
    if kind in ("gr", "gu"):
        obj = {"n": "", "d": doc["d"]}
        if kind == "gr":
            obj["x"] = doc["x"]
        raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        return kind.upper() + "1" + base64.urlsafe_b64encode(c.compress(raw) + c.flush()).decode("ascii").rstrip("=")
    if kind == "sp":
        body = {"format": "gkms.split_preset.v1", "name": "未命名方案", "stages": doc["stages"]}
        raw = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        return "GKSP1:" + base64.urlsafe_b64encode(zlib.compress(raw, 9)).decode("ascii").rstrip("=")
    if kind == "cs":
        raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        return "#l=" + base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    return None
