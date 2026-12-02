"""The 3D solver on synthetic observations (LED positions projected straight into each clip)."""

import numpy as np
import pytest

from pbmapper.decode import Candidate, ClipResult
from pbmapper.simulate import look_at, project, tree_points
from pbmapper.solver import Placement, SolverSettings, solve

W, H, F = 1280, 720, 0.8 * 1280


def clip_from(name, pts, cam, rng, noise_px=0.15, reflect=(), hidden_side=True):
    R, t = look_at(np.asarray(cam, float), pts.mean(axis=0))
    uv, z = project(pts, R, t, F, W / 2, H / 2)
    vis = (z > 0) & (uv[:, 0] > 0) & (uv[:, 0] < W) & (uv[:, 1] > 0) & (uv[:, 1] < H)
    if hidden_side:
        radial = pts * [1, 0, 1]
        radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-9)
        to_cam = cam - pts
        vis &= (radial * to_cam).sum(axis=1) > 0
    leds = {}
    for i in np.flatnonzero(vis):
        x, y = uv[i] + rng.normal(0, noise_px, 2)
        cands = [Candidate(float(x), float(y), 100.0, 9)]
        if i in reflect:  # a brighter reflection was taken as the LED
            cands.insert(0, Candidate(float(x) + 40, float(y) + 60, 150.0, 9))
        leds[int(i)] = cands
    return ClipResult(name, W, H, 30.0, 2, 0.01, leds)


def aligned_error(a, b):
    """Distances after the best similarity transform from a onto b."""
    ma, mb = a.mean(0), b.mean(0)
    U, S, Vt = np.linalg.svd((b - mb).T @ (a - ma))
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ D @ Vt
    s = (S * np.diag(D)).sum() / ((a - ma) ** 2).sum()
    return np.linalg.norm((a - ma) @ R.T * s + mb - b, axis=1), R


@pytest.fixture
def tree():
    return tree_points(400, turns=6)


def ring_of_clips(pts, angles, rng, **kw):
    return [
        clip_from(f"c{k}", pts, [3 * np.sin(np.radians(a)), 1.0 + 0.2 * (k % 2), 3 * np.cos(np.radians(a))], rng, **kw)
        for k, a in enumerate(angles)
    ]


def test_3d_map_matches_the_shape(tree):
    rng = np.random.default_rng(1)
    clips = ring_of_clips(tree, (0, 60, 120, 180, 240, 300), rng)
    m = solve(clips, len(tree))
    assert m.mode == "3d" and len(m.clips_used) == 6 and not m.clips_rejected
    ok = m.status == Placement.MEASURED
    assert ok.mean() > 0.9
    err, R = aligned_error(m.points[ok], tree[ok])
    assert np.median(err) < 0.005  # 5 mm on a 1.75 m tree
    assert (R @ [0, 1, 0])[1] > 0.98  # output y is up, as on the Pixelblaze
    assert np.linalg.det(R) > 0.98  # not mirrored
    assert abs(m.focal_px / 1920 - 0.8) < 0.02
    assert np.isfinite(m.points).all()


def test_map_is_scaled_to_the_led_spacing(tree):
    rng = np.random.default_rng(2)
    m = solve(ring_of_clips(tree, (0, 90, 180, 270), rng), len(tree), led_spacing_mm=10.0)
    ok = (m.status[1:] == Placement.MEASURED) & (m.status[:-1] == Placement.MEASURED)
    d = np.linalg.norm(np.diff(m.points, axis=0), axis=1)[ok]
    assert abs(np.median(d) - 10.0) < 0.01


def test_reflections_taken_first_are_corrected(tree):
    rng = np.random.default_rng(3)
    reflect = set(range(0, 400, 7))
    clips = ring_of_clips(tree, (0, 72, 144, 216, 288), rng, reflect=reflect)
    m = solve(clips, len(tree))
    ok = m.status == Placement.MEASURED
    err, _ = aligned_error(m.points[ok], tree[ok])
    assert np.percentile(err, 95) < 0.02


def test_cameras_too_close_together_give_a_flat_map(tree):
    rng = np.random.default_rng(4)
    clips = [clip_from(f"c{k}", tree, [0.01 * k, 1.0, 3.0], rng) for k in range(3)]
    m = solve(clips, len(tree))
    assert m.mode == "2d" and m.points.shape == (400, 2)
    assert len(m.clips_rejected) == 2


def test_single_clip_gives_a_flat_map(tree):
    m = solve([clip_from("only", tree, [0, 1.0, 3.0], np.random.default_rng(5))], len(tree))
    assert m.mode == "2d" and m.clips_used == ["only"]


def test_unusable_clips_are_reported(tree):
    rng = np.random.default_rng(6)
    clips = [*ring_of_clips(tree, (0, 60, 120), rng), ClipResult("empty", W, H, 30.0, 2, 0.01, {})]
    m = solve(clips, len(tree))
    assert m.clips_rejected == {"empty": "too few LEDs found"}
    with pytest.raises(ValueError, match="enough LEDs"):
        solve([ClipResult("empty", W, H, 30.0, 2, 0.01, {})], 10)


def test_strip_shorter_than_pixel_count(tree):
    rng = np.random.default_rng(7)
    m = solve(ring_of_clips(tree[:350], (0, 90, 180, 270), rng), 400)
    assert 340 <= m.last_seen <= 349
    c = m.counts()
    assert c["beyond_last_seen"] == 399 - m.last_seen
    t = m.trimmed(m.last_seen + 1)
    assert t.n == len(t.points) == m.last_seen + 1 and t.counts()["beyond_last_seen"] == 0
    assert len(t.pixelblaze_map()) == t.n


def test_clips_a_quarter_turn_apart_cannot_all_be_placed(tree):
    """Known limit: a clip is located from LEDs already seen from two other spots. With LEDs that face
    outward, clips 90 degrees apart share LEDs only with their neighbors, so some are left out, with advice."""
    rng = np.random.default_rng(9)
    m = solve(ring_of_clips(tree, (0, 90, 180), rng), len(tree))
    assert m.clips_rejected and all("closer together" in why for why in m.clips_rejected.values())


def test_settings_are_used(tree):
    rng = np.random.default_rng(8)
    clips = ring_of_clips(tree, (0, 90, 180, 270), rng)
    with pytest.raises(ValueError, match="enough LEDs"):
        solve(clips, len(tree), settings=SolverSettings(min_leds_per_clip=10_000))
