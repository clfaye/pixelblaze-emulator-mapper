"""Tuning knobs for reading clips."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class DecodeSettings:
    max_width: int = 1920
    """Frames wider than this are scaled down before decoding (4K adds time, not accuracy)."""

    signal_width: int = 160
    """Width of the tiny copies used to find the loop's timing."""

    stabilize: bool = True
    """Line every frame up with the first one, so clips filmed by hand work (still clips are left as they are)."""

    min_contrast: float = 25.0
    """The brightest LED change (0-255) must reach this, or the scan pattern probably isn't in view."""

    max_drift: float = 0.03
    """How far (fraction) the controller's clock may run fast or slow."""

    max_fit_residual: float = 0.12
    """Worst acceptable mismatch between the clip's light and the loop's step pattern."""

    min_light: float = 30.0
    """Average per-color calibration light (0-255) for a pixel to be decoded."""

    sharpen: float = 4.0
    """Exponent applied to color probabilities: makes clear colors decisive, leaves muddy ones uncertain."""

    dim_step: float = 0.35
    """A code step whose light is below this fraction of the calibration counts as unknown (no evidence)."""

    min_patch_pixels: int = 1
    """Smallest patch of same-numbered pixels kept as a candidate position. 1 keeps far-away LEDs that are
    a pixel or two wide; the solver's wire check throws out the stray ones."""

    max_candidates: int = 8
    """Candidate positions kept per LED per clip (the LED itself plus glow on leaves and reflections).
    Night clips of string lights in a tree often have several; 8 instead of 4 took a real 700-LED map
    from 619 to 636 measured LEDs."""
