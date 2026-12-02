"""Finding the scan loop in a clip: when it starts and how fast the controller's clock really runs."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from pbmapper.loop import LoopLayout

Signal = NDArray[np.float32]


@dataclass(frozen=True)
class LoopFit:
    t0_ms: float  # clip time at which a loop (its dark step) starts
    period_ms: float  # the loop's real length in clip time
    residual: float  # mean squared mismatch with the step pattern (lower is better)
    loops: int  # complete loops in the clip


def channel_signal(
    smalls: NDArray[np.uint8], valid: NDArray[np.bool_] | None = None, colour_only: bool = False
) -> tuple[Signal, float]:
    """Red, green and blue LED light per frame (N, 3), each scaled to ~1, and the peak contrast (0-255).

    Uses only pixels that change a lot (the LEDs), relative to their darkest moment, so a steady
    background or a lamp doesn't count. ``valid`` leaves out pixels a steadied clip doesn't always show.
    ``colour_only`` uses each pixel's colour beyond grey (value minus its smallest channel), so
    brightness changes without colour (swaying branches against the sky, cars, clouds) drop out.
    """
    f = smalls.astype(np.float32)
    if colour_only:
        f = f - f.min(axis=3, keepdims=True)
    floor = np.percentile(f, 5, axis=0)
    light = np.clip(f - floor, 0, None)
    swing = light.max(axis=0).max(axis=2)
    if valid is not None:
        swing = np.where(valid, swing, 0.0)
    mask = swing >= max(12.0, float(np.percentile(swing, 99)) * 0.25)
    if mask.sum() < 2:
        return np.zeros((len(f), 3), np.float32), 0.0
    sig = light[:, mask, :].sum(axis=1)[:, ::-1]  # BGR -> RGB
    sig = sig / np.maximum(np.percentile(sig, 98, axis=0), 1e-6)
    return np.clip(sig, 0, 1.5).astype(np.float32), float(light[:, mask, :].max())


def fit_loop(ts_ms: NDArray[np.float64], signal: Signal, layout: LoopLayout, max_drift: float = 0.03) -> LoopFit:
    """Best loop start and length: a coarse search over the whole clock-drift range, then a fine one."""
    tpl = layout.template()
    rel = ts_ms - ts_ms[0]

    def search(
        scales: NDArray[np.float64], phase_step: float, best: tuple[float, float, float]
    ) -> tuple[float, float, float]:
        for scale in scales:
            period = layout.period_ms * scale
            step = period / layout.steps
            phases = np.arange(0.0, period, phase_step)
            pos = (rel[None, :] - phases[:, None]) % period
            k = np.minimum((pos / step).astype(np.int64), layout.steps - 1)
            err = ((signal[None] - tpl[k]) ** 2).sum(axis=2).mean(axis=1)
            j = int(np.argmin(err))
            if err[j] < best[0]:
                best = (float(err[j]), float(phases[j]), float(period))
        return best

    best = search(np.arange(1 - max_drift, 1 + max_drift + 1e-9, 0.002), 6.0, (math.inf, 0.0, layout.period_ms))
    s0 = best[2] / layout.period_ms
    residual, phase, period = search(np.arange(s0 - 0.002, s0 + 0.002 + 1e-9, 0.0002), 2.0, best)
    loops = int(max(0.0, rel[-1] - phase) // period)
    return LoopFit(float(ts_ms[0] + phase), period, residual, loops)


def frames_per_step(ts_ms: NDArray[np.float64], fit: LoopFit, steps: int, fps: float) -> list[list[int]]:
    """Frame indices that sit safely inside each step, away from transitions, across every loop.

    The guard at each step edge is one frame of exposure and rolling shutter plus a margin, capped
    at 30% of the step.
    """
    step = fit.period_ms / steps
    guard = min(step * 0.3, 1250.0 / max(fps, 1.0) + 20.0)
    groups: list[list[int]] = [[] for _ in range(steps)]
    for i, r in enumerate(ts_ms - fit.t0_ms):
        pos = r % fit.period_ms
        k = min(int(pos // step), steps - 1)
        into = pos - k * step
        if guard <= into <= step - guard:
            groups[k].append(i)
    return groups
