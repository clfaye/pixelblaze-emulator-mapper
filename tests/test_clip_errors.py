"""The messages people see when a clip can't be used say what went wrong and what to do."""

from pathlib import Path

import cv2
import numpy as np
import pytest

from pbmapper.decode import ClipError, _no_marker
from pbmapper.decode.video import SmallClip, read_small


def test_missing_file(tmp_path: Path) -> None:
    with pytest.raises(ClipError, match="isn't there any more"):
        read_small(tmp_path / "gone.mov", 160)


def test_empty_file(tmp_path: Path) -> None:
    (tmp_path / "empty.mov").write_bytes(b"")
    with pytest.raises(ClipError, match="empty"):
        read_small(tmp_path / "empty.mov", 160)


def test_not_a_video(tmp_path: Path) -> None:
    (tmp_path / "notes.txt").write_text("hello")
    with pytest.raises(ClipError, match="isn't a video"):
        read_small(tmp_path / "notes.txt", 160)


def test_damaged_video(tmp_path: Path) -> None:
    (tmp_path / "broken.mov").write_bytes(b"\0" * 1000)
    with pytest.raises(ClipError, match=r"damaged|can't play"):
        read_small(tmp_path / "broken.mov", 160)


def test_too_short(tmp_path: Path) -> None:
    path = tmp_path / "short.avi"
    w = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 30, (64, 48))
    for _ in range(5):
        w.write(np.zeros((48, 64, 3), np.uint8))
    w.release()
    with pytest.raises(ClipError, match="only 5 frames"):
        read_small(path, 32, stabilize=False)


def _clip(seconds: float, shift: float | None) -> SmallClip:
    ts = np.linspace(0, seconds * 1000, 10)
    smalls = np.zeros((10, 4, 4, 3), np.uint8)
    transforms = None if shift is None else [np.array([[1, 0, shift], [0, 1, 0]], float) for _ in range(10)]
    return SmallClip(ts, smalls, 30.0, transforms)


def test_no_marker_names_the_likely_causes() -> None:
    msg = _no_marker("a.mov", _clip(4, 0.1), 9)
    assert "only 4 seconds" in msg and "camera moved" in msg and "wasn't playing" in msg
    still = _no_marker("a.mov", _clip(12, None), 9)
    assert "seconds long" not in still and "camera moved" not in still and "wasn't playing" in still
