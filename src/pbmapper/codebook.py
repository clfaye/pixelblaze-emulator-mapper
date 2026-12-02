"""The color code each LED blinks during a scan.

Every LED shows red, green or blue in each of a few "code steps". Reading those colors back from
video gives each LED's number. The codes form a linear code over the three colors (GF(3)) with
minimum distance 3, so any two LEDs differ in at least 3 steps and a single misread step can be
corrected.

Construction: k data digits (base 3) carry the code number; r parity digits are chosen so the
parity-check matrix has pairwise independent columns (a ternary Hamming code), which guarantees
distance 3. Codes that use only one or two distinct colors are skipped: an LED that rarely changes
color is hard to tell from background light. Code numbers are spread with a stride so neighboring
LEDs on a strip get very different codes (they are often blurred together in distant shots).

Color symbols: 0 = red, 1 = green, 2 = blue.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from functools import cached_property, lru_cache

import numpy as np
from numpy.typing import NDArray


def _parity_columns(r: int) -> list[tuple[int, ...]]:
    """All nonzero vectors of GF(3)^r whose first nonzero entry is 1 (no two are multiples)."""
    cols: list[tuple[int, ...]] = []
    for n in range(1, 3**r):
        v = tuple((n // 3**i) % 3 for i in range(r))
        first = next(x for x in v if x)
        if first == 1:
            cols.append(v)
    return cols


@dataclass(frozen=True)
class Codebook:
    n_leds: int
    k: int  # data digits
    r: int  # parity digits
    codes: NDArray[np.int8] = field(repr=False)  # (n_leds, steps), values 0 red, 1 green, 2 blue

    @property
    def steps(self) -> int:
        return self.k + self.r

    @cached_property
    def _onehot(self) -> NDArray[np.float32]:
        """(n_leds, steps * 3): 1 where LED i shows color c in step s."""
        onehot = np.zeros((self.n_leds, self.steps, 3), np.float32)
        onehot[np.arange(self.n_leds)[:, None], np.arange(self.steps)[None, :], self.codes] = 1.0
        return onehot.reshape(self.n_leds, -1)

    def decode(
        self, probs: NDArray[np.floating], max_errors: int = 1, min_margin: float | None = None
    ) -> tuple[NDArray[np.int_], NDArray[np.float32], NDArray[np.float32]]:
        """Soft-decode color probabilities.

        probs: (P, steps, 3) per-spot probability of red/green/blue in each step.
        Returns (led index or -1, score in 0..1, margin to the runner-up).

        The best code is the one whose colors have the highest total probability. It is accepted if
        at most ``max_errors`` steps confidently (over 50%) show a different color - steps where the
        pixel is unsure don't count against it - and it beats the runner-up by ``min_margin``. A word
        with one misread step is one step closer to its LED than to any other code, so the margin
        needed is a bit under one step's worth.
        """
        if min_margin is None:
            min_margin = 0.6 / self.steps
        P = probs.shape[0]
        if P == 0:
            return np.empty(0, int), np.empty(0, np.float32), np.empty(0, np.float32)
        scores = probs.reshape(P, -1).astype(np.float32) @ self._onehot.T / self.steps
        if self.n_leds == 1:
            best = np.zeros(P, int)
            second = np.zeros(P, np.float32)
        else:
            top2 = np.argpartition(-scores, 1, axis=1)[:, :2]
            a, b = scores[np.arange(P), top2[:, 0]], scores[np.arange(P), top2[:, 1]]
            best = np.where(a >= b, top2[:, 0], top2[:, 1])
            second = np.minimum(a, b)
        best_score = scores[np.arange(P), best]
        confident = probs.max(axis=2) > 0.5
        errors = ((probs.argmax(axis=2) != self.codes[best]) & confident).sum(axis=1)
        margin = best_score - second
        ok = (errors <= max_errors) & (margin >= min_margin)
        return np.where(ok, best, -1).astype(int), best_score.astype(np.float32), margin.astype(np.float32)


@lru_cache(maxsize=16)
def make_codebook(n_leds: int) -> Codebook:
    if n_leds < 1:
        raise ValueError("need at least one LED")
    k = 2
    while 3**k < n_leds:
        k += 1
    while True:
        r = 2
        while (3**r - 1) // 2 < k + r:
            r += 1
        cols = _parity_columns(r)
        identity = [tuple(1 if i == j else 0 for i in range(r)) for j in range(r)]
        data_cols = [c for c in cols if c not in identity][:k]
        A = np.array(data_cols, dtype=int).T  # (r, k)
        space = 3**k
        # Walk the code numbers with a golden-ratio stride so consecutive LEDs get far-apart codes.
        # The stride must not be a multiple of 3, so the walk visits every number below 3^k once.
        stride = round(space * 0.381966) | 1
        while stride % 3 == 0:
            stride += 2
        cands: list[tuple[int, int, NDArray[np.int_]]] = []
        v = 0
        for order in range(space):
            v = (v + stride) % space
            digits = np.array([(v // 3**i) % 3 for i in range(k)])
            parity = (-(A @ digits)) % 3
            cw = np.concatenate([digits, parity])
            counts = np.bincount(cw, minlength=3)
            most, least = int(np.max(counts)), int(np.min(counts))
            if most > cw.size - 2:  # (nearly) one color the whole time: hard to tell from background
                continue
            badness = most - least  # 0 = perfectly mixed
            cands.append((badness, order, cw))
        if len(cands) >= n_leds:
            # Keep the best-mixed codes, then restore the spread order.
            keep = sorted(cands, key=lambda c: (c[0], c[1]))[:n_leds]
            keep.sort(key=lambda c: c[1])
            return Codebook(n_leds, k, r, np.array([c[2] for c in keep], dtype=np.int8))
        k += 1  # not enough usable codes at this size; add a digit
