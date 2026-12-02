"""Incremental structure from motion where the features are LEDs, already matched by their codes.

State lives in a :class:`Reconstruction`: which image position each clip uses for each LED, the
clips located so far (poses), and the LEDs placed so far (3D points). The steps:

1. :meth:`~Reconstruction.start` - pick the pair of clips with the most LEDs in common and a good
   angle between them; relative pose from the essential matrix; triangulate.
2. :meth:`~Reconstruction.add_clips` - locate each further clip by PnP against placed LEDs,
   triangulating more LEDs as they become visible from two clips.
3. :mod:`~pbmapper.solver.bundle` adjusts everything; :meth:`~Reconstruction.reselect` then re-picks
   each LED's image position among its candidates (e.g. a reflection was taken first) and drops
   observations that still disagree.
"""

from __future__ import annotations

import itertools
import math

import cv2
import numpy as np
from numpy.typing import NDArray

from pbmapper.decode import ClipResult
from pbmapper.solver.camera import (
    Lens,
    Pose,
    Vec,
    camera_center,
    max_ray_angle_deg,
    rotation_from_vector,
    triangulate,
)
from pbmapper.solver.settings import SolverSettings

Observations = dict[int, NDArray[np.float64]]  # LED index -> pixel position in one clip


def _parallax_deg(xa: NDArray[np.float64], xb: NDArray[np.float64], R: NDArray[np.float64]) -> float:
    """Median angle between matching sight lines once the rotation between the views is removed.

    This is the depth information a pair of views carries. It doesn't depend on triangulating
    (which noise can fool when the views are nearly at the same spot): turning the camera without
    moving gives ~0 here however large the turn.
    """
    ra = np.column_stack([xa, np.ones(len(xa))])
    rb = np.column_stack([xb, np.ones(len(xb))]) @ R  # rows: R.T @ ray_b, i.e. b's rays in a's frame
    ra /= np.linalg.norm(ra, axis=1, keepdims=True)
    rb /= np.linalg.norm(rb, axis=1, keepdims=True)
    return float(np.degrees(np.median(np.arccos(np.clip((ra * rb).sum(axis=1), -1.0, 1.0)))))


class Reconstruction:
    def __init__(self, clips: list[ClipResult], n: int, settings: SolverSettings) -> None:
        self.clips = clips
        self.n = n
        self.settings = settings
        self.lens = Lens(settings.initial_focal)
        self.poses: dict[int, Pose] = {}  # clip index -> pose
        self.points: dict[int, Vec] = {}  # LED index -> 3D position
        self.rejected: dict[str, str] = {}  # clip name -> why it wasn't used
        # Which candidate each clip uses per LED (index into ClipResult.leds[i]; -1 = dropped).
        self.choice: list[dict[int, int]] = [{} for _ in clips]
        self.obs: list[Observations] = [
            {i: np.array([c[0].x, c[0].y]) for i, c in clip.leds.items() if i < n} for clip in clips
        ]

    # -- helpers ---------------------------------------------------------------------------
    def _normalized(self, c: int, uv: NDArray[np.float64]) -> NDArray[np.float64]:
        clip = self.clips[c]
        return self.lens.normalize(uv, clip.width, clip.height)

    def reproject(self, c: int, X: NDArray[np.float64]) -> NDArray[np.float64]:
        clip = self.clips[c]
        return self.lens.project(self.poses[c], X, clip.width, clip.height)

    # -- step 1 ----------------------------------------------------------------------------
    def start(self) -> bool:
        """Locate the best pair of clips. False if no pair has enough angle between them for depth."""
        s = self.settings
        best: tuple[float, int, int, Pose] | None = None
        best_angle = 0.0
        for a, b in itertools.combinations(range(len(self.clips)), 2):
            common = sorted(set(self.obs[a]) & set(self.obs[b]))
            if len(common) < s.min_common_leds:
                continue
            xa = self._normalized(a, np.array([self.obs[a][i] for i in common]))
            xb = self._normalized(b, np.array([self.obs[b][i] for i in common]))
            thr = s.essential_ransac_px / self.lens.focal_px(self.clips[a].width)
            E, mask = cv2.findEssentialMat(xa, xb, np.eye(3), method=cv2.RANSAC, prob=0.999, threshold=thr)
            if E is None or E.shape != (3, 3):
                continue
            _, R_cv, t_cv, mask = cv2.recoverPose(E, xa, xb, np.eye(3), mask=mask)
            R, t = np.asarray(R_cv, np.float64), np.asarray(t_cv, np.float64).ravel()
            inliers = np.flatnonzero(mask.ravel() > 0)
            if len(inliers) < s.min_common_leds - 2:
                continue
            # If a homography explains the matches about as well, the camera only turned (or the LEDs
            # are flat): there is no usable depth, and the essential matrix's pose is unreliable.
            H, hmask = cv2.findHomography(xa, xb, cv2.RANSAC, thr)
            if H is not None and int(hmask.sum()) >= 0.8 * len(inliers):
                continue
            angle = _parallax_deg(xa[inliers], xb[inliers], R)
            score = len(inliers) * min(angle, s.parallax_cap_deg)
            if best is None or score > best[0]:
                best, best_angle = (score, a, b, (R, t)), angle
        if best is None or best_angle < s.min_parallax_deg:
            return False
        _, a, b, pose_b = best
        self.poses = {a: (np.eye(3), np.zeros(3)), b: pose_b}
        self.triangulate_new()
        return True

    # -- step 2 ----------------------------------------------------------------------------
    def add_clips(self) -> None:
        """Locate the remaining clips, best-connected first. Can be called again later: a clip that
        couldn't be located may succeed once more LEDs are placed and the fit is refined."""
        s = self.settings
        pending = [c for c in range(len(self.clips)) if c not in self.poses]
        while pending:
            pending.sort(key=lambda c: -len(set(self.obs[c]) & set(self.points)))
            c = pending[0]
            common = sorted(set(self.obs[c]) & set(self.points))
            if len(common) < s.min_pnp_leds:
                break
            pending.pop(0)
            obj = np.array([self.points[i] for i in common])
            img = self._normalized(c, np.array([self.obs[c][i] for i in common]))
            ok, rvec, tvec, inl = cv2.solvePnPRansac(
                obj,
                img,
                np.eye(3),
                None,
                reprojectionError=s.pnp_ransac_px / self.lens.focal_px(self.clips[c].width),
                iterationsCount=500,
                flags=cv2.SOLVEPNP_EPNP,
            )
            if not ok or inl is None or len(inl) < s.min_pnp_leds:
                self.rejected[self.clips[c].name] = "couldn't work out where this clip was filmed from"
                continue
            rvec, tvec = cv2.solvePnPRefineLM(obj[inl.ravel()], img[inl.ravel()], np.eye(3), None, rvec, tvec)
            self.poses[c] = (rotation_from_vector(np.asarray(rvec, np.float64)), np.asarray(tvec, np.float64).ravel())
            self.rejected.pop(self.clips[c].name, None)  # located on a later try
            self.triangulate_new()
        for c in pending:
            # A clip is located from LEDs already placed in 3D, i.e. seen from two other spots too.
            self.rejected[self.clips[c].name] = (
                "too few of its LEDs were also seen from two other spots; film from spots closer together "
                "(about every 45 to 60 degrees around)"
            )

    def triangulate_new(self) -> None:
        """Place every LED seen by two or more located clips that isn't placed yet.

        A clip may hold several image positions for one LED (a reflection, or a misread code that
        landed on another LED's spot). Every pair of positions from two different clips is tried as
        a hypothesis; the one that the most clips agree with wins. Those clips' observations are set
        to the agreeing positions and clips that disagree drop this LED, instead of one bad first
        choice in one clip throwing the LED away.
        """
        for i in range(self.n):
            if i in self.points:
                continue
            found = self._consensus(i)
            if found is None:
                continue
            X, chosen = found
            self.points[i] = X
            for c in self.poses:
                if c in chosen:
                    k = chosen[c]
                    cand = self.clips[c].leds[i][k]
                    self.obs[c][i] = np.array([cand.x, cand.y])
                    self.choice[c][i] = k
                elif i in self.obs[c]:
                    self.obs[c].pop(i)
                    self.choice[c][i] = -1

    def _consensus(self, i: int) -> tuple[Vec, dict[int, int]] | None:
        """Best 3D position for LED ``i`` and the candidate each agreeing clip uses, or None."""
        s = self.settings
        views: list[tuple[int, int, NDArray[np.float64]]] = []  # (clip, candidate, pixel)
        # Every located clip's positions are offered again, also ones an earlier fit dropped: poses and
        # the lens improve between rounds, and the agreement test below decides afresh.
        for c in self.poses:
            for k, cand in enumerate(self.clips[c].leds.get(i, [])[: s.max_candidates_tried]):
                views.append((c, k, np.array([cand.x, cand.y])))
        if len({c for c, _, _ in views}) < 2:
            return None
        best: tuple[int, float, Vec, dict[int, int]] | None = None
        for (ca, _, pa), (cb, _, pb) in itertools.combinations(views, 2):
            if ca == cb:
                continue
            X = triangulate(
                [
                    (*self.poses[ca], self._normalized(ca, pa[None])[0]),
                    (*self.poses[cb], self._normalized(cb, pb[None])[0]),
                ]
            )
            if X is None:
                continue
            chosen: dict[int, int] = {}  # clip -> its candidate nearest this hypothesis
            errs: dict[int, float] = {}
            for c, k, p in views:
                e = self._error(c, X, p)
                if e is not None and e <= s.triangulation_gate_px and e < errs.get(c, math.inf):
                    chosen[c], errs[c] = k, e
            if len(chosen) < 2:
                continue
            err_sum = sum(errs.values())
            if best is None or len(chosen) > best[0] or (len(chosen) == best[0] and err_sum < best[1]):
                best = (len(chosen), err_sum, X, chosen)
        if best is None:
            return None
        _, _, X, chosen = best
        rays = []
        for c, k in chosen.items():
            cand = self.clips[c].leds[i][k]
            rays.append((*self.poses[c], self._normalized(c, np.array([[cand.x, cand.y]]))[0]))
        Xr = triangulate(rays)
        if Xr is not None:
            X = Xr
        if max_ray_angle_deg(X, [camera_center(self.poses[c]) for c in chosen]) < s.min_parallax_deg:
            return None
        return X, chosen

    def _error(self, c: int, X: Vec, p: NDArray[np.float64]) -> float | None:
        """Reprojection error (pixels) of X against image position p in clip c; None if X is behind it."""
        R, t = self.poses[c]
        if (R @ X + t)[2] <= 0:
            return None
        return float(np.linalg.norm(self.reproject(c, X[None])[0] - p))

    # -- step 3 ----------------------------------------------------------------------------
    def reselect(self) -> bool:
        """Use each LED's candidate nearest its reprojection; drop ones too far. True if anything changed."""
        changed = False
        for c in self.poses:
            for i, cands in self.clips[c].leds.items():
                if i not in self.points:
                    continue
                p = self.reproject(c, self.points[i][None])[0]
                d = [math.hypot(k.x - p[0], k.y - p[1]) for k in cands]
                k = int(np.argmin(d))
                new = k if d[k] <= self.settings.reselect_px else -1
                if self.choice[c].get(i, 0) == new:
                    continue
                changed = True
                self.choice[c][i] = new
                if new < 0:
                    self.obs[c].pop(i, None)
                else:
                    self.obs[c][i] = np.array([cands[new].x, cands[new].y])
        # LEDs left with fewer than two views lose their 3D position.
        for i in list(self.points):
            if sum(1 for c in self.poses if i in self.obs[c]) < 2:
                del self.points[i]
        return changed
