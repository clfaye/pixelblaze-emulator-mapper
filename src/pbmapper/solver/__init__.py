"""Turn decoded clips into a Pixelblaze map.

Two or more clips from different spots give a 3D map (see :mod:`.reconstruct` and :mod:`.bundle`);
one clip, or clips filmed from nearly the same spot, give a flat 2D map in image coordinates. Either
way the result is cleaned up along the strip (:mod:`.strip`), every LED gets a position, and the map
is scaled so neighboring LEDs are ``led_spacing_mm`` apart.
"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np

from pbmapper.decode import ClipResult
from pbmapper.solver.bundle import bundle_adjust
from pbmapper.solver.camera import camera_center, upright_frame
from pbmapper.solver.reconstruct import Reconstruction
from pbmapper.solver.result import CameraPose, MapResult, Placement
from pbmapper.solver.settings import SolverSettings
from pbmapper.solver.strip import fill_gaps, last_measured, reject_outliers, scale_for_spacing
from pbmapper.solver.wire import place_along_wire

__all__ = ["CameraPose", "MapResult", "Placement", "SolverSettings", "solve"]


def solve(
    clips: list[ClipResult],
    n: int,
    led_spacing_mm: float = 16.7,
    settings: SolverSettings | None = None,
    progress: Callable[[float, str], None] | None = None,
) -> MapResult:
    """Map ``n`` LEDs from decoded clips. Raises ValueError (with a user-facing message) if impossible.

    ``progress(frac, message)`` (frac 0..1) is called at each stage, for a progress bar."""
    s = settings or SolverSettings()

    def report(frac: float, msg: str) -> None:
        if progress is not None:
            progress(frac, msg)

    usable = [c for c in clips if c.found >= s.min_leds_per_clip]
    rejected = {c.name: "too few LEDs found" for c in clips if c.found < s.min_leds_per_clip}
    if not usable:
        raise ValueError("None of the clips showed enough LEDs to map.")
    if len(usable) == 1:
        return _solve_2d(usable[0], n, led_spacing_mm, s, rejected)

    report(0.0, f"Finding the two clips that see the most LEDs in common ({len(usable)} clips)")
    rec = Reconstruction(usable, n, s)
    if not rec.start():
        # Not enough angle between any two clips for depth: flat map from the clip that sees most.
        main = max(usable, key=lambda c: c.found)
        flat = {c.name: "not enough angle between clips for 3D" for c in usable if c is not main}
        return _solve_2d(main, n, led_spacing_mm, s, {**rejected, **flat})
    report(0.2, "Locating every clip's camera")
    rec.add_clips()
    for attempt in range(2):
        for rnd in range(s.refine_rounds):
            report(
                0.26 + 0.04 * attempt + 0.02 * rnd,
                f"Refining LED positions and cameras ({len(rec.poses)} clips located)",
            )
            bundle_adjust(rec)
            changed = rec.reselect()
            rec.triangulate_new()
            if not changed and rnd > 0:
                break
        if attempt or not rec.rejected:
            break
        # Clips that couldn't be located at first get another try against the refined, fuller map.
        located = len(rec.poses)
        rec.add_clips()
        if len(rec.poses) == located:
            break
    if s.wire:
        # Keep only positions that make a possible string, and place one-clip LEDs along it (wire.py).
        _, rms = place_along_wire(rec, lambda f, m: report(0.35 + 0.6 * f, m))
    else:
        rms = bundle_adjust(rec)
    report(0.96, "Filling gaps and scaling the map")
    return _finish_3d(rec, led_spacing_mm, rms, {**rejected, **rec.rejected})


def last_found(clips: list[ClipResult], n: int) -> int:
    """Highest LED number any clip decoded (seen, even if not placed). LED numbers start at 0, so a
    700-LED string ends at 699: last_found 699 means all 700 showed up."""
    return max((i for c in clips for i in c.leds if i < n), default=-1)


def _solve_2d(clip: ClipResult, n: int, spacing: float, s: SolverSettings, rejected: dict[str, str]) -> MapResult:
    pts = np.full((n, 2), np.nan)
    for i, cands in clip.leds.items():
        if i < n:
            pts[i] = (cands[0].x, cands[0].y)
    status = np.where(np.isfinite(pts[:, 0]), Placement.MEASURED, Placement.MISSING).astype(int)
    reject_outliers(pts, status, s.outlier_spacings)
    views = (status == Placement.MEASURED).astype(int)
    last = max(last_measured(status), last_found([clip], n))
    pts, status = fill_gaps(pts, status, s.max_interpolated_gap)
    pts = pts * scale_for_spacing(pts, status, spacing)
    return MapResult(n, "2d", pts, status, views, clips_used=[clip.name], clips_rejected=rejected, last_seen=last)


def _finish_3d(rec: Reconstruction, spacing: float, rms: float, rejected: dict[str, str]) -> MapResult:
    n, s = rec.n, rec.settings
    B = upright_frame(list(rec.poses.values()))
    pts = np.full((n, 3), np.nan)
    for i, X in rec.points.items():
        pts[i] = B @ X
    status = np.where(np.isfinite(pts[:, 0]), Placement.MEASURED, Placement.MISSING).astype(int)
    reject_outliers(pts, status, s.outlier_spacings)
    views = np.zeros(n, int)
    for c in rec.poses:
        for i in rec.obs[c]:
            if status[i] == Placement.MEASURED:
                views[i] += 1
    center = np.nanmedian(pts[status == Placement.MEASURED], axis=0)
    pts = pts - center
    last = max(last_measured(status), last_found(rec.clips, n))
    pts, status = fill_gaps(pts, status, s.max_interpolated_gap)
    scale = scale_for_spacing(pts, status, spacing)
    cameras = []
    for c, pose in rec.poses.items():
        pos = (B @ camera_center(pose) - center) * scale
        fwd = B @ pose[0].T @ [0.0, 0.0, 1.0]
        cameras.append(CameraPose(rec.clips[c].name, tuple(pos.tolist()), tuple(fwd.tolist())))
    return MapResult(
        n,
        "3d",
        pts * scale,
        status,
        views,
        clips_used=[rec.clips[c].name for c in rec.poses],
        clips_rejected=rejected,
        rms_px=rms,
        focal_px=rec.lens.focal * 1920,
        k1=rec.lens.k1,
        cameras=cameras,
        last_seen=last,
    )
