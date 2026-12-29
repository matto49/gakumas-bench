# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Ids no dictionary knows, written by their shape (a dictionary carries the rule as ``derive.shapes``, from v4 on): the
game names a card ``p_card-02-sup-3_199``, so a new one costs its digits instead of its letters, and a code stays short
without a new dictionary for every update.
"""
from __future__ import annotations

import re

KNOWN = 60000
SOURCES = ["act", "men", "ido", "sup", "ref", "acc"]
RULE = {"card": [["p_card-", 2, "-", SOURCES, "-", 1, "_", 3], ["p_card-", 2, "-", SOURCES, "-", 3, "_", 3]],
        "item": [["pitem_", 2, "-", 1, "-", 3, "-", 1], ["pitem_", 2, "-", 1, "-", 3, "-", 1, "-", 3],
                 ["pitem_", 2, "-", 1, "-", 3, "-", ["challenge", "refine"]]],
        "drink": [["pdrink_", 2, "-", 1, "-", 3]],
        "season": [["pvp_rate_config-", 0]]}


def rule(registry):
    """The rule for a dictionary of ``registry``: ``RULE``, and the idol and support cards by the characters it knows."""
    names = sorted({x.split("-")[1] for x in registry.get("idol", ()) if x.count("-") == 3})
    return dict(RULE, idol=[["i_card-", names, "-", 1, "-", 3]], support=[["s_card-", 1, "-", 4]])


def _pattern(shape):
    out = []
    for p in shape:
        out.append(re.escape(p) if isinstance(p, str) else "(0|[1-9][0-9]{0,17})" if p == 0 else f"([0-9]{{{p}}})"
                   if isinstance(p, int) else "(" + "|".join(map(re.escape, p)) + ")")
    return re.compile("".join(out))


def match(shapes, text):
    """(number of the first shape ``text`` fits, its values) or None."""
    for i, shape in enumerate(shapes):
        m = _pattern(shape).fullmatch(text)
        if m:
            parts = [p for p in shape if not isinstance(p, str)]
            return i, [int(g) if isinstance(p, int) else p.index(g) for p, g in zip(parts, m.groups())]
    return None


def write(c, shapes, text=None):
    """``text`` by its shape or as it stands; the text when decoding."""
    hit = match(shapes, text) if c.encoding else None
    if not c.bit(KNOWN, (hit is not None) if c.encoding else None):
        return c.text(text)
    shape = shapes[c.uniform(len(shapes), hit[0] if c.encoding else None)]
    values, out = iter(hit[1] if c.encoding else ()), []
    for p in shape:
        if isinstance(p, str):
            out.append(p)
            continue
        v = next(values) if c.encoding else None
        if p == 0:
            out.append(str(c.raw_int(v)))
        elif isinstance(p, int):
            out.append(str(c.uniform(10 ** p, v)).zfill(p))
        else:
            out.append(p[c.uniform(len(p), v)])
    return "".join(out)
