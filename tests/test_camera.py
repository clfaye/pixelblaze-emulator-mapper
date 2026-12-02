"""Camera model and multi-view geometry helpers."""

import numpy as np
from hypothesis import given, settings
from hypothesis import strategies as st

from pbmapper.simulate import look_at
from pbmapper.solver.camera import (
    Lens,
    camera_center,
    max_ray_angle_deg,
    rotation_from_vector,
    triangulate,
    upright_frame,
    vector_from_rotation,
)


@given(
    st.floats(-0.3, 0.3),
    st.floats(-0.25, 0.25),
    st.floats(0.5, 1.5),
    st.floats(-0.2, 0.2),
)
@settings(max_examples=80, deadline=None)
def test_project_then_normalize_round_trips(x, y, focal, k1):
    lens = Lens(focal, k1)
    pose = (np.eye(3), np.zeros(3))
    X = np.array([[x, y, 1.0]])
    uv = lens.project(pose, X, 1920, 1080)
    xy = lens.normalize(uv, 1920, 1080)
    assert np.allclose(xy[0], [x, y], atol=1e-4)


def test_rotation_vector_round_trip():
    v = np.array([0.3, -0.2, 0.9])
    assert np.allclose(vector_from_rotation(rotation_from_vector(v)), v)


def test_triangulate_recovers_a_point_from_three_views():
    X = np.array([0.2, -0.1, 0.3])
    rays = []
    for cam in ([0, 0, 3.0], [2.0, 0.5, 2.0], [-2.0, 0.2, 2.5]):
        R, t = look_at(np.array(cam), np.zeros(3))
        pc = R @ X + t
        rays.append((R, t, pc[:2] / pc[2]))
    assert np.allclose(triangulate(rays), X, atol=1e-9)


def test_camera_center_and_ray_angle():
    cam = np.array([1.0, 2.0, 3.0])
    R, t = look_at(cam, np.zeros(3))
    assert np.allclose(camera_center((R, t)), cam)
    a = np.array([1.0, 0, 0])
    assert abs(max_ray_angle_deg(np.zeros(3), [a, np.array([0, 1.0, 0])]) - 90) < 1e-9
    assert max_ray_angle_deg(np.zeros(3), [a, 2 * a]) < 1e-6


def test_upright_frame_from_upright_cameras_points_y_up_and_is_not_a_mirror():
    poses = [look_at(np.array([3 * np.sin(a), 1.0, 3 * np.cos(a)]), np.array([0, 1.0, 0])) for a in (0.0, 0.8, -0.6)]
    B = upright_frame(poses)
    assert np.allclose(B @ B.T, np.eye(3), atol=1e-9)
    assert np.linalg.det(B) > 0.99  # a turn, never a mirror
    # World y is up in look_at's convention; the output's y (row 1) points up too, as on the Pixelblaze.
    assert B[1] @ [0, 1, 0] > 0.99
