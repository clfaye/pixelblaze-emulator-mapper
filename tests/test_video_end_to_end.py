"""End to end on synthetic phone clips: render video of a 3D tree, decode it, solve the map.

Slow (renders and re-reads video): run with ``pytest -m slow``, or everything with plain ``pytest``.
The window test at the bottom also opens the real app; it runs only with PBMAPPER_UI_TESTS=1.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from pbmapper.codebook import make_codebook
from pbmapper.decode import decode_clip
from pbmapper.loop import layout_for
from pbmapper.simulate import tree_points, write_clip
from pbmapper.solver import Placement, solve

pytestmark = pytest.mark.slow

N = 300


@pytest.fixture(scope="module")
def clip_dir(tmp_path_factory):
    d: Path = tmp_path_factory.mktemp("clips")
    cb = make_codebook(N)
    lay = layout_for(cb)
    pts = tree_points(N, turns=5)
    truth = []
    for k, a in enumerate((0, 60, 120, 180, 240, 300)):
        r = np.radians(a)
        cam = np.array([2.6 * np.sin(r), 1.1 + 0.2 * (k % 2), 2.6 * np.cos(r)])
        truth.append(
            write_clip(
                d / f"clip{k}.mp4",
                cb,
                lay,
                pts,
                cam,
                size=(640, 360),
                seconds=8.5,
                phase_ms=500 * k + 77,
                clock=1 + 0.001 * k,
                seed=k,
            )
        )
    return d, pts, truth


@pytest.fixture(scope="module")
def clips(clip_dir):
    d, pts, truth = clip_dir
    cb = make_codebook(N)
    results = [decode_clip(d / f"clip{k}.mp4", cb, layout_for(cb)) for k in range(6)]
    return pts, truth, results


def test_clip_decode_finds_visible_leds_accurately(clips):
    _, truth, results = clips
    for gt, res in zip(truth, results, strict=True):
        vis = np.flatnonzero(gt["visible"])
        assert not [i for i in res.leds if i >= N]
        found = [i for i in vis if i in res.leds]
        assert len(found) >= 0.7 * len(vis)
        err = np.array([np.hypot(res.leds[i][0].x - gt["uv"][i, 0], res.leds[i][0].y - gt["uv"][i, 1]) for i in found])
        assert np.median(err) < 0.5
        false = [i for i in res.leds if not gt["visible"][i]]
        assert len(false) <= 3


@pytest.mark.parametrize("clock", [0.975, 1.0, 1.025])
def test_loop_fit_handles_a_controller_clock_a_few_percent_off(tmp_path, clock):
    cb = make_codebook(N)
    lay = layout_for(cb)
    pts = tree_points(N, turns=5)
    p = tmp_path / "clip.mp4"
    gt = write_clip(p, cb, lay, pts, np.array([0.0, 1.1, 2.6]), size=(480, 270), seconds=9.0, clock=clock)
    res = decode_clip(p, cb, lay)
    vis = np.flatnonzero(gt["visible"])
    assert len([i for i in vis if i in res.leds]) >= 0.6 * len(vis)


def _aligned_error(a, b):
    ma, mb = a.mean(0), b.mean(0)
    U, S, Vt = np.linalg.svd((b - mb).T @ (a - ma))
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ D @ Vt
    s = (S * np.diag(D)).sum() / ((a - ma) ** 2).sum()
    return np.linalg.norm((a - ma) @ R.T * s + mb - b, axis=1), R


def test_3d_map_from_six_clips(clips):
    pts, _, results = clips
    m = solve(results, N)
    assert m.mode == "3d" and len(m.clips_used) == 6
    assert m.counts()["measured"] >= 0.85 * N
    ok = m.status == Placement.MEASURED
    err, R = _aligned_error(m.points[ok], pts[ok])
    assert np.median(err) < 0.006  # 6 mm on a 1.75 m tree
    assert (R @ [0, 1, 0])[1] > 0.98  # output y points up, as on the Pixelblaze
    assert np.linalg.det(R) > 0.98  # and the map isn't mirrored
    assert np.isfinite(m.points).all() and len(m.pixelblaze_map()) == N
    assert m.rms_px < 1.5


def test_single_clip_gives_2d_map(clips):
    _, truth, results = clips
    m = solve(results[:1], N)
    assert m.mode == "2d" and m.points.shape == (N, 2)
    ok = m.status == Placement.MEASURED
    uv = truth[0]["uv"][ok]
    a = m.points[ok] - m.points[ok].mean(0)  # same shape up to scale and shift
    b = uv - uv.mean(0)
    s = (a * b).sum() / (a * a).sum()
    assert np.median(np.linalg.norm(a * s - b, axis=1)) < 0.6


@pytest.mark.skipif(os.environ.get("PBMAPPER_UI_TESTS") != "1", reason="opens a window; set PBMAPPER_UI_TESTS=1")
def test_app_window_maps_the_clips(clip_dir, tmp_path):
    """Drives the real window: import every clip, build the map, show coverage (see pbmapper.uitest)."""
    d, _, _ = clip_dir
    report = tmp_path / "report.json"
    cmd = [sys.executable, "-m", "pbmapper", "--ui-test", str(d), "--ui-test-pixels", str(N)]
    cmd += ["--ui-test-report", str(report), "--data-dir", str(tmp_path / "data")]
    proc = subprocess.run(cmd, timeout=600, check=False)
    result = json.loads(report.read_text(encoding="utf-8"))
    failed = [c for c in result["checks"] if not c["ok"]]
    assert proc.returncode == 0 and not failed, failed
