"""Pixelblaze Emulator Mapper desktop app: the emulator UI in a window, with Python doing the video mapping.

pixelblaze-emulator-mapper [--debug] [--data-dir DIR] [--ui-test CLIPS [--ui-test-pixels N] [--ui-test-report FILE]]
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import threading
from pathlib import Path

from pbmapper import __version__
from pbmapper.bridge import Api
from pbmapper.logs import setup_logging

log = logging.getLogger(__name__)


def ui_path() -> Path:
    """The built UI page, from the source tree or a PyInstaller bundle."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    for p in (base / "ui" / "index.html", base / "pbmapper" / "ui" / "index.html"):
        if p.exists():
            return p
    raise FileNotFoundError("UI not built: run `npm install && npm run build` in web/")


DATA_DIR_NAME = "PixelblazeEmulatorMapper"
OLD_DATA_DIR_NAME = "PixelblazeMapper"  # before the rename to Pixelblaze Emulator Mapper


def default_data_dir() -> Path:
    """The app's folder for the library, maps, logs and window storage.

    Moves the folder over from the app's old name the first time; if that can't be done (an old copy of the app still
    running, say), keeps using the old folder so nothing is lost.
    """
    root = Path(os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), ".local", "share"))
    new, old = root / DATA_DIR_NAME, root / OLD_DATA_DIR_NAME
    if not new.exists() and old.is_dir():
        try:
            old.rename(new)
        except OSError:
            return old
    return new


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        prog="pixelblaze-emulator-mapper", description="Map Pixelblaze LEDs in 3D from phone videos."
    )
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    p.add_argument("--debug", action="store_true", help="verbose logging and the browser dev tools")
    p.add_argument("--data-dir", type=Path, default=None, help="where saved patterns, maps and logs live")
    t = p.add_argument_group("UI test (drives the real window end to end, then quits)")
    t.add_argument("--ui-test", type=Path, metavar="CLIPS", help="folder of .mp4 clips of the scan loop")
    t.add_argument("--ui-test-pixels", type=int, default=None, metavar="N", help="pixel count to set first")
    t.add_argument("--ui-test-report", type=Path, default=None, metavar="FILE", help="write the JSON report here")
    t.add_argument("--ui-test-device", default=None, metavar="ADDRESS", help="also drive this Pixelblaze (changes it!)")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    data_dir: Path = args.data_dir or default_data_dir()
    log_file = setup_logging(data_dir / "logs", debug=args.debug)
    log.info("Pixelblaze Emulator Mapper %s starting (data in %s)", __version__, data_dir)

    import webview

    picker = None
    if args.ui_test:
        clips_dir: Path = args.ui_test
        picker = lambda: sorted(str(p) for p in clips_dir.glob("*.mp4"))  # noqa: E731
    api = Api(video_picker=picker, data_dir=data_dir)
    window = webview.create_window(
        "Pixelblaze Emulator Mapper",
        url=ui_path().as_uri(),
        js_api=api,
        width=1280,
        height=900,
        min_size=(800, 600),
        background_color="#222222",
    )
    assert window is not None
    api.attach(window)
    api.start_mcp()  # the AI connector, when switched on in Settings

    result: dict[str, int] = {"code": 0}
    if args.ui_test:
        from pbmapper.uitest import run_ui_test

        def runner() -> None:
            result["code"] = run_ui_test(
                window, pixels=args.ui_test_pixels, report=args.ui_test_report, device=args.ui_test_device
            )

        window.events.loaded += lambda: threading.Thread(target=runner, daemon=True).start()

    # private_mode=False + storage_path keeps the page's saved patterns and maps between runs.
    webview.start(private_mode=False, storage_path=str(data_dir), debug=args.debug)
    api.stop_mcp()
    api.device_live_stop()  # close the live-view connection properly, so the device frees its slot
    log.info("window closed (log: %s)", log_file)
    return result["code"]


if __name__ == "__main__":
    sys.exit(main())
