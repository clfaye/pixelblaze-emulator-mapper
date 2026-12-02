"""Steadying hand-held clips: measured movement is undone, a still clip is left alone."""

from __future__ import annotations

import cv2
import numpy as np

from pbmapper.decode.stabilize import Stabilizer, covered, warp
from pbmapper.decode.timing import channel_signal


def scene(w: int = 960, h: int = 540, seed: int = 1) -> np.ndarray:
    rng = np.random.default_rng(seed)
    img = rng.integers(0, 255, (h // 8, w // 8, 3), dtype=np.uint8)
    return np.asarray(cv2.resize(img, (w, h), interpolation=cv2.INTER_CUBIC))


def shifted(img: np.ndarray, dx: float, dy: float) -> np.ndarray:
    m = np.float32([[1, 0, dx], [0, 1, dy]])
    return np.asarray(cv2.warpAffine(img, m, (img.shape[1], img.shape[0]), borderMode=cv2.BORDER_REFLECT))


def test_hand_shake_is_measured_and_undone() -> None:
    base = scene()
    moves = [(0, 0), (6, -3), (14, 5), (-9, 11), (20, -12)]
    st = Stabilizer()
    frames = [shifted(base, dx, dy) for dx, dy in moves]
    for f in frames:
        st.add(f)
    assert st.moving()
    for f, t in zip(frames, st.transforms, strict=True):
        back = warp(f, t)
        inner = (slice(40, -40), slice(40, -40))
        assert np.abs(back[inner].astype(int) - base[inner].astype(int)).mean() < 6


def test_still_clip_is_left_alone() -> None:
    st = Stabilizer()
    base = scene()
    for _ in range(5):
        st.add(base)
    assert not st.moving()


def test_covered_drops_the_edges_that_came_into_view() -> None:
    st = Stabilizer()
    base = scene()
    for dx in (0, 24):
        st.add(shifted(base, dx, 0))
    valid = covered(st.transforms, 160, 90)
    assert valid[:, 80].all()
    assert not valid[:, -1].any()


def test_colour_only_signal_ignores_grey_flicker() -> None:
    # 8 frames: one pixel goes red/green/blue, another (a "branch against the sky") flickers grey
    f = np.zeros((8, 2, 2, 3), np.uint8)
    for k, ch in enumerate([2, 1, 0, 2, 1, 0, 2, 1]):  # BGR; two LED pixels (the signal needs at least 2)
        f[k, 0, :, ch] = 200
    f[::2, 1, 1] = 255
    sig, _ = channel_signal(f, colour_only=True)
    assert sig[0, 0] > sig[0, 1] and sig[0, 0] > sig[0, 2]  # frame 0 is red
    assert sig[1, 1] > sig[1, 0] and sig[1, 1] > sig[1, 2]  # frame 1 green
    assert sig[2, 2] > sig[2, 0] and sig[2, 2] > sig[2, 1]  # frame 2 blue, despite the grey flash
