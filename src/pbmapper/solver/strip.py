"""Cleanup that uses the one thing we know about every LED string: neighbors are close together."""

from __future__ import annotations

import itertools

import numpy as np
from numpy.typing import NDArray

from pbmapper.solver.result import Placement

Points = NDArray[np.float64]
Status = NDArray[np.int_]


def last_measured(status: Status) -> int:
    """Index of the last measured LED, or -1."""
    idx = np.flatnonzero(status == Placement.MEASURED)
    return int(idx[-1]) if len(idx) else -1


def median_spacing(pts: Points, status: Status) -> float:
    """Typical distance between consecutive measured LEDs (1.0 if there are no such pairs)."""
    ok = status == Placement.MEASURED
    both = ok[:-1] & ok[1:]
    if not both.any():
        return 1.0
    d = np.linalg.norm(pts[1:][both] - pts[:-1][both], axis=1)
    return float(np.median(d)) or 1.0


def reject_outliers(pts: Points, status: Status, spacings: float = 4.0) -> None:
    """In place: mark LEDs far from the midpoint of their (close together) neighbors as missing."""
    for _ in range(2):  # a second pass catches outliers hidden next to other outliers
        s = median_spacing(pts, status)
        ok = status == Placement.MEASURED
        for i in range(1, len(pts) - 1):
            if not (ok[i] and ok[i - 1] and ok[i + 1]):
                continue
            a, b, p = pts[i - 1], pts[i + 1], pts[i]
            if np.linalg.norm(a - b) < 3 * s and np.linalg.norm(p - (a + b) / 2) > spacings * s:
                pts[i] = np.nan
                status[i] = Placement.MISSING
                ok[i] = False


def fill_gaps(pts: Points, status: Status, max_gap: int = 12) -> tuple[Points, Status]:
    """Give every LED a position: interpolate along the strip between measured LEDs.

    A gap is INTERPOLATED when it's short and its ends are a plausible distance apart (the strip
    could run straight between them); otherwise GUESSED. LEDs before the first or after the last
    measured one are GUESSED at that LED's position.
    """
    pts = pts.copy()
    status = status.copy()
    known = np.flatnonzero(status == Placement.MEASURED)
    if len(known) == 0:
        return np.zeros_like(np.nan_to_num(pts)), np.full(len(pts), int(Placement.GUESSED))
    s = median_spacing(pts, status)
    for a, b in itertools.pairwise(known):
        gap = b - a - 1
        if gap <= 0:
            continue
        plausible = np.linalg.norm(pts[b] - pts[a]) <= (gap + 1) * s * 2.5
        kind = Placement.INTERPOLATED if (gap <= max_gap and plausible) else Placement.GUESSED
        w = (np.arange(a + 1, b) - a) / (b - a)
        pts[a + 1 : b] = pts[a] * (1 - w[:, None]) + pts[b] * w[:, None]
        status[a + 1 : b] = kind
    pts[: known[0]] = pts[known[0]]
    status[: known[0]] = Placement.GUESSED
    pts[known[-1] + 1 :] = pts[known[-1]]
    status[known[-1] + 1 :] = Placement.GUESSED
    return pts, status


def scale_for_spacing(pts: Points, status: Status, spacing: float) -> float:
    """Factor that makes the typical LED-to-LED distance equal ``spacing``."""
    return spacing / median_spacing(pts, status)
