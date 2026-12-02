"""Finding the loop in a clip's light signal (no video needed)."""

import numpy as np
import pytest

from pbmapper.codebook import make_codebook
from pbmapper.decode.timing import LoopFit, fit_loop, frames_per_step
from pbmapper.loop import layout_for


def signal_for(lay, ts, start_ms, clock=1.0, noise=0.02, seed=0):
    """The normalized red/green/blue light the decoder sees, sampled at frame times ts."""
    tpl = lay.template()
    k = (((ts - start_ms) * clock) // lay.step_ms).astype(int) % lay.steps
    rng = np.random.default_rng(seed)
    return (tpl[k] + rng.normal(0, noise, (len(ts), 3))).astype(np.float32)


@pytest.mark.parametrize("clock", [0.975, 0.99, 1.0, 1.012, 1.028])
@pytest.mark.parametrize("start", [0.0, 777.0, 2900.0])
def test_fit_finds_start_and_clock(clock, start):
    lay = layout_for(make_codebook(700))
    ts = np.arange(0, 9000, 1000 / 30)
    fit = fit_loop(ts, signal_for(lay, ts, start, clock), lay)
    assert fit.residual < 0.05
    # What matters: every frame not right at a step change is put in the step it really shows.
    # (A 9 s clip can't pin the loop length down to better than about a frame, and needn't.)
    true_pos = ((ts - start) * clock) % lay.period_ms
    true_step = (true_pos // lay.step_ms).astype(int)
    edge = np.minimum(true_pos % lay.step_ms, lay.step_ms - true_pos % lay.step_ms) / clock
    fit_step = (((ts - fit.t0_ms) % fit.period_ms) // (fit.period_ms / lay.steps)).astype(int)
    clear = edge > 40
    assert (fit_step[clear] == true_step[clear]).all()


def test_frames_per_step_avoids_transitions():
    lay = layout_for(make_codebook(100))
    fps = 30.0
    ts = np.arange(0, 8000, 1000 / fps)
    fit = LoopFit(t0_ms=100.0, period_ms=lay.period_ms, residual=0.0, loops=2)
    groups = frames_per_step(ts, fit, lay.steps, fps)
    assert len(groups) == lay.steps and all(groups)
    step = fit.period_ms / lay.steps
    for k, g in enumerate(groups):
        into = (ts[g] - fit.t0_ms) % fit.period_ms - k * step
        assert (into > 40).all() and (into < step - 40).all()  # at least ~a frame from either edge
