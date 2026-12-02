"""Synthetic phone clips of the scan loop, for tests and the app's demo.

Renders LEDs on a cone-shaped "tree" (or any points) from a camera position: lens distortion,
glow, LEDs on the far side hidden, a dim floor reflection, color leakage between channels,
rolling shutter, exposure blur across step edges, a lamp in the background, sensor noise and
video compression.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import cv2
import numpy as np

from pbmapper.codebook import Codebook
from pbmapper.loop import LoopLayout, led_colors


def tree_points(n: int, height: float = 1.6, radius: float = 0.55, turns: float = 9.0) -> np.ndarray:
    """A strip wound around a cone, bottom to top. Meters; y is up, floor at y=0."""
    s = np.linspace(0, 1, n)
    ang = 2 * np.pi * turns * s
    r = radius * (1 - s) + 0.05
    return np.stack([r * np.cos(ang), 0.15 + height * s, r * np.sin(ang)], axis=1)


def look_at(
    cam: np.ndarray, target: np.ndarray, up: tuple[float, float, float] = (0.0, 1.0, 0.0)
) -> tuple[np.ndarray, np.ndarray]:
    """World->camera rotation R and translation t (x right, y down, z forward)."""
    f = target - cam
    f = f / np.linalg.norm(f)
    r = np.cross(f, np.asarray(up, float))
    r = r / np.linalg.norm(r)
    d = np.cross(f, r)
    R = np.stack([r, d, f])
    return R, -R @ cam


def project(
    pts: np.ndarray, R: np.ndarray, t: np.ndarray, f: float, cx: float, cy: float, k1: float = 0.0
) -> tuple[np.ndarray, np.ndarray]:
    pc = pts @ R.T + t
    z = pc[:, 2]
    xn, yn = pc[:, 0] / z, pc[:, 1] / z
    d = 1 + k1 * (xn**2 + yn**2)
    return np.stack([f * xn * d + cx, f * yn * d + cy], axis=1), z


def write_clip(
    path: Path,
    cb: Codebook,
    layout: LoopLayout,
    pts: np.ndarray,
    cam: np.ndarray,
    target: np.ndarray | None = None,
    size: tuple[int, int] = (960, 540),
    fps: float = 30.0,
    seconds: float = 9.0,
    phase_ms: float = 1234.0,
    clock: float = 1.002,
    focal: float = 0.8,
    k1: float = -0.04,
    occlude_axis: bool = True,
    seed: int = 0,
) -> dict[str, Any]:
    """Write an mp4. Returns ground truth: pixel positions, visibility, and the camera."""
    W, H = size
    target = pts.mean(axis=0) if target is None else target
    R, t = look_at(np.asarray(cam, float), np.asarray(target, float))
    f = focal * W
    uv, z = project(pts, R, t, f, W / 2, H / 2, k1)
    vis = (z > 0.1) & (uv[:, 0] > 3) & (uv[:, 0] < W - 4) & (uv[:, 1] > 3) & (uv[:, 1] < H - 4)
    if occlude_axis:
        # LEDs on a tree are hidden by branches on the far side.
        radial = pts.copy()
        radial[:, 1] = 0
        radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-9)
        to_cam = cam - pts
        to_cam /= np.linalg.norm(to_cam, axis=1, keepdims=True)
        vis &= (radial * to_cam).sum(axis=1) > -0.25
    # Floor reflection (mirror in y=0), dim.
    mirror = pts * np.array([1, -1, 1])
    uv_r, z_r = project(mirror, R, t, f, W / 2, H / 2, k1)
    vis_r = vis & (z_r > 0.1) & (uv_r[:, 0] > 3) & (uv_r[:, 0] < W - 4) & (uv_r[:, 1] > 3) & (uv_r[:, 1] < H - 4)

    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    background = (16 + 28 * (yy / H))[..., None] * np.array([1.0, 0.95, 0.85], np.float32)
    background += (150.0 * np.exp(-((xx - 0.1 * W) ** 2 + (yy - 0.18 * H) ** 2) / (2 * 12.0**2)))[..., None]
    leak = np.array([[1.0, 0.12, 0.03], [0.10, 1.0, 0.15], [0.02, 0.18, 1.0]], np.float32)

    # Precompute a small Gaussian glow per LED (sub-pixel accurate).
    rad = 3
    off = np.arange(-rad, rad + 1)

    def splat(img: np.ndarray, uvs: np.ndarray, rgb: np.ndarray, sigma: float) -> None:
        base = np.floor(uvs).astype(int)
        frac = uvs - base
        for dy in off:
            wy = np.exp(-((dy - frac[:, 1]) ** 2) / (2 * sigma**2))
            for dx in off:
                w = wy * np.exp(-((dx - frac[:, 0]) ** 2) / (2 * sigma**2))
                np.add.at(img, (base[:, 1] + dy, base[:, 0] + dx), rgb * w[:, None])

    writer = cv2.VideoWriter(str(path), cv2.VideoWriter.fourcc(*"mp4v"), fps, (W, H))
    if not writer.isOpened():
        raise RuntimeError("couldn't open video writer")
    rolling_ms, exposure_ms = 22.0, 16.0
    try:
        for fr in range(int(seconds * fps)):
            t_cam = fr * 1000.0 / fps
            row_t = t_cam + rolling_ms * uv[:, 1] / H
            col = np.zeros((len(pts), 3), np.float32)
            for e in (0.0, 0.5, 1.0):
                col += led_colors(cb, layout, (row_t + e * exposure_ms) * clock + phase_ms) / 3.0
            rgb = col @ leak.T * 255.0 * 3.0
            img = np.zeros((H, W, 3), np.float32)
            splat(img, uv[vis], rgb[vis], 0.9)
            splat(img, uv_r[vis_r], rgb[vis_r] * 0.25, 1.3)
            frame = background + img[..., ::-1] + rng.normal(0, 2.0, (H, W, 3)).astype(np.float32)
            writer.write(np.clip(frame, 0, 255).astype(np.uint8))
    finally:
        writer.release()
    return {"uv": uv, "visible": vis, "R": R, "t": t, "focal": f, "k1": k1, "size": (W, H)}
