"""Logging: a rotating file in the app's data folder, plus the console when there is one."""

from __future__ import annotations

import logging
import logging.handlers
import sys
from collections import deque
from pathlib import Path

_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"
_log_file: Path | None = None


def setup_logging(folder: Path, debug: bool = False) -> Path:
    """Log to ``folder/pbmapper.log`` (1 MB x 3 files). Returns the log file path."""
    global _log_file
    folder.mkdir(parents=True, exist_ok=True)
    _log_file = folder / "pbmapper.log"
    root = logging.getLogger()
    root.setLevel(logging.DEBUG if debug else logging.INFO)
    for h in list(root.handlers):
        root.removeHandler(h)
    fh = logging.handlers.RotatingFileHandler(_log_file, maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    fh.setFormatter(logging.Formatter(_FORMAT))
    root.addHandler(fh)
    if sys.stderr is not None and getattr(sys.stderr, "isatty", lambda: False)():
        ch = logging.StreamHandler()
        ch.setFormatter(logging.Formatter(_FORMAT))
        root.addHandler(ch)
    # pywebview and WebView2 are chatty at INFO.
    logging.getLogger("pywebview").setLevel(logging.WARNING)
    return _log_file


def recent_log_lines(count: int) -> list[str]:
    if _log_file is None or not _log_file.exists():
        return ["(no log file)"]
    with _log_file.open(encoding="utf-8", errors="replace") as f:
        return [line.rstrip("\n") for line in deque(f, maxlen=count)]
