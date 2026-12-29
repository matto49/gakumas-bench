# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Field coding by model name.  ``Ctx`` runs one way for all three uses -- encode, decode, and train (counting what
each named model sees) -- so the dictionary is trained on exactly the symbols the codes later spend bits on."""
from __future__ import annotations

import json
from collections import Counter, defaultdict

from .ac import CodeError
from .model import Table
from . import shapes
from .slots import SHARED, TABLES


LONGEST = 1 << 14
STRUCTURAL = {"sig", "produce_id", "round"}


class Trainer:
    """Counts what each named model sees, and from how many sources (runs): a count or a value that fewer sources
    than the build's threshold gave is left out of the dictionary, so it holds statistics only."""

    def __init__(self, registry, der):
        self.registry = registry
        self.der = der
        self.index = {k: {x: i for i, x in enumerate(v)} for k, v in registry.items()}
        self.tables = defaultdict(Counter)
        self.sources = defaultdict(set)
        self.numbers = defaultdict(list)
        self.weights = {}
        self.src = None

    def reg(self, tname, v):
        idx = self.index.setdefault(tname, {})
        if v not in idx:
            if tname not in STRUCTURAL:
                return None
            idx[v] = len(self.registry.setdefault(tname, []))
            self.registry[tname].append(v)
        return idx[v]

    def count(self, name, sym):
        if sym is None:
            return
        self.tables[name][sym] += 1
        self.sources[(name, sym)].add(self.src)

    def value(self, name, v):
        self.numbers[name].append((int(v), self.src))


class Ctx:
    def __init__(self, D=None, coder=None, trainer=None, slots=None):
        self.D, self.c, self.t = D, coder, trainer
        self.rule = D.derive.get("slots") if D is not None else None
        self.slots, self.me = slots, None

    @property
    def train(self):
        return self.t is not None

    @property
    def der(self):
        return (self.t if self.t is not None else self.D).der

    @property
    def enc(self):
        return self.t is not None or self.c.encoding

    # -- primitives -------------------------------------------------------------------------------------------------
    def ident(self, tname, names, v=None, extra=()):
        """A name from registry ``tname`` (anything not in it as literal text)."""
        if self.t:
            i = self.t.reg(tname, v)
            for n in names:
                self.t.count(n, i)
            return v
        if tname == "idol":
            self.me = None
        reg = self.D.registry.get(tname, [])
        n = len(reg)
        tabs = list(extra) + self.D.tables(*names)
        if self.c.encoding:
            i = self.D.index.get(tname, {}).get(v, n)
            self.c.chain(tabs, n + 1, i)
            return self.outside(tname, v) if i == n else v
        i = self.c.chain(tabs, n + 1)
        return reg[i] if i < n else self.outside(tname)

    def ident_mix(self, tname, names, weights, v=None, extra=()):
        """A name from registry ``tname`` by the weighted sum of its tables (``extra``: (weight, Table) pairs)."""
        if self.t:
            i = self.t.reg(tname, v)
            for n in names:
                self.t.count(n, i)
            return v
        reg = self.D.registry.get(tname, [])
        n = len(reg)
        parts = list(extra) + list(zip(weights, self.D.tables(*names)))
        if self.me is not None and tname in SHARED:
            parts.append((self.rule["share"], Table({n: 1})))
        if self.c.encoding:
            i = self.D.index.get(tname, {}).get(v, n)
            self.c.mix(parts, n + 1, i)
            return self.outside(tname, v) if i == n else v
        i = self.c.mix(parts, n + 1)
        return reg[i] if i < n else self.outside(tname)

    def outside(self, tname, v=None):
        """An id the registry lacks: its permanent number (slots.py) where the dictionary has the rule, else its shape
        (shapes.py, from v4 on) or its text."""
        rule, c = self.rule, self.c
        if rule is None or tname not in TABLES:
            return self.literal(tname, v)
        hit = self.slots.find(tname, v) if self.enc else None
        if hit and (hit[0] >= rule["n"] or hit[1] >= rule["own"]):
            hit = None
        if not c.bit(rule["known"], (hit is not None) if self.enc else None):
            return self.literal(tname, v)
        if tname == "idol":
            self.me = c.uniform(rule["n"], hit[0] if self.enc else None)
            return self.slots.id_of("idol", self.me, 0)
        mine = self.me is not None and c.bit(rule["mine"], (hit[0] == self.me) if self.enc else None)
        slot = self.me if mine else c.uniform(rule["n"], hit[0] if self.enc else None)
        return self.slots.id_of(tname, slot, c.uniform(rule["own"], hit[1] if self.enc else None))

    def literal(self, tname, v=None):
        rows = (self.D.derive.get("shapes") or {}).get(tname)
        return shapes.write(self.c, rows, v) if rows else self.c.text(v)

    def plan(self, idol):
        """The plan of registry idol ``idol``, or of the announced one the loadout has."""
        return self.slots.rows[self.me]["plan"] if self.me is not None else self.der.idol_plan.get(idol, 0)

    def audition_idol(self, idol):
        """The registry idol whose auditions are this one's: itself, or an announced one's ``like``."""
        return self.index_of("idol", self.slots.rows[self.me]["like"]) if self.me is not None else idol

    def weights(self, name, default):
        """A mixing weight list: the dictionary's (built from the defaults in force when it was trained, so a later
        change of a default leaves the codes of that version as they were)."""
        if self.t:
            self.t.weights.setdefault(name, list(default))
            return self.t.weights[name]
        return (self.D.derive.get("weights") or {}).get(name, default)

    def index_of(self, tname, v):
        if self.t:
            return self.t.index.get(tname, {}).get(v, -1)
        return self.D.index.get(tname, {}).get(v, -1)

    def small(self, names, universe, v=None):
        if self.t:
            for n in names:
                self.t.count(n, int(v))
            return v
        if self.c.encoding and not 0 <= int(v) < universe:
            raise CodeError("value out of range")
        return self.c.chain(self.D.tables(*names), universe, None if v is None else int(v))

    def small_mix(self, names, weights, universe, v=None):
        """A small number by the weighted tables ``names`` (a None name and its weight are left out)."""
        if self.t:
            for n in names:
                if n is not None:
                    self.t.count(n, int(v))
            return v
        parts = [(w, self.D.table(n)) for w, n in zip(weights, names) if n is not None]
        return self.c.mix(parts, universe, None if v is None else int(v))

    def flag(self, name, v=None):
        return bool(self.small([name], 2, None if v is None else int(bool(v))))

    def num(self, names, v=None):
        if self.t:
            for n in names:
                self.t.value(n, v)
            return v
        return self.c.number(self.D.number(*names), v)

    def uniform(self, n, v=None):
        return v if self.t else self.c.uniform(n, v)

    def raw(self, v=None):
        return v if self.t else self.c.raw_int(v)

    def text(self, v=None):
        return v if self.t else self.c.text(v)

    def json(self, v=None):
        if self.enc:
            self.text(json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
            return v
        return json.loads(self.text())

    def adaptive(self, seen):
        return Table(seen) if not self.t and seen else None

    # -- shared structures ------------------------------------------------------------------------------------------
    def length(self, names, v=None):
        n = self.num(names, v)
        if not self.enc and not 0 <= n <= LONGEST:
            raise CodeError("the code is damaged")
        return n

    def ids(self, tname, cnames, v=None, ctx=(), weights=()):
        """A list of registry names: its length, then each by the weighted tables of the name before it and ``ctx``."""
        n = self.length(cnames, None if v is None else len(v))
        out, prev = [], -1
        head = ctx[-1] if ctx else tname
        for k in range(n):
            x = self.ident_mix(tname, [f"{head}|prev={prev}"] + list(ctx), weights, v[k] if self.enc else None)
            out.append(x)
            prev = self.index_of(tname, x)
        return out


# -- actions --------------------------------------------------------------------------------------------------------
END, SELECT = 128, 129


def _tok(a):
    kind = a[0]
    if kind == "play" and len(a) == 2 and _small_int(a[1], 64):
        return a[1]
    if kind == "drink" and len(a) == 2 and _small_int(a[1], 64):
        return 64 + a[1]
    if kind == "end" and len(a) == 1:
        return END
    if kind == "select" and len(a) == 2 and isinstance(a[1], list) and len(a[1]) < 64 \
            and all(_small_int(p, 64) for p in a[1]):
        return SELECT
    return None


def _small_int(x, n):
    return isinstance(x, int) and not isinstance(x, bool) and 0 <= x < n


def actions_ok(acts):
    return isinstance(acts, list) and all(isinstance(a, list) and a and _tok(a) is not None for a in acts)


def actions(x, ctxname, v=None):
    """[["play", i] | ["drink", i] | ["end"] | ["select", [i, ...]]], each token after the one before it."""
    n = x.length([f"nact|{ctxname}", "nact"], None if v is None else len(v))
    out, prev, prev2 = [], -1, -1
    w = x.weights("act", [8, 4, 1])
    for k in range(n):
        a = v[k] if x.enc else None
        t = x.small_mix([f"act2|{prev2},{prev}", f"act|{prev}", "act"], w, 130, _tok(a) if x.enc else None)
        if t < 64:
            a = ["play", t]
        elif t < 128:
            a = ["drink", t - 64]
        elif t == END:
            a = ["end"]
        else:
            picks = a[1] if x.enc else None
            m = x.small(["seln"], 64, None if picks is None else len(picks))
            picks = [x.small(["selp"], 64, picks[i] if x.enc else None) for i in range(m)]
            a = ["select", picks]
        out.append(a)
        prev2, prev = prev, t
    return out
