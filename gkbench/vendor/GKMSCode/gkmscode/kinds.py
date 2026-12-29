# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The seven kinds: what each keeps after the razor (``razor``) and how it is written (``body``).  A value outside a
field's usual shape is written as JSON, so every document the razor returns comes back equal."""
from __future__ import annotations

import copy
import re
from collections import Counter

from .ac import CodeError
from .fields import actions, actions_ok

HIF_SCHEMA = "gkms.hif_loadout.v1"
STEP_KEYS = ("step_type", "step_id", "step_number", "step_select_number", "audition_number")
TRIPLE = ("1", "2", "3")
LIST_IDS = (("produce_item_ids", "item", True), ("drink_ids", "drink", True),
            ("lesson_start_enchant_ids", "enchant", True), ("main_item_enchant_ids", "enchant", True),
            ("research_card_ids", "card", False), ("memory_ability_ids", "memory", True))
KNOWN = ("schema", "produce_id", "round") + STEP_KEYS + (
    "idol_card_id", "parameters", "score_bonus_permils", "starting_stamina", "max_stamina", "include_produce_default",
    "deck_cards") + tuple(k for k, _t, _a in LIST_IDS) + ("support_cards", "seed")


def _int(x, lo=None, hi=None):
    return isinstance(x, int) and not isinstance(x, bool) and (lo is None or x >= lo) and (hi is None or x < hi)


def _strs(v):
    return isinstance(v, list) and all(isinstance(s, str) for s in v)


def _triple(v):
    return isinstance(v, dict) and set(v) == set(TRIPLE) and all(_int(v[k], 0) for k in TRIPLE)


def _card_ok(c):
    if not isinstance(c, dict) or not isinstance(c.get("produce_card_id"), str):
        return False
    if not set(c) <= {"produce_card_id", "current_upgrade_count", "customizes"}:
        return False
    if "current_upgrade_count" in c and not _int(c["current_upgrade_count"], 0, 16):
        return False
    cz = c.get("customizes", [])
    return isinstance(cz, list) and len(cz) < 64 and all(
        isinstance(z, dict) and set(z) == {"id", "customize_count"} and isinstance(z["id"], str)
        and _int(z["customize_count"], 0, 64) for z in cz)


def _support_ok(s):
    return (isinstance(s, dict) and set(s) in ({"support_card_id", "permil"}, {"support_card_id", "permil", "level"})
            and isinstance(s["support_card_id"], str) and _int(s["permil"], 0) and _int(s.get("level", 1), 0, 256))


SHAPES = {
    "schema": lambda v: v == HIF_SCHEMA,
    "produce_id": lambda v: isinstance(v, str), "round": lambda v: isinstance(v, str),
    "idol_card_id": lambda v: isinstance(v, str),
    "parameters": _triple, "score_bonus_permils": _triple,
    "starting_stamina": lambda v: _int(v, 0), "max_stamina": lambda v: _int(v, 0),
    "include_produce_default": lambda v: isinstance(v, bool),
    "deck_cards": lambda v: isinstance(v, list) and all(_card_ok(c) for c in v),
    "support_cards": lambda v: isinstance(v, list) and all(_support_ok(s) for s in v),
    "seed": lambda v: _int(v, 0, 1 << 32),
}
for _k, _t, _a in LIST_IDS:
    SHAPES[_k] = _strs


# -- loadout --------------------------------------------------------------------------------------------------------

def loadout(x, ctx, lo=None):
    enc = x.enc
    keys = sorted(lo) if enc else None
    sig = x.ident("sig", [f"sig|{ctx}", "sig"], ",".join(keys) if enc else None)
    keys = [k for k in sig.split(",") if k] if sig else []
    order = [k for k in KNOWN if k in keys] + sorted(k for k in keys if k not in KNOWN)
    out = {}
    prod = rnd = "?"
    idol = -1
    plan = 0
    for key in order:
        v = lo[key] if enc else None
        if key not in KNOWN:
            out[key] = x.json(v)
            continue
        if key in STEP_KEYS:
            row = x.der.auditions.get((prod, rnd))
            want = row[2 + STEP_KEYS.index(key)] if row is not None else None
            ok = x.flag(f"step|{key}", (v == want and want is not None) if enc else None)
            out[key] = want if ok else x.json(v)
            continue
        std = x.flag(f"std|{key}", SHAPES[key](v) if enc else None)
        if not std:
            out[key] = x.json(v)
            continue
        if key == "schema":
            out[key] = HIF_SCHEMA
        elif key in ("produce_id", "round"):
            out[key] = x.ident(key, [key], v)
            if key == "produce_id":
                prod = out[key]
            else:
                rnd = out[key]
        elif key == "idol_card_id":
            out[key] = x.ident("idol", [f"idol|{prod}", "idol"], v)
            idol = x.index_of("idol", out[key])
            plan = x.plan(idol)
        elif key == "parameters":
            out[key] = {k: x.num([f"par|{prod}|{rnd}|{k}", f"par|{k}"], v[k] if enc else None) for k in TRIPLE}
        elif key == "score_bonus_permils":
            got = bonus(x, idol, prod, rnd, out.get("parameters"), v)
            if got is not None:
                out[key] = got
                continue
            got = {}
            for k in TRIPLE:
                tens = x.flag("bon10", (v[k] % 10 == 0) if enc else None)
                q = x.num([f"bon|{prod}|{rnd}|{k}", f"bon|{k}"], (v[k] // 10 if tens else v[k]) if enc else None)
                got[k] = q * 10 if tens else q
            out[key] = got
        elif key == "starting_stamina":
            out[key] = x.num([f"sta|{prod}|{rnd}", "sta"], v)
        elif key == "max_stamina":
            start = out.get("starting_stamina")
            same = x.flag("maxeq", (v == start) if enc else None)
            out[key] = start if same else x.num(["maxsta"], v)
        elif key == "include_produce_default":
            out[key] = x.flag("incl", v)
        elif key == "deck_cards":
            out[key] = deck(x, ctx, prod, rnd, idol, plan, v)
        elif key == "support_cards":
            out[key] = supports(x, ctx, v)
        elif key == "seed":
            out[key] = x.uniform(1 << 32, v)
        else:
            tname = next(t for k, t, _a in LIST_IDS if k == key)
            out[key] = x.ids(tname, [f"n{key}|{prod}|{rnd}", f"n{key}"], v,
                             ctx=[f"{key}|idol={idol}", f"{key}|plan={plan}", key], weights=x.weights(key, [4, 16, 4, 1]))
    return out


def bonus(x, idol, prod, rnd, params, v=None):
    """The three permils as the star count and effect bonus the game's formula gives them from (derive.py), or None
    (the caller writes them one by one)."""
    from .derive import find, permils, star_bonus
    got = x.der.bonus(x.audition_idol(idol), prod, rnd) if _triple(params) else None
    if got is None:
        return None
    config, line, stage = got
    effects = x.der.effects
    hit = find(config, line, params, v, effects) if x.enc else None
    if not x.flag("bon.derive", (hit is not None) if x.enc else None):
        return None
    e = x.small(["bon.effect"], len(effects), hit[0] if x.enc else None)
    star = x.num([f"stars|{stage}", "stars"], hit[1] if x.enc else None)
    return permils(config, params, effects[e], star_bonus(line, star))


def deck(x, ctx, prod, rnd, idol, plan, v=None):
    enc = x.enc
    n = x.length([f"ndeck|{prod}|{rnd}", "ndeck"], len(v) if enc else None)
    out, prev = [], -1
    w = x.weights("card", [8, 16, 8, 1])
    for k in range(n):
        c = v[k] if enc else None
        cid = x.ident_mix("card", [f"card|prev={prev}", f"card|idol={idol}", f"card|plan={plan}", "card"], w,
                          c["produce_card_id"] if enc else None)
        ci = x.index_of("card", cid)
        prev = ci
        card = {"produce_card_id": cid}
        if x.flag(f"c.up|{ctx}", ("current_upgrade_count" in c) if enc else None):
            card["current_upgrade_count"] = x.small_mix([f"up|c={ci}", "up"], x.weights("up", [4, 1]), 16,
                                                        c["current_upgrade_count"] if enc else None)
        if x.small_mix([f"c.cz|c={ci}", f"c.cz|{ctx}"], x.weights("cz", [4, 1]), 2,
                       int("customizes" in c) if enc else None):
            zs = c["customizes"] if enc else None
            m = x.small([f"czn|c={ci}", "czn"], 64, len(zs) if enc else None)
            card["customizes"] = [{"id": x.ident("custom", [f"cz|c={ci}", "cz"], zs[j]["id"] if enc else None),
                                   "customize_count": x.small(["czc"], 64, zs[j]["customize_count"] if enc else None)}
                                  for j in range(m)]
        out.append(card)
    return out


def supports(x, ctx, v=None):
    enc = x.enc
    n = x.length(["nsup"], len(v) if enc else None)
    out = []
    for k in range(n):
        s = v[k] if enc else None
        sid = x.ident("support", ["sup"], s["support_card_id"] if enc else None)
        si = x.index_of("support", sid)
        row = {"support_card_id": sid}
        if x.flag(f"s.lv|{ctx}", ("level" in s) if enc else None):
            row["level"] = x.small(["suplv"], 256, s["level"] if enc else None)
            table = x.der.support_permil.get(si)
            want = table[row["level"] - 1] if table and 1 <= row["level"] <= len(table) else None
            if x.flag("s.derive", (s["permil"] == want and want is not None) if enc else None):
                row["permil"] = want
                out.append(row)
                continue
        row["permil"] = x.num([f"perm|s={si}", "perm"], s["permil"] if enc else None)
        out.append(row)
    return out


# -- settings (种子码) --------------------------------------------------------------------------------------------------
GOAL_MODES = ("default", "stamina", "score", "first", "custom")
DRINK_POLICY = ("free", "keep", "must", "must_in")
SPLIT_KEYS = ("vocal", "dance", "visual")


def _split_ok(sp):
    return sp is None or (isinstance(sp, dict) and set(sp) == set(SPLIT_KEYS) and all(
        isinstance(sp[k], list) and len(sp[k]) == 2 and all(_int(p, 0, 101) for p in sp[k]) for k in SPLIT_KEYS))


def split(x, v=None):
    enc = x.enc
    if not x.flag("split.on", (v is not None) if enc else None):
        return None
    return {k: [x.small([f"pct|{k}|{j}", "pct"], 101, v[k][j] if enc else None) for j in (0, 1)] for k in SPLIT_KEYS}


def _settings_ok(s, n_drinks):
    if not isinstance(s, dict) or set(s) != {"split", "goal", "stamina_floor", "drinks"}:
        return False
    g = s["goal"]
    if not (isinstance(g, dict) and g.get("mode") in GOAL_MODES and _int(g.get("margin"), 0)
            and isinstance(g.get("npc"), list) and all(_int(p, 0) for p in g["npc"])
            and set(g) == ({"mode", "margin", "npc", "custom"} if g["mode"] == "custom" else {"mode", "margin", "npc"})
            and (g["mode"] != "custom" or _int(g["custom"], 0))):
        return False
    d = s["drinks"]
    return (_split_ok(s["split"]) and _int(s["stamina_floor"], 0) and isinstance(d, list) and len(d) == n_drinks
            and all(isinstance(r, dict) and r.get("policy") in DRINK_POLICY
                    and set(r) == ({"policy", "turns"} if r["policy"] == "must_in" else {"policy"})
                    and (r["policy"] != "must_in" or (isinstance(r["turns"], list) and r["turns"] == sorted(set(r["turns"]))
                                                      and all(_int(t, 1, 33) for t in r["turns"])))
                    for r in d))


def settings(x, n_drinks, v=None):
    enc = x.enc
    if not x.flag("std|settings", _settings_ok(v, n_drinks) if enc else None):
        return x.json(v)
    out = {"split": split(x, v["split"] if enc else None)}
    g = v["goal"] if enc else None
    mode = GOAL_MODES[x.small(["goal.mode"], len(GOAL_MODES), GOAL_MODES.index(g["mode"]) if enc else None)]
    goal = {"mode": mode, "margin": x.num(["goal.margin"], g["margin"] if enc else None)}
    if mode == "custom":
        goal["custom"] = x.num(["goal.custom"], g["custom"] if enc else None)
    m = x.length(["goal.nnpc"], len(g["npc"]) if enc else None)
    goal["npc"] = [x.num(["goal.npc"], g["npc"][j] if enc else None) for j in range(m)]
    out["goal"] = goal
    out["stamina_floor"] = x.num(["floor"], v["stamina_floor"] if enc else None)
    drinks = []
    for j in range(n_drinks):
        r = v["drinks"][j] if enc else None
        pol = DRINK_POLICY[x.small(["drink.pol"], len(DRINK_POLICY), DRINK_POLICY.index(r["policy"]) if enc else None)]
        row = {"policy": pol}
        if pol == "must_in":
            mask = x.uniform(1 << 32, sum(1 << (t - 1) for t in r["turns"]) if enc else None)
            row["turns"] = [t + 1 for t in range(32) if mask >> t & 1]
        drinks.append(row)
    out["drinks"] = drinks
    return out


# -- the kinds ------------------------------------------------------------------------------------------------------

def _actions_field(x, ctx, v=None):
    if x.flag(f"std|x|{ctx}", actions_ok(v) if x.enc else None):
        return actions(x, ctx, v)
    return x.json(v)


def body_gr(x, v=None):
    return {"d": loadout(x, "gr", v["d"] if x.enc else None), "x": _actions_field(x, "gr", v["x"] if x.enc else None)}


def body_gu(x, v=None):
    return {"d": loadout(x, "gu", v["d"] if x.enc else None)}


def body_gs(x, v=None):
    enc = x.enc
    d = loadout(x, "gs", v["d"] if enc else None)
    nd = len(d.get("drink_ids") or []) if isinstance(d.get("drink_ids"), list) else 0
    s = settings(x, nd, v["s"] if enc else None)
    acts = _actions_field(x, "gs", v["x"] if enc else None)
    rules = x.num(["rules"], v["e"]["rules"] if enc else None)
    return {"d": d, "s": s, "x": acts, "e": {"rules": rules}}


def body_gp(x, v=None):
    enc = x.enc
    acts = _actions_field(x, "gp", v["r"] if enc else None)
    chk = x.uniform(1 << 16, v["chk"] if enc else None)
    return {"r": acts, "chk": chk}


TOKEN = re.compile(r"^(p\d+|d\d+|e|s\d+(,\d+)*|s)$")


def _route_actions(text):
    out = []
    for tok in text.split():
        if tok == "e":
            out.append(["end"])
        elif tok[0] == "p":
            out.append(["play", int(tok[1:])])
        elif tok[0] == "d":
            out.append(["drink", int(tok[1:])])
        else:
            out.append(["select", [int(i) for i in tok[1:].split(",") if i != ""]])
    return out


def _route_text(acts):
    def tok(a):
        if a[0] == "play":
            return f"p{a[1]}"
        if a[0] == "drink":
            return f"d{a[1]}"
        if a[0] == "end":
            return "e"
        return "s" + ",".join(str(i) for i in a[1])
    return " ".join(tok(a) for a in acts)


def body_as(x, v=None):
    enc = x.enc
    lo = loadout(x, "as", v["loadout"] if enc else None)
    prefix = v["prefix"] if enc else None
    ok = enc and isinstance(prefix, str) and all(TOKEN.match(t) for t in prefix.split()) \
        and _route_text(_route_actions(prefix)) == prefix and actions_ok(_route_actions(prefix))
    if x.flag("std|prefix", ok if enc else None):
        prefix = _route_text(actions(x, "as", _route_actions(prefix) if enc else None))
    else:
        prefix = x.json(prefix)
    obj = v["objective"] if enc else None
    std = enc and isinstance(obj, dict) and set(obj) <= {"score_cap"} and all(_int(obj[k], 0) for k in obj)
    if x.flag("std|objective", std if enc else None):
        obj = {"score_cap": x.num(["cap"], obj["score_cap"] if enc else None)} \
            if x.flag("cap", ("score_cap" in obj) if enc else None) else {}
    else:
        obj = x.json(obj)
    return {"loadout": lo, "prefix": prefix, "objective": obj}


SP_STAGES = ("sel1", "sel2", "sel3", "honsen1", "honsen2")
SP_MODES = ("stamina", "score", "first", "custom")


def _goal_ok(g):
    return isinstance(g, dict) and g.get("mode") in SP_MODES and _int(g.get("margin"), 0, 1001) and set(g) == (
        {"mode", "margin", "custom"} if g["mode"] == "custom" else {"mode", "margin"}) and (
        g["mode"] != "custom" or _int(g["custom"], 1))


def _sp_cell_ok(cell):
    if cell == {"same_as": "honsen1"}:
        return True
    return (isinstance(cell, dict) and cell and set(cell) <= {"split", "goal"} and _split_ok(cell.get("split"))
            and ("split" not in cell or cell["split"] is not None)
            and ("goal" not in cell or _goal_ok(cell["goal"])))


def body_sp(x, v=None):
    enc = x.enc
    stages = v["stages"] if enc else None
    std = enc and isinstance(stages, dict) and set(stages) <= set(SP_STAGES) and all(
        _sp_cell_ok(c) and (c != {"same_as": "honsen1"} or k == "honsen2") for k, c in stages.items())
    if not x.flag("std|sp", std if enc else None):
        return {"stages": x.json(stages)}
    out = {}
    for st in SP_STAGES:
        cell = stages.get(st) if enc else None
        state = None if not enc else (0 if cell is None else 1 if cell == {"same_as": "honsen1"} else 2)
        state = x.small([f"sp|{st}", "sp"], 3, state)
        if state == 0:
            continue
        if state == 1:
            out[st] = {"same_as": "honsen1"}
            continue
        row = {}
        if x.flag(f"sp.split|{st}", ("split" in cell) if enc else None):
            row["split"] = {k: [x.small([f"pct|{k}|{j}", "pct"], 101, cell["split"][k][j] if enc else None)
                                for j in (0, 1)] for k in SPLIT_KEYS}
        if x.flag(f"sp.goal|{st}", ("goal" in cell) if enc else None):
            g = cell["goal"] if enc else None
            mode = SP_MODES[x.small([f"sp.mode|{st}", "sp.mode"], len(SP_MODES), SP_MODES.index(g["mode"]) if enc else None)]
            goal = {"mode": mode, "margin": x.small(["sp.margin"], 1001, g["margin"] if enc else None)}
            if mode == "custom":
                goal["custom"] = x.num([f"sp.custom|{st}", "sp.custom"], g["custom"] if enc else None)
            row["goal"] = goal
        out[st] = row
    return {"stages": out}


CS_KEYS = {"v", "season", "stage", "mode", "support", "params", "pct", "stamina", "idol", "items", "main", "sub"}


def _cs_card_ok(c):
    return c is None or (isinstance(c, list) and len(c) == 3 and isinstance(c[0], str) and _int(c[1], 0, 16)
                         and isinstance(c[2], dict) and len(c[2]) < 64
                         and all(isinstance(k, str) and _int(n, 0, 64) for k, n in c[2].items()))


def _hundredths(v):
    """A support bonus in hundredths of a percent (1.88 -> 188), or None."""
    if _int(v, 0):
        return v * 100
    if isinstance(v, float) and 0 <= v < 1e6 and round(v * 100) / 100 == v:
        return round(v * 100)
    return None


def _cs_ok(d, cents=False):
    if not isinstance(d, dict):
        return False
    keys = CS_KEYS - ({"pct"} if d.get("mode") == "#" else set())
    return (isinstance(d, dict) and set(d) == keys and d["v"] == 1 and (d["season"] is None or isinstance(d["season"], str))
            and _int(d["stage"], 0, 64) and d["mode"] in ("#", "%")
            and (_hundredths(d["support"]) is not None if cents else _int(d["support"], 0))
            and isinstance(d["params"], list) and len(d["params"]) == 3 and all(_int(p, 0) for p in d["params"])
            and ("pct" not in d or (isinstance(d["pct"], list) and len(d["pct"]) == 3 and all(_int(p, 0) for p in d["pct"])))
            and _int(d["stamina"], 0) and (d["idol"] is None or isinstance(d["idol"], str))
            and isinstance(d["items"], list) and len(d["items"]) < 16 and all(i is None or isinstance(i, str) for i in d["items"])
            and all(isinstance(d[k], list) and len(d[k]) < 16 and all(_cs_card_ok(c) for c in d[k]) for k in ("main", "sub")))


def _support(x, v=None):
    """v4: the support bonus in hundredths of a percent; the game's stay under 20 %."""
    n = _hundredths(v) if x.enc else None
    if x.c.bit(1 << 14, (n == 0) if x.enc else None):
        return 0
    if x.c.bit(65000, (n <= 2000) if x.enc else None):
        n = x.uniform(2000, n - 1 if x.enc else None) + 1
    else:
        n = x.raw(n)
    return n // 100 if n % 100 == 0 else n / 100


def body_cs(x, v=None):
    enc = x.enc
    cents = x.D is not None and bool(x.D.derive.get("cs_cents"))
    if not x.flag("std|cs", _cs_ok(v, cents) if enc else None):
        return x.json(v)
    out = {"v": 1}
    out["season"] = (x.ident("season", ["season"], v["season"] if enc else None)
                     if x.flag("cs.season", (v["season"] is not None) if enc else None) else None)
    out["stage"] = x.small(["cs.stage"], 64, v["stage"] if enc else None)
    out["mode"] = "%" if x.flag("cs.pctmode", (v["mode"] == "%") if enc else None) else "#"
    out["support"] = _support(x, v["support"] if enc else None) if cents else x.num(["cs.support"], v["support"] if enc else None)
    out["params"] = [x.num([f"cs.param|{k}", "cs.param"], v["params"][k] if enc else None) for k in range(3)]
    if out["mode"] == "%":
        out["pct"] = [x.num(["cs.pct"], v["pct"][k] if enc else None) for k in range(3)]
    out["stamina"] = x.num(["cs.stamina"], v["stamina"] if enc else None)
    out["idol"] = (x.ident("idol", ["cs.idol", "idol"], v["idol"] if enc else None)
                   if x.flag("cs.hasidol", (v["idol"] is not None) if enc else None) else None)
    idol = x.index_of("idol", out["idol"]) if out["idol"] else -1
    plan = x.plan(idol)
    n = x.small(["cs.nitems"], 16, len(v["items"]) if enc else None)
    out["items"] = [(x.ident("item", ["cs.item", "item"], v["items"][j] if enc else None)
                     if x.flag("cs.item.on", (v["items"][j] is not None) if enc else None) else None) for j in range(n)]
    for row in ("main", "sub"):
        cards = v[row] if enc else None
        m = x.small([f"cs.n{row}"], 16, len(cards) if enc else None)
        got, seen = [], Counter()
        for j in range(m):
            c = cards[j] if enc else None
            if not x.flag("cs.card.on", (c is not None) if enc else None):
                got.append(None)
                continue
            extra = [t for t in (x.adaptive(seen),) if t is not None]
            cid = x.ident("card", [f"card|plan={plan}", "card"], c[0] if enc else None, extra)
            ci = x.index_of("card", cid)
            if ci >= 0:
                seen[ci] += 1
            up = x.small([f"up|c={ci}", "up"], 16, c[1] if enc else None)
            k = x.small(["cs.ncz"], 64, len(c[2]) if enc else None)
            items = sorted(c[2].items()) if enc else None
            cz = {}
            for i in range(k):
                zid = x.ident("custom", [f"cz|c={ci}", "cz"], items[i][0] if enc else None)
                cz[zid] = x.small(["czc"], 64, items[i][1] if enc else None)
            got.append([cid, up, cz])
        out[row] = got
    return out


BODIES = {"sp": body_sp, "as": body_as, "cs": body_cs, "gs": body_gs, "gp": body_gp, "gr": body_gr, "gu": body_gu}


# -- the razor ------------------------------------------------------------------------------------------------------

def razor(kind, doc):
    """What the code keeps of ``doc``: names, notes, times, machines and what the dictionary or the engine recomputes
    left out.
    """
    d = copy.deepcopy(doc)
    if kind == "sp":
        return {"stages": d.get("stages") or {}}
    if kind == "as":
        return {"loadout": d["loadout"], "prefix": d.get("prefix") or "", "objective": d.get("objective") or {}}
    if kind == "cs":
        if isinstance(d, dict) and d.get("mode") == "#":
            d.pop("pct", None)
        if isinstance(d, dict) and isinstance(d.get("support"), float) and d["support"].is_integer():
            d["support"] = int(d["support"])
        return d
    if kind == "gs":
        return {"d": d["d"], "s": d.get("s") or {}, "x": d.get("x") or [], "e": {"rules": int((d.get("e") or {}).get("rules") or 0)}}
    if kind == "gp":
        chk = d["chk"] if "chk" in d else int(d.get("s") or 0) & 0xFFFF
        return {"r": d.get("r") or [], "chk": chk}
    if kind == "gr":
        return {"d": d["d"], "x": d.get("x") or []}
    if kind == "gu":
        return {"d": d["d"]}
    raise CodeError(f"不认识的码种类：{kind}")
