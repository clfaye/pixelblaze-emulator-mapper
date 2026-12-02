"""The app's data folder, including the move from the app's old name."""

from pathlib import Path

import pytest

from pbmapper.app import DATA_DIR_NAME, OLD_DATA_DIR_NAME, default_data_dir


def test_fresh_install_uses_the_new_folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    assert default_data_dir() == tmp_path / DATA_DIR_NAME


def test_old_folder_is_moved_over_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    old = tmp_path / OLD_DATA_DIR_NAME
    old.mkdir()
    (old / "library.json").write_text("[]")
    d = default_data_dir()
    assert d == tmp_path / DATA_DIR_NAME
    assert (d / "library.json").read_text() == "[]" and not old.exists()


def test_new_folder_wins_when_both_exist(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    (tmp_path / OLD_DATA_DIR_NAME).mkdir()
    (tmp_path / DATA_DIR_NAME).mkdir()
    assert default_data_dir() == tmp_path / DATA_DIR_NAME
    assert (tmp_path / OLD_DATA_DIR_NAME).exists()


def test_old_folder_kept_when_it_cannot_be_moved(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    (tmp_path / OLD_DATA_DIR_NAME).mkdir()

    def refuse(self: Path, target: Path) -> Path:
        raise PermissionError("in use")

    monkeypatch.setattr(Path, "rename", refuse)
    assert default_data_dir() == tmp_path / OLD_DATA_DIR_NAME
