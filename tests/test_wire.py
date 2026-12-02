"""Choosing LED positions along the wire: impossible strings are rejected, good ones kept."""

from __future__ import annotations

import numpy as np

from pbmapper.solver.wire import Hypothesis, choose_along_wire


def hyp(x: float, y: float = 0.0, support: int = 2) -> Hypothesis:
    return Hypothesis(np.array([x, y, 0.0]), dict.fromkeys(range(support), 0), 1.0)


def test_far_off_position_is_left_out_and_the_right_one_kept() -> None:
    n = 10
    H = {i: [hyp(float(i))] for i in range(n)}
    H[5] = [hyp(40.0, support=3), hyp(5.0)]  # better supported but impossible: 35 spacings off
    chosen = choose_along_wire(H, n, np.ones(n), slack=2.0)
    assert sorted(chosen) == list(range(n))
    assert chosen[5].X[0] == 5.0


def test_gaps_are_allowed_but_not_stretching() -> None:
    n = 12
    H = {i: [hyp(float(i))] for i in (0, 1, 2, 6, 7, 8)}
    H[9] = [hyp(30.0)]  # one step after 8, but 22 spacings away
    chosen = choose_along_wire(H, n, np.ones(n), slack=2.0)
    assert {0, 1, 2, 6, 7, 8} <= set(chosen)
    assert 9 not in chosen or len(chosen) == 1


def test_uneven_spacing_uses_the_local_spacing() -> None:
    n = 20
    pos = np.concatenate([np.arange(10) * 3.0, 27.0 + np.arange(1, 11) * 1.0])  # 3 apart, then 1 apart
    H = {i: [hyp(float(pos[i]))] for i in range(n)}
    spacing = np.where(np.arange(n) < 10, 3.0, 1.0)
    chosen = choose_along_wire(H, n, spacing, slack=1.5)
    assert len(chosen) == n
