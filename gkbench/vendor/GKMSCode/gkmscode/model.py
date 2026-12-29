# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""The coder every field goes through: integer frequency tables in escape chains (the first table holding the symbol
codes it, an escape steps to the next, the last step is uniform over the registry), numbers as frequent values, then
trained bins, then raw bits.  ``Coder(None)`` encodes, ``Coder((b, k))`` decodes; each call takes the value when
encoding and returns it either way."""
from __future__ import annotations

from bisect import bisect_right

from .ac import CodeError, Decoder, Encoder


class Table:
    __slots__ = ("syms", "cnt", "cum", "total", "esc", "index")

    def __init__(self, counts):
        items = sorted((s, int(c)) for s, c in counts.items() if int(c) > 0)
        self.syms = [s for s, _c in items]
        self.cnt = [c for _s, c in items]
        self.cum, acc = [], 0
        for c in self.cnt:
            self.cum.append(acc)
            acc += c
        self.total = acc
        self.esc = len(items)
        self.index = {s: i for i, s in enumerate(self.syms)}


EMPTY = Table({})


class Coder:
    def __init__(self, code=None):
        self.enc = Encoder() if code is None else None
        self.dec = None if code is None else Decoder(*code)

    @property
    def encoding(self):
        return self.enc is not None

    def finish(self, step=6):
        return self.enc.finish(step)

    def _put(self, cum, freq, total):
        (self.enc.put if self.enc else self.dec.take)(cum, freq, total)

    def uniform(self, n, v=None):
        if n <= 1:
            if self.enc and v not in (0, None):
                raise CodeError("value out of range")
            return 0
        if self.enc:
            if not 0 <= v < n:
                raise CodeError("value out of range")
            self.enc.put(v, 1, n)
            return v
        v = self.dec.target(n)
        self.dec.take(v, 1, n)
        return v

    def bit(self, p_true, v=None):
        """A flag with probability p_true / 65536 (1..65535)."""
        p = min(65535, max(1, int(p_true)))
        if self.enc:
            self.enc.put(0 if v else p, p if v else 65536 - p, 65536)
            return bool(v)
        if self.dec.target(65536) < p:
            self.dec.take(0, p, 65536)
            return True
        self.dec.take(p, 65536 - p, 65536)
        return False

    def chain(self, tables, universe, v=None):
        """``v`` through the first table holding it; uniform over ``universe`` after every escape."""
        for t in tables:
            if not t.syms:
                continue
            tot = t.total + t.esc
            if self.enc:
                i = t.index.get(v)
                if i is not None:
                    self.enc.put(t.cum[i], t.cnt[i], tot)
                    return v
                self.enc.put(t.total, t.esc, tot)
            else:
                x = self.dec.target(tot)
                if x < t.total:
                    i = bisect_right(t.cum, x) - 1
                    self.dec.take(t.cum[i], t.cnt[i], tot)
                    return t.syms[i]
                self.dec.take(t.total, t.esc, tot)
        return self.uniform(universe, v)

    def mix(self, parts, universe, v=None):
        """``v`` in [0, universe) with frequency 1 + the weighted share each table gives it (weight x 2^16 x count /
        table total): every symbol stays possible and the tables add up instead of escaping one to the next."""
        extra = {}
        for w, t in parts:
            if t is None or not t.total or not w:
                continue
            scale = (w << 16)
            for sym, c in zip(t.syms, t.cnt):
                if 0 <= sym < universe:
                    extra[sym] = extra.get(sym, 0) + scale * c // t.total
        order = sorted(extra)
        total = universe + sum(extra.values())
        if self.enc:
            if not 0 <= v < universe:
                raise CodeError("value out of range")
            cum = v + sum(extra[s] for s in order if s < v)
            self.enc.put(cum, 1 + extra.get(v, 0), total)
            return v
        t = self.dec.target(total)
        prev = acc = 0
        for s in order:
            if t < acc + (s - prev):
                v = prev + (t - acc)
                self.dec.take(t, 1, total)
                return v
            acc += s - prev
            f = 1 + extra[s]
            if t < acc + f:
                self.dec.take(acc, f, total)
                return s
            acc += f
            prev = s + 1
        v = prev + (t - acc)
        self.dec.take(t, 1, total)
        return v

    def raw_int(self, v=None):
        """Any integer: zigzag, its bit length, then the bits under the top one."""
        if self.enc:
            z = v * 2 if v >= 0 else -v * 2 - 1
            n = z.bit_length()
            self.uniform(129, n)
            if n > 1:
                self.uniform(1 << (n - 1), z - (1 << (n - 1)))
            return v
        n = self.uniform(129)
        z = 0 if n == 0 else (1 << (n - 1)) + (self.uniform(1 << (n - 1)) if n > 1 else 0)
        return z // 2 if z % 2 == 0 else -(z + 1) // 2

    def number(self, m, v=None):
        """A number model: {"vals": Table of exact values, "edges": sorted cuts, "bins": Table of bin indexes}."""
        if m is None:
            return self.raw_int(v)
        vals, edges, bins = m["vals"], m["edges"], m["bins"]
        if self.enc:
            if not isinstance(v, int) or isinstance(v, bool):
                raise CodeError("not an integer")
            if vals.syms:
                tot = vals.total + vals.esc
                i = vals.index.get(v)
                if i is not None:
                    self.enc.put(vals.cum[i], vals.cnt[i], tot)
                    return v
                self.enc.put(vals.total, vals.esc, tot)
            b = bisect_right(edges, v) - 1 if edges and edges[0] <= v < edges[-1] else -1
            nb = max(0, len(edges) - 1)
            self.chain([bins], nb + 1, b if b >= 0 else nb)
            if b >= 0:
                self.uniform(edges[b + 1] - edges[b], v - edges[b])
            else:
                self.raw_int(v)
            return v
        if vals.syms:
            tot = vals.total + vals.esc
            x = self.dec.target(tot)
            if x < vals.total:
                i = bisect_right(vals.cum, x) - 1
                self.dec.take(vals.cum[i], vals.cnt[i], tot)
                return vals.syms[i]
            self.dec.take(vals.total, vals.esc, tot)
        nb = max(0, len(edges) - 1)
        b = self.chain([bins], nb + 1)
        if b < nb:
            return edges[b] + self.uniform(edges[b + 1] - edges[b])
        return self.raw_int()

    def text(self, s=None):
        data = s.encode("utf-8") if self.enc else None
        n = self.raw_int(len(data) if self.enc else None)
        if self.dec and not 0 <= n * 8 <= self.dec.k + 8:
            raise CodeError("the code is damaged")
        out = bytes(self.uniform(256, data[i] if self.enc else None) for i in range(n))
        return s if self.enc else out.decode("utf-8")


def number_model(doc):
    if doc is None:
        return None
    return {"vals": Table({int(k): c for k, c in (doc.get("vals") or {}).items()}),
            "edges": [int(x) for x in doc.get("edges") or ()],
            "bins": Table({int(k): c for k, c in (doc.get("bins") or {}).items()})}


def train_number(values, keep=2, nbins=24, common=None):
    """A number model from samples: values seen ``keep`` times or more (and in ``common`` when given), then quantile
    bins over the rest."""
    from collections import Counter
    c = Counter(int(v) for v in values)
    vals = {v: n for v, n in c.items() if n >= keep and (common is None or v in common)}
    rest = sorted(v for v in values if int(v) not in vals) or sorted(int(v) for v in values)
    edges = []
    if rest:
        for q in range(nbins + 1):
            x = rest[min(len(rest) - 1, q * len(rest) // nbins)]
            if not edges or x > edges[-1]:
                edges.append(x)
        edges[-1] = rest[-1] + 1
        if len(edges) < 2:
            edges = [rest[0], rest[0] + 1]
    bins = Counter()
    for v in rest:
        i = bisect_right(edges, v) - 1
        if 0 <= i < len(edges) - 1:
            bins[i] += 1
    return {"vals": {str(k): n for k, n in sorted(vals.items())}, "edges": edges,
            "bins": {str(k): n for k, n in sorted(bins.items())}}
