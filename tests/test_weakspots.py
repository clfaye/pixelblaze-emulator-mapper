import numpy as np

from pbmapper.decode import ClipResult
from pbmapper.decode.pixels import Candidate
from pbmapper.solver.result import MapResult, Placement
from pbmapper.weakspots import find_weak_spots, weak_mask, weak_spots

N = 100


def clip(name: str, leds: range) -> ClipResult:
    c = ClipResult(name=name, width=640, height=360, fps=30, loops=2, fit_residual=0.0)
    c.leds = {i: [Candidate(x=20 + 5 * (i % 100), y=200, weight=1, pixels=4)] for i in leds}
    c.preview = np.full((360, 640, 3), 40, np.uint8)
    return c


def result() -> MapResult:
    status = np.full(N, Placement.MEASURED)
    views = np.full(N, 2)
    views[10:20] = 1  # one clip only
    status[40:46] = Placement.INTERPOLATED
    status[46:48] = Placement.GUESSED
    views[46:48] = 0
    views[70:72] = 1  # too few for a picture
    return MapResult(
        n=N,
        mode="3d",
        points=np.zeros((N, 3)),
        status=status,
        views=views,
        clips_used=["a.mov", "b.mov"],
        last_seen=89,
    )


def test_weak_mask_ignores_leds_after_the_last_seen() -> None:
    m = result()
    m.views[95:] = 0
    m.status[95:] = Placement.GUESSED
    w = weak_mask(m)
    assert w[10] and w[45] and not w[30] and not w[95:].any()


def test_clumps_get_their_best_clip() -> None:
    clips = [clip("a.mov", range(30)), clip("b.mov", range(30, 90)), clip("c.mov", range(90))]
    spots = find_weak_spots(clips, result())
    assert [(s.first, s.last) for s in spots] == [(10, 19), (40, 47)]
    first, second = spots
    assert first.clip == "a.mov" and first.one_view == 10 and first.visible == 10
    assert second.clip == "b.mov" and second.filled_in == 6 and second.guessed == 2
    assert "c.mov" not in {s.clip for s in spots}  # not among the clips the map used
    assert first.summary == "Between LEDs 10 and 19: 10 weak (10 found by one clip only (blue))"
    assert second.summary == "Between LEDs 40 and 47: 8 weak (6 filled in (yellow), 2 never seen (red))"
    assert first.file_name == "LEDs_010-019_a.jpg"


def test_pictures_are_drawn_on_the_clip_frame() -> None:
    clips = [clip("a.mov", range(30)), clip("b.mov", range(30, 90))]
    spots = weak_spots(clips, result())
    assert len(spots) == 2
    for s in spots:
        assert s.image is not None and s.image.shape == (360, 640, 3)
        assert s.image.max() > 200  # circles and caption


def test_no_pictures_without_frames() -> None:
    c = clip("a.mov", range(90))
    c.preview = None
    assert find_weak_spots([c], result()) == []
