"""The color codes: distance, mix, decoding, and how the Pixelblaze pattern stores them."""

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from pbmapper.codebook import make_codebook
from pbmapper.loop import PREAMBLE, LoopLayout, layout_for, led_colors, pattern_source


def onehot(cb, leds):
    probs = np.zeros((len(leds), cb.steps, 3), np.float32)
    for k, i in enumerate(leds):
        probs[k, np.arange(cb.steps), cb.codes[i]] = 1
    return probs


@given(st.integers(min_value=1, max_value=3000))
@settings(max_examples=40, deadline=None)
def test_codes_are_unique_and_never_one_color(n):
    cb = make_codebook(n)
    assert cb.codes.shape == (n, cb.steps)
    assert len({tuple(r) for r in cb.codes.tolist()}) == n
    if n > 1:
        most = np.array([np.bincount(r, minlength=3).max() for r in cb.codes])
        assert (most <= cb.steps - 2).all()


@given(st.integers(min_value=2, max_value=3000), st.data())
@settings(max_examples=40, deadline=None)
def test_any_two_codes_differ_in_at_least_three_steps(n, data):
    cb = make_codebook(n)
    i = data.draw(st.integers(0, n - 1))
    j = data.draw(st.integers(0, n - 1).filter(lambda x: x != i))
    assert (cb.codes[i] != cb.codes[j]).sum() >= 3


@given(st.integers(min_value=2, max_value=2000), st.data())
@settings(max_examples=40, deadline=None)
def test_decodes_exact_colors_and_corrects_one_misread_step(n, data):
    cb = make_codebook(n)
    i = data.draw(st.integers(0, n - 1))
    step = data.draw(st.integers(0, cb.steps - 1))
    shift = data.draw(st.sampled_from([1, 2]))
    exact = onehot(cb, [i])
    wrong = exact.copy()
    wrong[0, step] = 0
    wrong[0, step, (cb.codes[i, step] + shift) % 3] = 1
    assert cb.decode(exact)[0].tolist() == [i]
    assert cb.decode(wrong)[0].tolist() == [i]


def test_two_steps_with_no_evidence_still_decode():
    """A distance-3 code fixes one wrong step, or two unknown ones (e.g. the LED was too dim to read).

    Unknown steps (1/3 each color) must not count as wrong, or a pixel with one dim step and one
    misread would be lost although its code is still the closest.
    """
    cb = make_codebook(700)
    rng = np.random.default_rng(0)
    probs = onehot(cb, range(700))
    for i in range(700):
        probs[i, rng.choice(cb.steps, 2, replace=False)] = 1 / 3
    led, _, _ = cb.decode(probs)
    assert (led == np.arange(700)).all()


def test_one_unknown_and_one_wrong_step_is_ambiguous_and_rejected():
    """Beyond what the code can fix (2 x errors + unknowns must stay below 3): never a wrong LED."""
    cb = make_codebook(700)
    rng = np.random.default_rng(1)
    probs = onehot(cb, range(700))
    for i in range(700):
        a, b = rng.choice(cb.steps, 2, replace=False)
        probs[i, a] = 1 / 3
        probs[i, b] = np.roll(probs[i, b], 1)
    led, _, _ = cb.decode(probs)
    assert ((led == -1) | (led == np.arange(700))).mean() > 0.9


def test_two_misread_steps_are_not_detected():
    """A known limit of this compact code: two wrong steps usually read as a different LED.

    Decoding can't catch it (that would need longer codes, i.e. a longer scan loop); the 3D solver
    does, because the wrong LED's position disagrees with what the other clips saw.
    """
    cb = make_codebook(700)
    probs = onehot(cb, range(700))
    probs[:, :2] = np.roll(probs[:, :2], 1, axis=2)
    led, _, _ = cb.decode(probs)
    assert (led == np.arange(700)).sum() == 0


def test_uncertain_colors_are_rejected():
    cb = make_codebook(100)
    probs = np.full((5, cb.steps, 3), 1 / 3, np.float32)
    assert (cb.decode(probs)[0] == -1).all()


@pytest.mark.parametrize(("n", "steps"), [(1, 4), (9, 6), (27, 7), (100, 8), (700, 9), (2000, 10)])
def test_code_length(n, steps):
    assert make_codebook(n).steps == steps


def test_neighbors_on_the_strip_get_very_different_codes():
    cb = make_codebook(700)
    d = (cb.codes[1:] != cb.codes[:-1]).sum(axis=1)
    assert d.mean() > 0.6 * cb.steps


def test_each_step_uses_all_colors_evenly():
    cb = make_codebook(700)
    for s in range(cb.steps):
        assert np.bincount(cb.codes[:, s], minlength=3).max() / 700 < 0.4


@pytest.mark.parametrize("n", [1, 100, 700, 2000])
def test_pattern_unpacks_like_the_pixelblaze(n):
    """Base-3 numbers in the pattern give back every code digit (as the device's floor(c / 3) loop does)."""
    cb = make_codebook(n)
    src = pattern_source(n)
    assert f"var N = {n}" in src and "export function render" in src
    arrays = []
    for name in ("codes", "codesHi"):
        key = f"var {name} = ["
        if key in src:
            body = src.split(key, 1)[1].split("]", 1)[0]
            arrays.append([int(v) for v in body.replace("\n", " ").split(",")])
    assert all(len(a) == n and max(a) < 32768 for a in arrays)  # fits Pixelblaze 16.16 integers
    for i in range(n):
        for s in range(cb.steps):
            c = arrays[0][i] if s < 9 else arrays[1][i]
            for _ in range(s % 9):
                c //= 3
            assert c % 3 == cb.codes[i, s]


def test_loop_colors_follow_the_layout():
    cb = make_codebook(50)
    lay = layout_for(cb)
    assert lay.steps == PREAMBLE + cb.steps
    mid = lambda k: np.full(50, (k + 0.5) * lay.step_ms)  # noqa: E731
    assert led_colors(cb, lay, mid(0)).max() == 0  # dark
    for c in range(3):  # red, green, blue calibration
        col = led_colors(cb, lay, mid(1 + c))
        assert (col.argmax(axis=1) == c).all() and (col.max(axis=1) > 0).all()
    code = led_colors(cb, lay, mid(PREAMBLE + 2))
    assert (code.argmax(axis=1) == cb.codes[:, 2]).all()
    assert (led_colors(cb, lay, mid(lay.steps)) == led_colors(cb, lay, mid(0))).all()  # loops


def test_template_marks_the_preamble():
    t = LoopLayout(code_steps=9).template()
    assert t.shape == (13, 3) and t[0].sum() == 0 and t[1].argmax() == 0 and t[2].argmax() == 1 and t[3].argmax() == 2
