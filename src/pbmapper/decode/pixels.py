"""Decoding averaged step images into LED positions, one pixel at a time.

Each lit pixel has its own calibration: what it sees when every LED shows red, green, then blue.
That 3x3 matrix absorbs the camera's color response and LED color fringing at that spot. In each
code step, the least-squares mix of those three responses that explains the pixel says which color
its LED showed; the codebook turns the colors into an LED number. Decoding pixels (rather than
blobs) separates LEDs whose glows touch, since their pixels decode to different numbers.

Pixels with the same number are then grouped into connected patches. Each patch is a candidate
position (its centroid, weighted by calibration light); the brightest is usually the LED and the
rest reflections, which the 3D solver sorts out.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from numpy.typing import NDArray

from pbmapper.codebook import Codebook
from pbmapper.decode.settings import DecodeSettings
from pbmapper.loop import PREAMBLE

Image = NDArray[np.float32]


@dataclass(frozen=True)
class Candidate:
    x: float
    y: float
    weight: float  # total calibration light in the patch
    pixels: int


def color_probabilities(
    images: list[Image], steps: int, s: DecodeSettings
) -> tuple[NDArray[np.intp], NDArray[np.intp], NDArray[np.float32], NDArray[np.float32]]:
    """For every lit pixel: (ys, xs, light, probabilities (P, steps, 3) of red/green/blue per code step)."""
    blur = [cv2.GaussianBlur(im, (3, 3), 0.8) for im in images]
    dark = blur[0]
    # cal[y, x, channel, color]: what pixel (y, x) sees in each camera channel when all LEDs show color.
    cal = np.stack([np.clip(blur[1 + c] - dark, 0, None) for c in range(3)], axis=-1)
    codes = np.stack([blur[PREAMBLE + k] - dark for k in range(steps)], axis=2)  # (H, W, steps, channel)
    light = cal.sum(axis=(2, 3))
    ys, xs = np.nonzero(light >= s.min_light * 3)
    if len(ys) == 0:
        return ys, xs, np.empty(0, np.float32), np.empty((0, steps, 3), np.float32)
    calib = cal[ys, xs]  # (P, channel, color)
    observed = codes[ys, xs]  # (P, steps, channel)
    # Least-squares color mix per pixel and step: calib @ mix = observed, lightly regularized.
    calib_t = np.transpose(calib, (0, 2, 1))
    gram = calib_t @ calib + np.eye(3, dtype=np.float32) * 1e-3 * light[ys, xs, None, None]
    mix = np.linalg.solve(gram, calib_t @ np.transpose(observed, (0, 2, 1)))  # (P, color, steps)
    mix = np.clip(np.transpose(mix, (0, 2, 1)), 0, None)  # (P, steps, color)
    total = mix.sum(axis=2, keepdims=True)
    probs = mix / np.maximum(total, 1e-6)
    sharp = probs**s.sharpen
    probs = sharp / np.maximum(sharp.sum(axis=2, keepdims=True), 1e-9)
    probs[total[..., 0] < s.dim_step] = 1.0 / 3.0  # barely lit in this step: no evidence either way
    return ys, xs, light[ys, xs].astype(np.float32), probs.astype(np.float32)


def decode_images(images: list[Image], cb: Codebook, s: DecodeSettings | None = None) -> dict[int, list[Candidate]]:
    """Averaged step images (dark, red, green, blue, code steps...) to candidate positions per LED."""
    s = s or DecodeSettings()
    ys, xs, light, probs = color_probabilities(images, cb.steps, s)
    if len(ys) == 0:
        return {}
    led = np.full(len(ys), -1, int)
    chunk = 20000  # bounds memory: the score matrix is chunk x LEDs
    for a in range(0, len(ys), chunk):
        led[a : a + chunk], _, _ = cb.decode(probs[a : a + chunk])
    good = led >= 0
    order = np.argsort(led[good], kind="stable")
    labels, py, px, pw = led[good][order], ys[good][order], xs[good][order], light[good][order]
    bounds = np.flatnonzero(np.diff(labels)) + 1
    out: dict[int, list[Candidate]] = {}
    for idx in np.split(np.arange(len(labels)), bounds):
        if len(idx) == 0:
            continue
        cands = _patches(py[idx], px[idx], pw[idx], s.min_patch_pixels)
        if cands:
            out[int(labels[idx[0]])] = cands[: s.max_candidates]
    return out


def _patches(py: NDArray[np.intp], px: NDArray[np.intp], w: NDArray[np.float32], min_pixels: int) -> list[Candidate]:
    """Connected patches of one LED's pixels, brightest first."""
    y0, x0 = int(np.min(py)), int(np.min(px))
    mask = np.zeros((int(np.max(py)) - y0 + 1, int(np.max(px)) - x0 + 1), np.uint8)
    mask[py - y0, px - x0] = 1
    n, comp = cv2.connectedComponents(mask, connectivity=8)
    cid = comp[py - y0, px - x0]
    cands = []
    for c in range(1, n):
        sel = cid == c
        if sel.sum() < min_pixels:
            continue
        ws = w[sel]
        total = float(ws.sum())
        cands.append(
            Candidate(float((px[sel] * ws).sum() / total), float((py[sel] * ws).sum() / total), total, int(sel.sum()))
        )
    cands.sort(key=lambda c: -c.weight)
    return cands
