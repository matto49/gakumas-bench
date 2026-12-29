# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The H.I.F audition score bonus from the dictionary's frozen tables: the game's formula (GakumasCLI
engine/audition.py base_permils, produce/audition_eval.py permils, produce_effects.star_bonus), so a loadout's three
permils are written as the star count and the effect bonus that give them."""
from __future__ import annotations

STAGES = {("produce-007", "mid1"): "sel1", ("produce-007", "mid2"): "sel2", ("produce-007", "final"): "sel3",
          ("produce-008", "mid1"): "main1", ("produce-008", "final"): "main2"}


def _ceil(a, b):
    return -(-a // b)


def star_bonus(line, star):
    bl, w = line
    v = _ceil(200 * bl + 800 * star, bl) if star < bl else _ceil(1000 * w + 1000 * (star - bl), w)
    return min(2000, v)


def _interpolate_up(points, col, x):
    if x <= points[0][0]:
        return int(points[0][col])
    if x >= points[-1][0]:
        return int(points[-1][col])
    for a, b in zip(points, points[1:]):
        if a[0] <= x <= b[0]:
            return _ceil(int(a[col]) * (b[0] - a[0]) + (x - a[0]) * (int(b[col]) - int(a[col])), b[0] - a[0])
    raise ValueError("points")


def permils(config, params, effect, star_s):
    """{"1", "2", "3"} of a battle config {"crit": [3], "pts": [[x, vo, da, vi], ...]}."""
    keep = 1000
    for i, k in enumerate(("1", "2", "3")):
        crit = config["crit"][i]
        if crit and params[k] < crit:
            keep -= (250 * int(crit) - 150 * int(params[k])) // int(crit)
    out = {}
    for i, k in enumerate(("1", "2", "3")):
        raw = _interpolate_up(config["pts"], i + 1, int(params[k]))
        base = _ceil(raw * keep // 1000 + 1000, 10) * 10
        out[k] = _ceil(base * (1000 + effect) * (1000 + star_s), 10 ** 7) * 10
    return out


def find(config, line, params, want, effects=(500,)):
    """(effect index, star) giving ``want``, the smallest star first; None when none does."""
    for e, effect in enumerate(effects):
        last = None
        for star in range(0, 100000):
            s = star_bonus(line, star)
            if s != last and permils(config, params, effect, s) == want:
                return e, star
            if s >= 2000:
                break
            last = s
    return None


class Derived:
    """A dictionary version's ``derive`` section, read once."""

    def __init__(self, doc):
        doc = doc or {}
        self.doc = doc
        self.auditions = {(a[0], a[1]): a for a in doc.get("auditions") or ()}
        self.idol_plan = {int(k): v for k, v in (doc.get("idol_plan") or {}).items()}
        self.support_permil = {int(k): v for k, v in (doc.get("support_permil") or {}).items()}
        b = doc.get("bonus") or {}
        self.configs = b.get("configs") or {}
        self.config_of = b.get("of") or {}
        self.lines = {k: tuple(v) for k, v in (b.get("lines") or {}).items()}
        self.effects = list(b.get("effects") or [500])

    def bonus(self, idol, prod, rnd):
        """(battle config, star line) of an H.I.F audition, or None."""
        stage = STAGES.get((prod, rnd))
        key = self.config_of.get(f"{idol}|{prod}|{rnd}")
        if stage is None or key is None or key not in self.configs or stage not in self.lines:
            return None
        return self.configs[key], self.lines[stage], stage
