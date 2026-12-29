# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""GKMSCode: one code for GKMS's shared documents."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
from pathlib import Path

from . import dictionary, slots
from .ac import CodeError
from .fields import Ctx
from .kinds import BODIES, razor
from .model import Coder

KINDS = ("sp", "as", "cs", "gs", "gp", "gr", "gu")
LETTER = "ABCDEFG"
SEALED = {"gs", "gp"}
PREFIX = "Gkmscode"
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
DIGIT = {c: i for i, c in enumerate(ALPHABET)}
CHECK = 6
NOTE_CHARS = 200
DEFAULT_KEY_FILE = "/etc/gkms/seedcode.key"

IMPLIED = {"schema", "step_type", "step_id", "step_number", "step_select_number", "audition_number"}

__all__ = ["encode", "shortest", "decode", "convert", "read", "is_code", "needs_key", "razor", "new_key_file", "load_keys",
           "CodeError", "KINDS"]


def canonical(doc):
    return json.dumps(doc, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _digits(b, k):
    return "".join(ALPHABET[(b >> (k - 6 * (i + 1))) & 63] for i in range(k // 6))


def _number(text):
    b = 0
    for ch in text:
        if ch not in DIGIT:
            raise CodeError("码里有不该有的字符：复制时可能多了或少了")
        b = b * 64 + DIGIT[ch]
    return b, 6 * len(text)


# -- keys -----------------------------------------------------------------------------------------------------------

def load_keys(path=None):
    """The keys of a key file (one ``<id> <64 hex>`` per line; the first one makes codes, every one reads them)."""
    path = Path(path or os.environ.get("GKMS_SEEDCODE_KEY_FILE") or DEFAULT_KEY_FILE)
    try:
        text = path.read_text(encoding="ascii")
    except OSError:
        raise CodeError("这边没有码的密钥") from None
    keys = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 2:
            key = bytes.fromhex(parts[1])
            if len(key) < 32:
                raise CodeError("码的密钥文件格式不对")
            keys.append(key)
    if not keys:
        raise CodeError("码的密钥文件是空的")
    return keys


def new_key_file(path):
    """A fresh key file (mode 600); its content is never printed."""
    fd = os.open(Path(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(f"1 {os.urandom(32).hex()}\n")


def _subkeys(key):
    return (hmac.new(key, b"gkmscode/enc", hashlib.sha256).digest(),
            hmac.new(key, b"gkmscode/mac", hashlib.sha256).digest())


def _keystream(k_enc, tag, nbits):
    out, block = b"", 0
    while len(out) * 8 < nbits:
        out += hmac.new(k_enc, tag.to_bytes(5, "big") + block.to_bytes(4, "big"), hashlib.sha256).digest()
        block += 1
    return int.from_bytes(out, "big") >> (len(out) * 8 - nbits) if nbits else 0


def _tag(k_mac, head, note, b, k):
    msg = head.encode() + b"\0" + note.encode("utf-8") + b"\0" + k.to_bytes(4, "big") + b.to_bytes((k + 7) // 8, "big")
    return int.from_bytes(hmac.new(k_mac, msg, hashlib.sha256).digest()[:5], "big") >> (40 - 6 * CHECK)


def _check(head, body, note):
    msg = (head + body + "\0" + note).encode("utf-8")
    return int.from_bytes(hashlib.sha256(msg).digest()[:5], "big") >> (40 - 6 * CHECK)


# -- the text -------------------------------------------------------------------------------------------------------

def _version(c, v=None):
    if c.encoding:
        c.uniform(64, min(v, 63))
        if v >= 63:
            c.raw_int(v - 63)
        return v
    v = c.uniform(64)
    return v if v < 63 else 63 + c.raw_int()


def _note_ok(note):
    if note is None:
        return ""
    note = str(note)
    if not note or len(note) > NOTE_CHARS or any(ch in note for ch in "\r\n\t") or note.strip() != note:
        raise CodeError(f"备注要是 1–{NOTE_CHARS} 个字、不带换行、前后不留空格")
    return note


def _write(kind, doc, D, keys, note, slots):
    c = Coder()
    _version(c, D.version)
    BODIES[kind](Ctx(D, c, slots=slots), doc)
    b, k = c.finish(6)
    head = PREFIX + LETTER[KINDS.index(kind)]
    if keys:
        k_enc, k_mac = _subkeys(keys[0])
        tag = _tag(k_mac, head, note, b, k)
        body, check = _digits(b ^ _keystream(k_enc, tag, k), k), tag
    else:
        body = _digits(b, k)
        check = _check(head, body, note)
    return head + body + (f".{note}." if note else "") + _digits(check, 6 * CHECK)


def encode(kind, doc, *, note=None, version=None, keys=None, root=None, plain=False):
    """The code of ``doc`` (a document of ``kind``), with ``note`` in plain text when given."""
    if kind not in KINDS:
        raise CodeError(f"不认识的码种类：{kind}")
    note = _note_ok(note)
    keys = (keys or load_keys()) if kind in SEALED and not plain else None
    table = slots.load(root)
    want = table.current(razor(kind, doc))
    if version is None:
        text = None
        for v in dictionary.versions(root):
            got = _write(kind, want, dictionary.load(v, root), keys, note, table)
            if text is None or len(got) < len(text):
                text = got
        if text is None:
            dictionary.load(None, root)
    else:
        text = _write(kind, want, dictionary.load(version, root), keys, note, table)
    got = decode(text, keys=keys, root=root)
    if canonical(got["doc"]) != canonical(want) or got["note"] != (note or None):
        raise CodeError("编码自检没通过：这份内容还原不回来")
    return text


def shortest(kind, loadout, **rest):
    """The shortest code of an H.I.F LOADOUT: ``as`` (a 审查存档), ``gr`` (with ``x``, the actions) or ``gs`` (with ``s``, ``x``
    and ``e``); ``plain`` and ``keys`` as ``encode`` takes them.
    """
    how = {k: rest.pop(k) for k in ("plain", "keys", "root") if k in rest}
    wrap = (lambda d: {"loadout": d, **rest}) if kind == "as" else (lambda d: {"d": d, **rest})
    said = {k for k, v in loadout.items() if k not in IMPLIED and v not in (None, "", [], {})
            and not (k == "include_produce_default" and not v)}
    root = how.get("root")
    known = {tuple(s.split(",")) for v in dictionary.versions(root) for s in dictionary.load(v, root).registry.get("sig", ())}
    best = None
    for names in known:
        if not said <= set(names):
            continue
        lists = lambda k: k.endswith("_ids") or k in ("deck_cards", "support_cards")                    # noqa: E731
        text = encode(kind, wrap({k: loadout.get(k, [] if lists(k) else None) for k in names}), **how)
        if best is None or (len(text), text) < (len(best), best):
            best = text
    return best or encode(kind, wrap({k: v for k, v in loadout.items() if k in said or k in IMPLIED}), **how)


def split(text):
    """(kind, body, note or "", check) of a code's text, or CodeError."""
    text = str(text or "").strip()
    if "#c=" in text:
        text = text.split("#c=", 1)[1]
    if "." not in text:
        text = "".join(text.split())
    if not text.startswith(PREFIX) or len(text) < len(PREFIX) + 1 + CHECK or text[len(PREFIX)] not in LETTER:
        raise CodeError("这不是 GKMSCode")
    kind = KINDS[LETTER.index(text[len(PREFIX)])]
    rest = text[len(PREFIX) + 1:]
    if "." in rest:
        first, last = rest.index("."), rest.rindex(".")
        if first == last:
            raise CodeError("码的备注少了一个点：复制时可能截断了")
        body, note, check = rest[:first], rest[first + 1:last], rest[last + 1:]
        if not note:
            raise CodeError("码的备注是空的")
    else:
        body, note, check = rest[:-CHECK], "", rest[-CHECK:]
    if len(check) != CHECK:
        raise CodeError("码的校验长度不对：复制时可能多了或少了")
    return kind, "".join(body.split()), note, check


def needs_key(text):
    """Whether ``text`` is a GKMSCode that only a key opens: a 种子码 or 路线码 that is not a plain one."""
    kind, body, note, check = split(text)
    return kind in SEALED and _check(PREFIX + LETTER[KINDS.index(kind)], body, note) != _number(check)[0]


def decode(text, *, keys=None, root=None):
    kind, body, note, check_text = split(text)
    head = PREFIX + LETTER[KINDS.index(kind)]
    b, k = _number(body)
    check, _k = _number(check_text)
    if kind in SEALED and _check(head, body, note) != check:
        for key in keys or load_keys():
            k_enc, k_mac = _subkeys(key)
            plain = b ^ _keystream(k_enc, check, k)
            if hmac.compare_digest(_tag(k_mac, head, note, plain, k).to_bytes(5, "big"), check.to_bytes(5, "big")):
                b = plain
                break
        else:
            raise CodeError("码对不上：复制时被截断或改动了，或者不是用这边的密钥生成的")
    elif kind not in SEALED and _check(head, body, note) != check:
        raise CodeError("码对不上：复制时被截断或改动了")
    c = Coder((b, k))
    table = slots.load(root)
    try:
        version = _version(c)
        D = dictionary.load(version, root)
        doc = table.current(BODIES[kind](Ctx(D, c, slots=table), None))
    except CodeError:
        raise
    except Exception as exc:                                   # noqa: BLE001
        raise CodeError(f"码坏了：{type(exc).__name__}") from exc
    return {"kind": kind, "doc": doc, "version": version, "note": note or None}


def convert(old, *, keys=None, keys_file=None, root=None):
    """GKMSCode for an old code (legacy.read)."""
    from . import legacy
    kind, doc = legacy.read(old, keys_file=keys_file)
    if kind in SEALED and keys is None:
        keys = load_keys(keys_file)
    return encode(kind, doc, keys=keys, root=root)


def is_code(text):
    """Whether ``text`` looks like a GKMSCode (a copied link's ``#c=`` part counts)."""
    text = str(text or "").strip()
    if "#c=" in text:
        text = text.split("#c=", 1)[1]
    return text.startswith(PREFIX) and len(text) > len(PREFIX) and text[len(PREFIX)] in LETTER


def read(text, *, kinds=None, keys=None, keys_file=None, root=None):
    """{"kind", "doc", "version", "note", "old"} of a GKMSCode or of an old code (``legacy.read``; its document as a
    GKMSCode of it would keep, ``version`` and ``note`` None).
    """
    if is_code(text):
        kind = split(text)[0]
        if kinds and kind not in kinds:
            raise CodeError("这个码不是这里用的那一种")
        if keys is None and needs_key(text):
            keys = load_keys(keys_file)
        return dict(decode(text, keys=keys, root=root), old=False)
    from . import legacy
    kind, doc = legacy.read(text, keys_file=keys_file)
    if kinds and kind not in kinds:
        raise CodeError("这个码不是这里用的那一种")
    return {"kind": kind, "doc": slots.load(root).current(razor(kind, doc)), "version": None, "note": None, "old": True}
