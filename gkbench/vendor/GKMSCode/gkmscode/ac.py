# Copyright (C) 2026 花吹雪また一年P
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exact arithmetic coding on Python integers: the interval [lo / D, (lo + r) / D) narrows by each symbol's integer
frequencies, and the code is the shortest run of 6-bit digits inside it.  No rounding, so encoder and decoder agree on
any machine, and every code is within 6 bits of the model's cost."""
from __future__ import annotations


class CodeError(ValueError):
    pass


class Encoder:
    def __init__(self):
        self.lo, self.r, self.d = 0, 1, 1

    def put(self, cum, freq, total):
        if not (0 <= cum and 0 < freq and cum + freq <= total):
            raise CodeError("bad frequency")
        self.lo = self.lo * total + cum * self.r
        self.r *= freq
        self.d *= total

    def finish(self, step=6):
        """(b, k): b / 2^k lies in the interval and so does every extension of it; k a multiple of ``step``."""
        lo, hi, d = self.lo, self.lo + self.r, self.d
        k = 0
        while True:
            b = -(-(lo << k) // d)
            if (b + 1) * d <= hi << k:
                return b, k
            k += step


class Decoder:
    def __init__(self, b, k):
        self.b, self.k = b, k
        self.lo, self.r, self.d = 0, 1, 1

    def target(self, total):
        t = ((self.b * self.d - (self.lo << self.k)) * total) // (self.r << self.k)
        if not 0 <= t < total:
            raise CodeError("the code is damaged")
        return t

    def take(self, cum, freq, total):
        self.lo = self.lo * total + cum * self.r
        self.r *= freq
        self.d *= total
