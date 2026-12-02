"""Strip cleanup: outliers, gap filling, scaling."""

import numpy as np
from hypothesis import given, settings
from hypothesis import strategies as st

from pbmapper.solver import Placement
from pbmapper.solver.strip import fill_gaps, last_measured, median_spacing, reject_outliers, scale_for_spacing

M, INTERP, G, X = Placement.MEASURED, Placement.INTERPOLATED, Placement.GUESSED, Placement.MISSING


def line(n, step=1.0):
    return np.stack([np.arange(n) * step, np.zeros(n), np.zeros(n)], axis=1)


def test_median_spacing_uses_consecutive_measured_leds():
    pts = line(10, 2.0)
    status = np.full(10, M)
    status[5] = X
    assert median_spacing(pts, status) == 2.0
    assert median_spacing(pts, np.full(10, X)) == 1.0  # nothing to measure


def test_outlier_between_close_neighbors_is_rejected():
    pts = line(20)
    pts[7] += [0, 9, 0]
    status = np.full(20, M)
    reject_outliers(pts, status)
    assert status[7] == X and np.isnan(pts[7]).all()
    assert (status[np.arange(20) != 7] == M).all()


def test_sharp_corners_are_not_outliers():
    """At a corner the neighbors are far apart, so the corner LED stays."""
    pts = np.array([[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [2, 2, 0]], float)
    status = np.full(5, M)
    reject_outliers(pts, status)
    assert (status == M).all()


def test_short_gap_is_interpolated_long_gap_is_guessed():
    pts = line(40)
    status = np.full(40, M)
    status[5:8] = X  # short gap
    status[15:35] = X  # long gap
    pts[status == X] = np.nan
    out, st_ = fill_gaps(pts, status, max_gap=12)
    assert (st_[5:8] == INTERP).all() and np.allclose(out[5:8, 0], [5, 6, 7])
    assert (st_[15:35] == G).all()
    assert np.isfinite(out).all()


def test_gap_whose_ends_are_too_far_apart_is_guessed():
    pts = line(10)
    pts[6:] += [50, 0, 0]  # the strip jumps: LEDs 5..6 were not where a straight run would put them
    status = np.full(10, M)
    status[5] = X
    pts[5] = np.nan
    _, st_ = fill_gaps(pts, status)
    assert st_[5] == G


def test_ends_take_the_nearest_measured_position():
    pts = line(10)
    status = np.full(10, M)
    status[:3] = X
    status[8:] = X
    pts[status == X] = np.nan
    out, st_ = fill_gaps(pts, status)
    assert (st_[:3] == G).all() and (st_[8:] == G).all()
    assert np.allclose(out[:3], pts[3]) and np.allclose(out[8:], pts[7])
    assert last_measured(status) == 7


def test_nothing_measured_gives_all_guessed():
    out, st_ = fill_gaps(np.full((5, 3), np.nan), np.full(5, X))
    assert (st_ == G).all() and np.isfinite(out).all()


@given(st.lists(st.booleans(), min_size=2, max_size=200), st.floats(0.1, 100))
@settings(max_examples=60, deadline=None)
def test_fill_gaps_always_gives_every_led_a_position(seen, spacing):
    n = len(seen)
    pts = line(n, spacing)
    status = np.where(seen, M, X).astype(int)
    pts[status == X] = np.nan
    out, st_ = fill_gaps(pts, status)
    assert np.isfinite(out).all()
    assert set(np.unique(st_)) <= {int(M), int(INTERP), int(G)}
    assert (st_[status == M] == M).all() and np.allclose(out[status == M], pts[status == M])


def test_scale_makes_typical_spacing_match():
    pts = line(10, 3.0)
    status = np.full(10, M)
    assert scale_for_spacing(pts, status, 16.7) * 3.0 == 16.7
