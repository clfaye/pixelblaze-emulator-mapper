"""Camera model and small multi-view geometry helpers.

Pinhole camera, principal point at the image center, focal length shared by all clips as a fraction
of image width (same phone, same zoom), one radial distortion term k1. Camera frame: x right, y down,
z forward (OpenCV convention). A pose (R, t) maps world points X to camera points R @ X + t.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Sequence

import cv2
import numpy as np
from numpy.typing import NDArray

Vec = NDArray[np.float64]
Mat = NDArray[np.float64]
Pose = tuple[Mat, Vec]  # (R 3x3, t 3)


def rotation_from_vector(v: Vec) -> Mat:
    return np.asarray(cv2.Rodrigues(np.asarray(v, np.float64).reshape(3, 1))[0], np.float64)


def vector_from_rotation(R: Mat) -> Vec:
    return np.asarray(cv2.Rodrigues(R)[0], np.float64).ravel()


def camera_center(pose: Pose) -> Vec:
    R, t = pose
    return np.asarray(-R.T @ t, np.float64)


class Lens:
    """Shared intrinsics: focal length as a fraction of width, and radial distortion k1."""

    def __init__(self, focal: float, k1: float = 0.0) -> None:
        self.focal = focal
        self.k1 = k1

    def focal_px(self, width: int) -> float:
        return self.focal * width

    def normalize(self, uv: NDArray[np.float64], width: int, height: int) -> NDArray[np.float64]:
        """Pixel coordinates (..., 2) to undistorted normalized image coordinates."""
        f = self.focal_px(width)
        xy0 = (np.asarray(uv, np.float64) - [width / 2.0, height / 2.0]) / f
        xy = xy0
        if self.k1:
            for _ in range(3):  # fixed-point undistortion; converges fast for small k1
                r2 = (xy**2).sum(axis=-1, keepdims=True)
                xy = xy0 / (1 + self.k1 * r2)
        return np.asarray(xy, np.float64)

    def project(self, pose: Pose, X: NDArray[np.float64], width: int, height: int) -> NDArray[np.float64]:
        """World points (N, 3) to pixel coordinates (N, 2)."""
        R, t = pose
        pc = X @ R.T + t
        xy = pc[:, :2] / pc[:, 2:3]
        r2 = (xy**2).sum(axis=1, keepdims=True)
        return np.asarray(xy * (1 + self.k1 * r2) * self.focal_px(width) + [width / 2.0, height / 2.0], np.float64)


def triangulate(rays: Sequence[tuple[Mat, Vec, Vec]]) -> Vec | None:
    """Linear (DLT) triangulation from two or more views. rays: (R, t, normalized xy) per view."""
    A = []
    for R, t, xy in rays:
        P = np.hstack([R, t.reshape(3, 1)])
        A.append(xy[0] * P[2] - P[0])
        A.append(xy[1] * P[2] - P[1])
    _, _, vt = np.linalg.svd(np.asarray(A))
    X = vt[-1]
    if abs(X[3]) < 1e-12:  # point at infinity
        return None
    return np.asarray(X[:3] / X[3], np.float64)


def max_ray_angle_deg(X: Vec, centers: Sequence[Vec]) -> float:
    """Largest angle between any two sight lines from the camera centers to X (depth needs angle)."""
    dirs = [(X - c) / max(float(np.linalg.norm(X - c)), 1e-12) for c in centers]
    best = 0.0
    for a, b in itertools.combinations(dirs, 2):
        best = max(best, math.degrees(math.acos(float(np.clip(a @ b, -1, 1)))))
    return best


def upright_frame(poses: Sequence[Pose]) -> Mat:
    """Rows: right, up, toward-the-viewer of the output map, from the cameras' average orientation.

    People hold phones upright, so the cameras' average "down" is gravity. Output axes are the
    Pixelblaze's for 3D maps: x right, y up, z toward the viewer (right-handed). The device's own 3D
    preview shows y up (its default view turns the map about 1.2 pi around x), so a y-down map looks
    upside down and seen from behind there, i.e. mirrored (found on a real 700-LED map).
    """
    down = np.mean([R.T @ [0.0, 1.0, 0.0] for R, _ in poses], axis=0)
    down /= np.linalg.norm(down)
    right = np.mean([R.T @ [1.0, 0.0, 0.0] for R, _ in poses], axis=0)
    right -= down * (right @ down)
    right /= np.linalg.norm(right)
    # right, down, forward is right-handed; turning it 180 degrees about x gives right, up, toward.
    return np.stack([right, -down, -np.cross(right, down)])
