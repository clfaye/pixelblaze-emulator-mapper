"""Tuning knobs for the solver, in one place, with what each one trades off."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class SolverSettings:
    # -- input -----------------------------------------------------------------------------
    min_leds_per_clip: int = 6
    """Clips that found fewer LEDs than this are left out."""

    initial_focal: float = 0.8
    """Starting guess for focal length / image width. Phone main cameras filming video are about 0.7-0.85;
    bundle adjustment refines it, shared by all clips (assumed same phone and zoom)."""

    # -- choosing the first two clips -------------------------------------------------------
    min_common_leds: int = 12
    """A pair of clips needs this many LEDs in common to start from."""

    essential_ransac_px: float = 2.5
    """Inlier threshold (pixels) when estimating the relative pose of the first pair."""

    min_parallax_deg: float = 1.0
    """Median angle between the two clips' sight lines needed for depth. Below this the clips were filmed
    from nearly the same spot and the result falls back to a flat 2D map."""

    parallax_cap_deg: float = 10.0
    """Pairs are scored by inliers x min(parallax, cap): beyond the cap, more angle doesn't help."""

    # -- adding clips and LEDs --------------------------------------------------------------
    pnp_ransac_px: float = 8.0
    """Inlier threshold (pixels) when locating a further clip from LEDs already placed. Real string lights
    hang in branches and shift a little between clips filmed close up; at 4 px, 2 of 8 good night clips
    (2026-11-30) couldn't be located, at 8 px all were, with a lower final error. Looser (12+) lets
    misplaced LEDs in."""

    min_pnp_leds: int = 6
    """LEDs (with known positions) a clip must see to be located."""

    triangulation_gate_px: float = 8.0
    """A clip agrees with a newly triangulated LED if one of its positions for it is within this distance."""

    max_candidates_tried: int = 4
    """Image positions per LED per clip tried when placing an LED (the decoder's candidates, best first)."""

    # -- bundle adjustment ------------------------------------------------------------------
    huber_px: float = 1.5
    """Residuals beyond this count linearly, not quadratically, so a few bad matches can't drag the fit."""

    reselect_px: float = 5.0
    """After a fit, each LED takes the image candidate nearest its reprojection; none within this is dropped."""

    refine_rounds: int = 3
    """Bundle adjust / reselect rounds (stops early once nothing changes)."""

    max_ba_evaluations: int = 60
    focal_bounds: tuple[float, float] = (0.35, 2.5)
    k1_bounds: tuple[float, float] = (-0.5, 0.5)

    # -- placing along the wire (see wire.py) ----------------------------------------------
    wire: bool = True
    """Choose LED positions so the string is possible, and place one-clip LEDs between their neighbours."""

    wire_slack: float = 2.0
    """Neighbours may be at most this many typical spacings apart per LED step (the string can't stretch).
    1.6 gives fewer, tidier LEDs; 2.0 reached 90% on real night clips with ~5% odd neighbour gaps."""

    wire_gate_px: float = 12.0
    """A clip agrees with a candidate 3D position if one of its image positions is within this distance."""

    wire_rounds: int = 2
    """Rounds of choose / refit cameras (a clip that couldn't be located often can be after the first)."""

    wire_max_gap: int = 20
    """A one-clip LED may sit between placed neighbours at most this many LEDs away on each side."""

    wire_one_sided_gap: int = 8
    """...or this close to a placed LED on one side only (ends of runs)."""

    # -- strip cleanup ----------------------------------------------------------------------
    outlier_spacings: float = 4.0
    """An LED this many typical spacings away from the midpoint of its (close together) strip neighbors is an outlier."""

    max_interpolated_gap: int = 12
    """Gaps along the strip up to this many LEDs are interpolated; longer ones are marked as guessed."""
