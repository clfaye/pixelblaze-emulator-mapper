"""The Python side of the UI, with a fake window (no pywebview needed)."""

import json
import re

import numpy as np
import pytest

from pbmapper.bridge import Api, thumbnail
from pbmapper.decode import Candidate, ClipResult


class FakeWindow:
    def __init__(self):
        self.scripts = []

    def evaluate_js(self, script):
        self.scripts.append(script)

    def create_file_dialog(self, dialog_type=0, directory="", allow_multiple=False, save_filename="", file_types=()):
        return None


def test_progress_messages_are_valid_javascript_even_with_quotes():
    api = Api()
    win = FakeWindow()
    api.attach(win)
    api._progress("clip'1")(0.5, 'Reading "My clip\'s" video\n')
    (script,) = win.scripts
    args = re.fullmatch(r"window\.pbScan && window\.pbScan\.progress\((.*)\)", script).group(1)
    assert json.loads(f"[{args}]") == ["clip'1", 0.5, 'Reading "My clip\'s" video\n']


def test_scan_pattern_comes_from_the_codebook():
    src = Api().scan_pattern(123)
    assert "var N = 123" in src


def test_unreadable_file_is_reported_not_raised(tmp_path):
    bad = tmp_path / "notes.txt"
    bad.write_text("not a video")
    info = Api().decode_clip("x", str(bad), 50)
    assert info["id"] == "x" and info["name"] == "notes.txt" and "error" in info


def test_video_picker_can_be_replaced():
    assert Api(video_picker=lambda: ["a.mp4"]).pick_videos() == ["a.mp4"]


def _clip(n_leds=40):
    rng = np.random.default_rng(0)
    leds = {i: [Candidate(float(x), float(y), 1.0, 3)] for i, (x, y) in enumerate(rng.uniform(50, 600, (n_leds, 2)))}
    return ClipResult("c.mp4", 640, 480, 30.0, 2, 0.01, leds, np.zeros((480, 640, 3), np.uint8))


def test_build_map_uses_clips_read_with_a_larger_pixel_count():
    api = Api()
    api._clips = {"a": (60, _clip())}
    out = api.build_map(["a"], 50, 16.7)
    assert out["mode"] == "2d" and len(out["points"]) == 50 and len(out["status"]) == 50
    json.dumps(out)  # must be serialisable for the page


def test_build_map_refuses_clips_read_with_a_smaller_pixel_count():
    api = Api()
    api._clips = {"a": (30, _clip(30))}
    with pytest.raises(ValueError, match="Import the clips again"):
        api.build_map(["a"], 50, 16.7)


def test_thumbnail_is_a_jpeg_data_url():
    assert thumbnail(_clip()).startswith("data:image/jpeg;base64,")


def test_diagnostics_lists_versions():
    text = Api().diagnostics()
    assert "Pixelblaze Emulator Mapper" in text and "numpy" in text and "Recent log" in text


def test_library_file_round_trip_with_backup(tmp_path):
    api = Api(data_dir=tmp_path)
    assert api.library_load() is None
    one = json.dumps({"version": 2, "patterns": [{"id": "a", "name": "One", "source": "x"}]})
    two = json.dumps({"version": 2, "patterns": []})
    assert api.library_save(one) is True
    assert api.library_load() == one
    assert api.library_save(two) is True  # first save over an existing file keeps a backup
    assert api.library_load() == two
    assert (tmp_path / "library.bak.json").read_text(encoding="utf-8") == one
    assert Api(data_dir=tmp_path).library_load() == two  # survives a restart
    assert not list(tmp_path.glob("*.tmp"))


def test_library_save_refuses_garbage(tmp_path):
    api = Api(data_dir=tmp_path)
    for bad in ("not json", "[]", json.dumps({"version": 1, "patterns": []}), json.dumps({"version": 2})):
        with pytest.raises(ValueError, match="not a library"):
            api.library_save(bad)
    assert not (tmp_path / "library.json").exists()
    assert Api().library_save(json.dumps({"version": 2, "patterns": []})) is False  # no data folder: page keeps it


def test_build_map_gives_weak_spot_pictures(tmp_path):
    api = Api()
    api._clips = {"a": (60, _clip())}
    out = api.build_map(["a"], 60, 16.7)
    assert out["weak"]  # one clip: every LED seen by one clip only
    w = out["weak"][0]
    assert w["clip"] == "c.mp4" and w["count"] >= 5 and w["thumb"].startswith("data:image/jpeg;base64,")
    assert api.weak_spot_image(0).startswith("data:image/jpeg;base64,")
    assert api.weak_spot_image(99) == ""
    assert api.save_weak_spots(str(tmp_path / "spots")) == str(tmp_path / "spots")
    assert len(list((tmp_path / "spots").glob("*.jpg"))) == len(out["weak"])


def test_a_settings_change_forgets_the_last_device_reading(monkeypatch):
    # The routine check may answer from its last reading; after a change it must read the device again, or the
    # Settings tab puts the old pixel count back (seen on firmware 2.29).
    import pbmapper.bridge as bridge

    class Fake:
        def __init__(self, address: str) -> None:
            pass

        def set_settings(self, values):
            return set(values)

        def set_pixel_count(self, n):
            pass

    monkeypatch.setattr(bridge, "Pixelblaze", Fake)
    api = Api()
    api._infos["10.0.0.9"] = (0.0, {"pixelCount": 196})
    api.device_set_settings("10.0.0.9", {"pixelCount": 197})
    assert "10.0.0.9" not in api._infos
    api._infos["10.0.0.9"] = (0.0, {"pixelCount": 197})
    api.device_set_pixels("10.0.0.9", 198)
    assert "10.0.0.9" not in api._infos
