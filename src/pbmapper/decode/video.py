"""Reading clips with OpenCV: a fast small pass for timing, then averaging full-size frames per step."""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from numpy.typing import NDArray

from pbmapper.decode.stabilize import Stabilizer, Transform, covered, warp

Progress = Callable[[float, str], None]


class ClipError(RuntimeError):
    """A clip could not be used; the message is meant for the user."""


IPHONE_TIP = "On iPhone, set Settings > Camera > Formats to 'Most Compatible' and record again."
VIDEO_EXTS = {".mov", ".mp4", ".m4v", ".avi", ".mkv"}
# FourCC codes -> names people may recognise
CODEC_NAMES = {
    "hevc": "HEVC (H.265)",
    "hvc1": "HEVC (H.265)",
    "hev1": "HEVC (H.265)",
    "h265": "HEVC (H.265)",
    "avc1": "H.264",
    "h264": "H.264",
    "mp4v": "MPEG-4",
    "prores": "ProRes",
    "apcn": "ProRes",
    "apch": "ProRes",
    "apcs": "ProRes",
    "ap4h": "ProRes",
    "av01": "AV1",
    "vp09": "VP9",
}


def codec_name(cap: cv2.VideoCapture) -> str:
    """The clip's video format as a name people may recognise ('' if the reader doesn't say)."""
    code = int(cap.get(cv2.CAP_PROP_FOURCC) or 0)
    four = "".join(chr((code >> 8 * i) & 0xFF) for i in range(4)).strip().strip("\x00").lower()
    return CODEC_NAMES.get(four, four.upper() if four.isprintable() and four else "")


def open_video(path: Path) -> cv2.VideoCapture:
    """Open a clip, or raise ClipError saying why not and what to do."""
    if not path.exists():
        raise ClipError(f"{path.name} isn't there any more. It may have been moved or deleted; import it again.")
    if path.stat().st_size == 0:
        raise ClipError(f"{path.name} is empty (0 bytes). Copy it from the phone again.")
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        if path.suffix.lower() not in VIDEO_EXTS:
            raise ClipError(
                f"{path.name} isn't a video this app can read. Import .mov or .mp4 clips straight from the phone."
            )
        raise ClipError(
            f"Couldn't open {path.name}: the file may be damaged or only partly copied, or in a format this "
            f"app can't read. Copy it from the phone again. {IPHONE_TIP}"
        )
    return cap


@dataclass
class SmallClip:
    ts: NDArray[np.float64]  # timestamps in ms
    smalls: NDArray[np.uint8]  # every frame shrunk, (N, h, w, 3) BGR, steadied when the camera moved
    fps: float
    transforms: list[Transform] | None = None  # per frame, back onto the first frame (None: camera still)
    valid: NDArray[np.bool_] | None = None  # pixels of the tiny copies every frame shows (None: all)


def read_small(path: Path, width: int, progress: Progress | None = None, stabilize: bool = True) -> SmallClip:
    """Every frame, shrunk to ``width``; with ``stabilize``, camera movement is measured and undone."""
    cap = open_video(path)
    codec = codec_name(cap)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    ts: list[float] = []
    smalls: list[NDArray[np.uint8]] = []
    steady = Stabilizer() if stabilize else None
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            t = float(cap.get(cv2.CAP_PROP_POS_MSEC))
            if not math.isfinite(t) or (ts and t <= ts[-1]):  # some containers report no or repeated times
                t = len(ts) * 1000.0 / fps if fps > 0 else (ts[-1] + 33.333 if ts else 0.0)
            ts.append(t)
            if steady:
                steady.add(np.asarray(frame, np.uint8))
            h, w = frame.shape[:2]
            small = cv2.resize(frame, (width, max(1, round(h * width / w))), interpolation=cv2.INTER_AREA)
            smalls.append(np.asarray(small, np.uint8))
            if progress and total and len(ts) % 30 == 0:
                progress(0.4 * len(ts) / total, "Reading video")
    finally:
        cap.release()
    if not ts:
        fmt = f" ({codec})" if codec else ""
        tip = IPHONE_TIP if codec.startswith("HEVC") or not codec else "Convert it to H.264 .mp4, or record again."
        raise ClipError(f"{path.name} opened, but this app can't play its video format{fmt}. {tip}")
    if len(ts) < 10:
        raise ClipError(
            f"{path.name} is too short: only {len(ts)} frames. Record about 10 seconds of the scan pattern."
        )
    if fps <= 0:
        fps = 1000.0 * (len(ts) - 1) / max(1e-6, ts[-1] - ts[0])
    clip = SmallClip(np.asarray(ts), np.stack(smalls), fps)
    if steady and steady.moving():
        clip.transforms = steady.transforms
        clip.smalls = np.stack([warp(s, t) for s, t in zip(smalls, steady.transforms, strict=True)])
        h, w = clip.smalls.shape[1:3]
        clip.valid = covered(steady.transforms, w, h)
    return clip


def average_frames(
    path: Path,
    groups: Sequence[Sequence[int]],
    max_width: int,
    n_frames: int,
    progress: Progress | None = None,
    transforms: Sequence[Transform] | None = None,
) -> list[NDArray[np.float32]]:
    """Mean full-size image of each group of frame indices (one group per loop step), each frame first
    moved back onto the first frame when ``transforms`` are given."""
    want = {i: k for k, g in enumerate(groups) for i in g}
    sums: list[NDArray[np.float32] | None] = [None] * len(groups)
    counts = [0] * len(groups)
    cap = open_video(path)
    i = 0
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            k = want.get(i)
            i += 1
            if progress and i % 30 == 0:
                progress(0.4 + 0.4 * i / max(n_frames, 1), "Averaging loop steps")
            if k is None:
                continue
            h, w = frame.shape[:2]
            if w > max_width:
                frame = cv2.resize(frame, (max_width, round(h * max_width / w)), interpolation=cv2.INTER_AREA)
            if transforms is not None:
                frame = warp(np.asarray(frame, np.uint8), transforms[i - 1])
            acc = sums[k]
            if acc is None:
                sums[k] = frame.astype(np.float32)
            else:
                acc += frame
            counts[k] += 1
    finally:
        cap.release()
    out = []
    for acc, c in zip(sums, counts, strict=True):
        if acc is None:
            raise ClipError("Couldn't see every step of the loop. Record a few seconds longer.")
        out.append(np.asarray(acc / c, np.float32))
    return out
