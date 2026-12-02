"""Steadying hand-held clips: line every frame up with the first one before decoding.

The decoder watches each spot of the picture over time, so a phone that drifts even a few pixels
smears every LED over its neighbours. Here each frame's movement relative to the first frame is
measured (corner points tracked with optical flow, then a rotation + shift + scale fitted with
RANSAC, so swaying branches, passing cars and the LEDs' own colour changes are ignored as outliers)
and undone by warping the frame back onto the first one. The first frame's geometry is kept, so the
picture size and lens centre the solver assumes don't change.

Transforms are kept with their shift as a fraction of the picture width, so the same movement can
be undone on the tiny timing copies and on the full-size frames.
"""

from __future__ import annotations

import cv2
import numpy as np
from numpy.typing import NDArray

TRACK_WIDTH = 640  # frames are tracked at this width
MIN_POINTS = 20  # fewer agreeing points than this: keep the previous frame's movement
MIN_TRACKED = 0.3  # share of the first frame's corner points that must be found again in a frame
# A clip whose typical (median) movement is at most this many pixels at TRACK_WIDTH counts as still and
# is left exactly as filmed: on a tripod, the LEDs' own flicker makes the tracker report sub-pixel
# wobbles that would only blur the picture. Hand-held clips move ~10-20 px at this width.
STILL_PX = 2.0

Transform = NDArray[np.float64]  # 2x3, shift in fractions of the width


class Stabilizer:
    """Feed it every frame in order; ``transforms`` then maps each frame back onto the first."""

    def __init__(self, track_width: int = TRACK_WIDTH) -> None:
        self.track_width = track_width
        self.transforms: list[Transform] = []
        self._ref: NDArray[np.uint8] | None = None
        self._pts: NDArray[np.float32] | None = None
        self._last = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])

    def _gray(self, frame: NDArray[np.uint8]) -> NDArray[np.uint8]:
        h, w = frame.shape[:2]
        size = (self.track_width, max(1, round(h * self.track_width / w)))
        return np.asarray(cv2.cvtColor(cv2.resize(frame, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY))

    def add(self, frame: NDArray[np.uint8]) -> None:
        gray = self._gray(frame)
        if self._ref is None:
            self._ref = gray
            pts = cv2.goodFeaturesToTrack(gray, maxCorners=600, qualityLevel=0.01, minDistance=8)
            self._pts = None if pts is None else np.asarray(pts, np.float32)
            self.transforms.append(self._last.copy())
            return
        m = self._estimate(gray)
        if m is not None:
            self._last = m
        t = self._last.copy()
        t[:, 2] /= self.track_width
        self.transforms.append(t)

    def _estimate(self, gray: NDArray[np.uint8]) -> NDArray[np.float64] | None:
        if self._ref is None or self._pts is None or len(self._pts) < MIN_POINTS:
            return None
        moved, status, _ = cv2.calcOpticalFlowPyrLK(self._ref, gray, self._pts, None, winSize=(21, 21), maxLevel=4)
        ok = status.ravel() == 1
        if ok.sum() < MIN_POINTS or ok.mean() < MIN_TRACKED:
            return None  # too little steady scenery (e.g. only the flickering LEDs in the dark): don't guess
        # maps this frame's points onto the first frame's
        m, inliers = cv2.estimateAffinePartial2D(
            moved[ok], self._pts[ok], method=cv2.RANSAC, ransacReprojThreshold=2.0, maxIters=2000
        )
        if m is None or inliers is None or int(inliers.sum()) < MIN_POINTS:
            return None
        return np.asarray(m, np.float64)

    def moving(self) -> bool:
        """Did the camera move enough to be worth undoing?"""
        if not self.transforms:
            return False
        corners = np.array([[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]], np.float64).T  # width-fraction units
        shifts = [np.abs(t @ corners - corners[:2]).max() * self.track_width for t in self.transforms]
        return float(np.median(shifts)) > STILL_PX


def scaled(t: Transform, width: int) -> NDArray[np.float64]:
    """The transform for frames ``width`` pixels wide."""
    m = t.copy()
    m[:, 2] *= width
    return m


def warp(frame: NDArray[np.uint8], t: Transform) -> NDArray[np.uint8]:
    """Move ``frame`` back onto the first frame (edges that come into view are filled from the border)."""
    h, w = frame.shape[:2]
    return np.asarray(
        cv2.warpAffine(frame, scaled(t, w), (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    )


def covered(transforms: list[Transform], width: int, height: int) -> NDArray[np.bool_]:
    """Pixels of the first frame that every frame actually shows (the rest is filled-in border)."""
    ones = np.ones((height, width), np.uint8)
    keep = ones.astype(bool)
    for t in transforms:
        seen = cv2.warpAffine(ones, scaled(t, width), (width, height), flags=cv2.INTER_NEAREST, borderValue=0)
        keep &= seen > 0
    return np.asarray(cv2.erode(keep.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0)
