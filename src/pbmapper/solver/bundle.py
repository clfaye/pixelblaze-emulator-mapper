"""Bundle adjustment: refine every clip's pose, every LED's position and the shared lens together.

Parameters: per clip a rotation vector and translation (6), per LED a position (3), and the shared
focal length (fraction of width) and k1. Residuals are reprojection errors in pixels with a Huber
loss. The first clip's pose is held fixed (by tight bounds) to pin the overall position and turn;
the overall scale stays free, which is harmless because the map is rescaled from the LED spacing.
"""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import least_squares
from scipy.sparse import lil_matrix

from pbmapper.solver.camera import rotation_from_vector, vector_from_rotation
from pbmapper.solver.reconstruct import Reconstruction


def _rotate(rv: NDArray[np.float64], p: NDArray[np.float64]) -> NDArray[np.float64]:
    """Rotate points p by rotation vectors rv (row-wise Rodrigues formula)."""
    theta = np.linalg.norm(rv, axis=1, keepdims=True)
    k = rv / np.maximum(theta, 1e-12)
    cos, sin = np.cos(theta), np.sin(theta)
    return np.asarray(p * cos + np.cross(k, p) * sin + k * (k * p).sum(axis=1, keepdims=True) * (1 - cos))


def bundle_adjust(rec: Reconstruction) -> float:
    """Adjust ``rec`` in place. Returns the RMS reprojection error in pixels."""
    s = rec.settings
    cams = sorted(rec.poses)
    leds = sorted(rec.points)
    if not leds:
        return 0.0
    cam_ix = {c: k for k, c in enumerate(cams)}
    led_ix = {i: k for k, i in enumerate(leds)}
    rows = [(c, i) for c in cams for i in rec.obs[c] if i in led_ix]
    oc = np.array([cam_ix[c] for c, _ in rows])
    ol = np.array([led_ix[i] for _, i in rows])
    observed = np.array([rec.obs[c][i] for c, i in rows])
    W = np.array([rec.clips[c].width for c, _ in rows], np.float64)
    H = np.array([rec.clips[c].height for c, _ in rows], np.float64)
    center = np.stack([W / 2, H / 2], axis=1)
    nc, nl = len(cams), len(leds)

    x0 = np.concatenate(
        [np.concatenate([vector_from_rotation(rec.poses[c][0]), rec.poses[c][1]]) for c in cams]
        + [np.array([rec.points[i] for i in leds]).ravel(), [rec.lens.focal, rec.lens.k1]]
    )

    def unpack(x: NDArray[np.float64]) -> tuple[NDArray[np.float64], NDArray[np.float64], float, float]:
        return x[: 6 * nc].reshape(nc, 6), x[6 * nc : 6 * nc + 3 * nl].reshape(nl, 3), float(x[-2]), float(x[-1])

    def residuals(x: NDArray[np.float64]) -> NDArray[np.float64]:
        cam, P, focal, k1 = unpack(x)
        pc = _rotate(cam[oc, :3], P[ol]) + cam[oc, 3:]
        z = np.where(np.abs(pc[:, 2:3]) < 1e-6, 1e-6, pc[:, 2:3])
        xy = pc[:, :2] / z
        r2 = (xy**2).sum(axis=1, keepdims=True)
        uv = xy * (1 + k1 * r2) * (focal * W)[:, None] + center
        return np.asarray((uv - observed).ravel())

    # Each residual pair depends on one camera, one LED and the shared lens.
    sparsity = lil_matrix((2 * len(rows), len(x0)), dtype=np.int8)
    r = np.arange(len(rows))
    for d in range(6):
        sparsity[2 * r, 6 * oc + d] = 1
        sparsity[2 * r + 1, 6 * oc + d] = 1
    for d in range(3):
        sparsity[2 * r, 6 * nc + 3 * ol + d] = 1
        sparsity[2 * r + 1, 6 * nc + 3 * ol + d] = 1
    sparsity[:, -2:] = 1

    lo = np.full(len(x0), -np.inf)
    hi = np.full(len(x0), np.inf)
    k0 = cam_ix[cams[0]]
    lo[6 * k0 : 6 * k0 + 6] = x0[6 * k0 : 6 * k0 + 6] - 1e-9
    hi[6 * k0 : 6 * k0 + 6] = x0[6 * k0 : 6 * k0 + 6] + 1e-9
    lo[-2], hi[-2] = s.focal_bounds
    lo[-1], hi[-1] = s.k1_bounds
    x0 = np.clip(x0, lo + 1e-12, hi - 1e-12)

    sol = least_squares(
        residuals,
        x0,
        jac_sparsity=sparsity,
        bounds=(lo, hi),
        loss="huber",
        f_scale=s.huber_px,
        x_scale="jac",
        method="trf",
        max_nfev=s.max_ba_evaluations,
    )
    cam, P, focal, k1 = unpack(sol.x)
    for c in cams:
        v = cam[cam_ix[c]]
        rec.poses[c] = (rotation_from_vector(v[:3]), v[3:].copy())
    for i in leds:
        rec.points[i] = P[led_ix[i]].copy()
    rec.lens.focal, rec.lens.k1 = focal, k1
    # RMS of the observations the fit accepts: a few stray ones (a misread the robust loss ignores)
    # would otherwise make a good fit look bad.
    err2 = (sol.fun.reshape(-1, 2) ** 2).sum(axis=1)
    ok = err2 <= (10 * s.huber_px) ** 2
    return float(np.sqrt(err2[ok].mean())) if ok.any() else float(np.sqrt(err2.mean()))
