"""Placing LEDs with the wire: neighbours on a string can only be so far apart.

After the cameras are located, every LED can have several possible 3D positions: each pair of image
positions from two clips (an LED's own glow on nearby leaves, or another LED's misread code, gives
extra ones) triangulates to a candidate, supported by however many clips agree with it. Two clips
almost always "agree" on something, so agreement alone lets wrong positions in. The string decides:
LEDs i and j can be at most ``slack x spacing x (j - i)`` apart, where spacing is the typical distance
between neighbours. A longest-path search along the LED numbers keeps the candidates that make a
possible string, preferring better supported ones, and leaves out the rest.

LEDs that no two clips agree on but one clip saw are then placed on that clip's sight line where it
passes between (or, at the end of a run, next to) their placed neighbours: the sight line fixes two
coordinates, the wire the third. Those count as measured, from one view.

On 8 hand-held night clips of a 700-LED tree (2026-11-30), this took the map from 393 LEDs placed
(with 25 big jumps along the string) to 627 (90%), all 8 clips located.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from pbmapper.solver.bundle import bundle_adjust
from pbmapper.solver.camera import Vec, camera_center, max_ray_angle_deg, triangulate
from pbmapper.solver.reconstruct import Reconstruction


@dataclass
class Hypothesis:
    X: Vec
    support: dict[int, int]  # clip -> candidate index that agrees
    err: float  # mean reprojection error of the agreeing positions (px)


@dataclass
class Placed:
    X: Vec
    views: dict[int, int]  # clip -> candidate index used


def local_spacing(rec: Reconstruction, window: int = 30) -> NDArray[np.float64] | None:
    """Typical distance between neighbours around each LED (strings needn't be evenly spaced, e.g. a cone).

    From consecutive LEDs that 3 or more clips placed (the best-known ones; all placed ones if too few),
    the median within ``window`` LEDs either side, falling back to the overall median.
    """
    good = {i: X for i, X in rec.points.items() if sum(1 for c in rec.poses if i in rec.obs[c]) >= 3}
    pairs = [(i, float(np.linalg.norm(good[i] - good[i + 1]))) for i in good if i + 1 in good]
    if len(pairs) < 10:
        pts = rec.points
        pairs = [(i, float(np.linalg.norm(pts[i] - pts[i + 1]))) for i in pts if i + 1 in pts]
    if not pairs:
        return None
    at = np.array([i for i, _ in pairs])
    d = np.array([v for _, v in pairs])
    overall = float(np.median(d))
    out = np.full(rec.n, overall)
    for i in range(rec.n):
        near = d[np.abs(at - i) <= window]
        if len(near) >= 5:
            out[i] = float(np.median(near))
    return out


def hypotheses(
    rec: Reconstruction, i: int, gate: float, per_clip: int = 4, keep: int = 6, max_seeds: int = 150
) -> list[Hypothesis]:
    """Every 3D position for LED ``i`` that two or more clips agree on, best supported first.

    Seeds are pairs of image positions from two clips, strongest candidates first; with many clips
    the pairs are capped at ``max_seeds`` (a fixed sample, so results repeat), which keeps 20 clips fast.
    """
    by_clip: dict[int, NDArray[np.float64]] = {}
    for c in rec.poses:
        cands = rec.clips[c].leds.get(i, [])[:per_clip]
        if cands:
            by_clip[c] = np.array([[cd.x, cd.y] for cd in cands])
    views = [(c, k, p) for c, ps in by_clip.items() for k, p in enumerate(ps)]
    seeds = [(a, b) for a, b in itertools.combinations(views, 2) if a[0] != b[0]]
    if len(seeds) > max_seeds:
        seeds.sort(key=lambda s: s[0][1] + s[1][1])  # strongest candidates first
        first = [s for s in seeds if s[0][1] + s[1][1] == 0]
        rest = [s for s in seeds if s[0][1] + s[1][1] > 0]
        rng = np.random.default_rng(i)
        if len(first) > max_seeds:
            first = [first[j] for j in rng.choice(len(first), max_seeds, replace=False)]
        room = max_seeds - len(first)
        if room > 0 and rest:
            rest = [rest[j] for j in rng.choice(len(rest), min(room, len(rest)), replace=False)]
        else:
            rest = []
        seeds = first + rest
    out: list[Hypothesis] = []
    for (ca, _, pa), (cb, _, pb) in seeds:
        X = triangulate(
            [(*rec.poses[ca], rec._normalized(ca, pa[None])[0]), (*rec.poses[cb], rec._normalized(cb, pb[None])[0])]
        )
        if X is None:
            continue
        agree: dict[int, tuple[float, int, NDArray[np.float64]]] = {}
        for c, ps in by_clip.items():  # one projection per clip, compared with all its candidates
            R, t = rec.poses[c]
            if (R @ X + t)[2] <= 0:
                continue
            err = np.linalg.norm(ps - rec.reproject(c, X[None])[0], axis=1)
            k = int(np.argmin(err))
            if err[k] <= gate:
                agree[c] = (float(err[k]), k, ps[k])
        if len(agree) < 2 or ca not in agree or cb not in agree:
            continue
        Xr = triangulate([(*rec.poses[c], rec._normalized(c, p[None])[0]) for c, (_, _, p) in agree.items()])
        if Xr is not None:
            X = Xr
        if max_ray_angle_deg(X, [camera_center(rec.poses[c]) for c in agree]) < rec.settings.min_parallax_deg:
            continue
        out.append(
            Hypothesis(X, {c: k for c, (_, k, _) in agree.items()}, float(np.mean([v[0] for v in agree.values()])))
        )
    out.sort(key=lambda h: (-len(h.support), h.err))
    kept: list[Hypothesis] = []
    for h in out:
        if all(np.linalg.norm(h.X - q.X) > 1e-3 * max(1.0, float(np.linalg.norm(h.X))) for q in kept):
            kept.append(h)
    return kept[:keep]


def choose_along_wire(
    H: dict[int, list[Hypothesis]],
    n: int,
    spacing: NDArray[np.float64],
    slack: float,
    max_gap: int = 25,
    restart: float = 3.0,
) -> dict[int, Hypothesis]:
    """At most one hypothesis per LED, forming possible strings, with the most support overall."""
    nodes = [(i, h) for i in range(n) for h in H.get(i, [])]
    by_led: dict[int, list[int]] = {}
    for k, (i, _) in enumerate(nodes):
        by_led.setdefault(i, []).append(k)
    score = np.full(len(nodes), -np.inf)
    prev = np.full(len(nodes), -1)
    best_at: dict[int, float] = {}
    for k, (i, h) in enumerate(nodes):
        gain = 1.0 + 0.5 * (len(h.support) - 2)
        best_before = max((v for j, v in best_at.items() if j < i), default=0.0)
        s, p = max(best_before, 0.0) - restart, -1  # a new run of the string starts here
        for g in range(1, max_gap + 1):
            for m in by_led.get(i - g, []):
                if (
                    score[m] == -np.inf
                    or np.linalg.norm(h.X - nodes[m][1].X) > slack * spacing[i - g : i + 1].mean() * g
                ):
                    continue
                v = score[m] - 0.05 * (g - 1)
                if v > s:
                    s, p = v, m
        score[k] = s + gain
        prev[k] = p
        best_at[i] = max(best_at.get(i, -math.inf), score[k])
    chosen: dict[int, Hypothesis] = {}
    upto = n + 1
    while True:
        ends = [k for k in range(len(nodes)) if nodes[k][0] < upto and score[k] > 0]
        if not ends:
            break
        k = max(ends, key=lambda q: score[q])
        while k >= 0:
            i, h = nodes[k]
            chosen[i] = h
            upto = i
            k = int(prev[k])
    return chosen


def _on_sight_line(
    rec: Reconstruction,
    i: int,
    target: Vec,
    ok: Callable[[Vec], bool],
) -> tuple[float, Vec, int, int] | None:
    """The point nearest ``target`` on any of LED i's sight lines that ``ok`` accepts: (distance, X, clip, cand)."""
    best = None
    for c in rec.poses:
        R, _ = rec.poses[c]
        C = camera_center(rec.poses[c])
        for k, cd in enumerate(rec.clips[c].leds.get(i, [])[:4]):
            ray = R.T @ np.append(rec._normalized(c, np.array([[cd.x, cd.y]]))[0], 1.0)
            ray /= np.linalg.norm(ray)
            X = C + ray * max(0.0, float((target - C) @ ray))
            if not ok(X):
                continue
            d = float(np.linalg.norm(X - target))
            if best is None or d < best[0]:
                best = (d, X, c, k)
    return best


def extend_single_view(
    rec: Reconstruction,
    placed: dict[int, Placed],
    n: int,
    spacing: NDArray[np.float64],
    slack: float,
    max_gap: int,
    one_sided_gap: int,
) -> int:
    """Place LEDs one clip saw, between (or next to) placed neighbours. Repeats while it finds more."""
    total = 0
    for _ in range(10):
        add: dict[int, Placed] = {}
        known = sorted(placed)
        for i in range(n):
            if i in placed:
                continue
            lo = max((j for j in known if j < i and i - j <= max_gap), default=None)
            hi = min((j for j in known if j > i and j - i <= max_gap), default=None)
            if lo is not None and hi is not None:
                A, B = placed[lo].X, placed[hi].X
                target = A + (B - A) * (i - lo) / (hi - lo)

                def between(X: Vec, A: Vec = A, B: Vec = B, lo: int = lo, hi: int = hi, i: int = i) -> bool:
                    return bool(
                        np.linalg.norm(X - A) <= slack * spacing[i] * (i - lo)
                        and np.linalg.norm(X - B) <= slack * spacing[i] * (hi - i)
                    )

                found = _on_sight_line(rec, i, target, between)
            else:
                # End of a run: carry the string on in the direction it was going (from the nearest
                # placed LED j and the next placed one beyond it), not toward j itself.
                near = [j for j in known if abs(j - i) <= one_sided_gap]
                if not near:
                    continue
                j = min(near, key=lambda q: abs(q - i))
                step = 1 if j > i else -1  # direction from i towards j, continuing past j
                beyond = [q for q in known if (q - j) * step > 0 and abs(q - j) <= max_gap]
                if not beyond:
                    continue
                j2 = min(beyond, key=lambda q: abs(q - j))
                A = placed[j].X
                target = A + (A - placed[j2].X) * (abs(i - j) / abs(j2 - j))
                reach = slack * spacing[i] * abs(i - j)

                def within(X: Vec, A: Vec = A, reach: float = reach) -> bool:
                    return bool(np.linalg.norm(X - A) <= reach)

                found = _on_sight_line(rec, i, target, within)
            if found is not None:
                _, X, c, k = found
                add[i] = Placed(X, {c: k})
        if not add:
            break
        placed.update(add)
        total += len(add)
    return total


def adopt(rec: Reconstruction, chosen: dict[int, Hypothesis]) -> None:
    """Make the wire-chosen points the reconstruction's own, so cameras can be refitted to them."""
    rec.points = {i: h.X for i, h in chosen.items()}
    for c in range(len(rec.clips)):
        if c in rec.poses:
            rec.obs[c], rec.choice[c] = {}, {}
            for i, h in chosen.items():
                if c in h.support:
                    k = h.support[c]
                    cd = rec.clips[c].leds[i][k]
                    rec.obs[c][i] = np.array([cd.x, cd.y])
                    rec.choice[c][i] = k
        else:  # not located yet: its strongest positions, for locating it against the cleaned points
            rec.obs[c] = {i: np.array([cl[0].x, cl[0].y]) for i, cl in rec.clips[c].leds.items() if i < rec.n}


Progress = Callable[[float, str], None]


def _all_hypotheses(
    rec: Reconstruction, gate_px: float, report: Progress | None, lo: float, hi: float
) -> dict[int, list[Hypothesis]]:
    out = {}
    for i in range(rec.n):
        if report is not None and i % 25 == 0:
            report(lo + (hi - lo) * i / rec.n, f"Checking positions along the wire: LED {i} of {rec.n}")
        out[i] = hypotheses(rec, i, gate_px)
    return out


def place_along_wire(rec: Reconstruction, progress: Progress | None = None) -> tuple[dict[int, Placed], float]:
    """Wire-checked positions for as many LEDs as possible; also refits the cameras. Returns (placed, rms).

    ``progress(frac, message)`` (frac 0..1 over this step) is called as the work goes."""
    s = rec.settings
    passes = s.wire_rounds + 1  # at most: each round, then the final pass
    step = 1 / passes
    rms = 0.0
    chosen: dict[int, Hypothesis] = {}
    spacing = local_spacing(rec)
    if spacing is None:
        return {}, bundle_adjust(rec)
    for rnd in range(s.wire_rounds):
        H = _all_hypotheses(rec, s.wire_gate_px, progress, rnd * step, (rnd + 0.8) * step)
        chosen = choose_along_wire(H, rec.n, spacing, s.wire_slack)
        adopt(rec, chosen)
        if progress is not None:
            progress((rnd + 0.8) * step, "Locating clips again and refitting the cameras")
        located = len(rec.poses)
        rec.add_clips()
        if len(rec.poses) > located:
            # A clip located just now still carries its unchecked first-choice positions (misreads
            # included): keep only the ones that agree with the points before refitting.
            bundle_adjust(rec)
            rec.reselect()
        rms = bundle_adjust(rec)
        if len(rec.poses) == located and rnd > 0:
            break
    H = _all_hypotheses(rec, s.wire_gate_px, progress, 1 - step, 0.95)
    chosen = choose_along_wire(H, rec.n, spacing, s.wire_slack)
    adopt(rec, chosen)
    if progress is not None:
        progress(0.95, "Placing LEDs only one clip saw")
    placed = {i: Placed(h.X, dict(h.support)) for i, h in chosen.items()}
    extend_single_view(rec, placed, rec.n, spacing, s.wire_slack, s.wire_max_gap, s.wire_one_sided_gap)
    # Hand the result back as the reconstruction's points and observations.
    rec.points = {i: p.X for i, p in placed.items()}
    for c in rec.poses:
        rec.obs[c] = {}
    for i, p in placed.items():
        for c, k in p.views.items():
            cd = rec.clips[c].leds[i][k]
            rec.obs[c][i] = np.array([cd.x, cd.y])
    return placed, rms
