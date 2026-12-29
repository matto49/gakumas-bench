# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The dictionary: one file per version (``v<N>.json.xz``), every version kept, so a code decodes with the version it
names.  ``registry`` (game ids and other names by number) only grows: version N's lists start with version N-1's.
``derive`` holds the frozen tables the codes leave out what they can recompute from; ``tables`` and ``numbers`` are
the frequency models of that version."""
from __future__ import annotations

import json
import lzma
import os
from pathlib import Path

from .ac import CodeError
from .derive import Derived
from .model import EMPTY, Table, number_model

HERE = Path(__file__).resolve().parent
FORMAT = 1
DEFAULT_DIR = HERE.parent / "dict"


def dict_dir():
    return Path(os.environ.get("GKMSCODE_DICT") or DEFAULT_DIR)


def versions(root=None):
    out = []
    for p in Path(root or dict_dir()).glob("v*.json.xz"):
        try:
            out.append(int(p.name[1:].split(".")[0]))
        except ValueError:
            pass
    return sorted(out)


class Dictionary:
    def __init__(self, doc):
        if int(doc.get("format") or 0) != FORMAT:
            raise CodeError(f"字典格式 {doc.get('format')} 这边读不了（只认第 {FORMAT} 种）")
        self.version = int(doc["version"])
        self.registry = {k: list(v) for k, v in doc["registry"].items()}
        self.index = {k: {x: i for i, x in enumerate(v)} for k, v in self.registry.items()}
        self.derive = doc.get("derive") or {}
        self._tables = doc.get("tables") or {}
        self._numbers = doc.get("numbers") or {}
        self._tcache, self._ncache = {}, {}
        self.der = Derived(self.derive)

    def table(self, name):
        t = self._tcache.get(name)
        if t is None:
            raw = self._tables.get(name)
            t = Table({int(k): c for k, c in raw.items()}) if raw else EMPTY
            self._tcache[name] = t
        return t

    def tables(self, *names):
        return [self.table(n) for n in names if n is not None]

    def number(self, *names):
        for n in names:
            if n in self._ncache:
                if self._ncache[n] is not None:
                    return self._ncache[n]
                continue
            m = number_model(self._numbers.get(n)) if n in self._numbers else None
            self._ncache[n] = m
            if m is not None:
                return m
        return None

    def doc(self):
        return {"format": FORMAT, "version": self.version, "registry": self.registry, "derive": self.derive, "tables": self._tables,
                "numbers": self._numbers}


_LOADED = {}


def load(version=None, root=None):
    root = Path(root or dict_dir())
    have = versions(root)
    if not have:
        raise CodeError(f"没有 GKMSCode 字典（{root}）")
    v = have[-1] if version is None else int(version)
    key = (str(root), v)
    if key not in _LOADED:
        path = root / f"v{v}.json.xz"
        if not path.is_file():
            raise CodeError(f"这个码用的是第 {v} 版字典，这边只到第 {have[-1]} 版：先更新")
        _LOADED[key] = Dictionary(json.loads(lzma.decompress(path.read_bytes()).decode("utf-8")))
    return _LOADED[key]


def save(doc, root=None):
    root = Path(root or dict_dir())
    root.mkdir(parents=True, exist_ok=True)
    path = root / f"v{int(doc['version'])}.json.xz"
    data = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    path.write_bytes(lzma.compress(data, preset=9 | lzma.PRESET_EXTREME))
    return path
