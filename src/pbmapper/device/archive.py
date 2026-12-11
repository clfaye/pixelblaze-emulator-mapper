"""Firmware 4's backup archives (.pbb), made and restored the way its own web page does.

An archive is JSON: ``{"files": {path: base64 contents}}``, one entry for every file the Pixelblaze lists at
``/list`` (tab-separated name and size per line) except its two web pages. It holds every pattern and setting, never
the WiFi details. Restoring deletes every file on the device except ``/config.json``, writes each file of the archive
back with a POST to ``/edit``, then restarts the device (POST ``/reboot``). Each step is tried three times, as the
page does. The Beautiful Box pattern pack is such an archive.
"""

from __future__ import annotations

import base64
import binascii
import contextlib
import logging
import urllib.parse
from collections.abc import Callable
from typing import Any, TypeVar

from pbmapper.device.client import DeviceError, Pixelblaze

log = logging.getLogger(__name__)

Progress = Callable[[float, str], None]
T = TypeVar("T")
SKIP = {"/index.html.gz", "/recovery.html.gz"}  # the device's own pages: never in an archive
CONFIG = "/config.json"  # every archive has it; restore keeps the device's until it is overwritten


def parse_list(text: str) -> list[tuple[str, int]]:
    """``/list``'s answer -> [(path, size)], without the device's own pages."""
    out = []
    for line in text.split("\n"):
        name, _, size = line.partition("\t")
        if name and name not in SKIP:
            out.append((name, int(size) if size.strip().isdigit() else 0))
    return out


def _retry(fn: Callable[[], T]) -> T:
    err: Exception = DeviceError("no attempt was made")
    for _ in range(3):
        try:
            return fn()
        except DeviceError as e:
            err = e
    raise err


def _reader(pb: Pixelblaze, name: str) -> Callable[[], bytes]:
    return lambda: pb._http(urllib.parse.quote(name))


def _deleter(pb: Pixelblaze, name: str) -> Callable[[], bytes]:
    return lambda: pb._http("/delete?path=" + urllib.parse.quote(name, safe=""))


def _writer(pb: Pixelblaze, name: str, blob: bytes) -> Callable[[], None]:
    return lambda: pb._upload(name, blob)


def list_files(pb: Pixelblaze) -> list[tuple[str, int]]:
    return parse_list(_retry(lambda: pb._http("/list")).decode("utf-8", "replace"))


def make_archive(pb: Pixelblaze, progress: Progress | None = None) -> dict[str, Any]:
    """Read every file into an archive (as firmware 4's "Download backup archive")."""
    say = progress or (lambda f, m: None)
    files = list_files(pb)
    out: dict[str, str] = {}
    for k, (name, size) in enumerate(files):
        say(k / max(1, len(files)), f"Reading {name}")
        data = _retry(_reader(pb, name))
        if size and len(data) != size:
            raise DeviceError(f"{name} is {len(data)} bytes, expected {size}.")
        out[name] = base64.b64encode(data).decode()
    say(1.0, "Complete.")
    return {"files": out}


def check_archive(archive: Any) -> dict[str, Any]:
    """Raise ValueError unless it is a usable archive; returns a summary (files, patterns, bytes)."""
    if not isinstance(archive, dict) or not isinstance(archive.get("files"), dict):
        raise ValueError("Not a backup archive: no files in it.")
    files = archive["files"]
    total = 0
    for name, data in files.items():
        if not isinstance(name, str) or not isinstance(data, str):
            raise ValueError(f"Not a usable backup archive: {name} is not base64.")
        try:
            total += len(base64.b64decode(data, validate=True))
        except binascii.Error as e:
            raise ValueError(f"Not a usable backup archive: {name} is not base64.") from e
    if CONFIG not in files:
        raise ValueError(f"Not a backup archive: no {CONFIG} in it.")
    patterns = sum(1 for n in files if n.startswith(("/x/", "/p/")) and not n.endswith(".c"))
    return {"kind": "pbb", "files": len(files), "patterns": patterns, "bytes": total}


def restore_archive(pb: Pixelblaze, archive: dict[str, Any], progress: Progress | None = None) -> None:
    """Delete everything on the device and write the archive back, then restart it (firmware 4's "Delete everything
    and restore"). WiFi details aren't in an archive, so the device keeps its own."""
    check_archive(archive)
    say = progress or (lambda f, m: None)
    old = list_files(pb)
    new = list(archive["files"].items())
    steps = len(old) + len(new)
    done = 0
    for name, _ in old:
        say(done / steps, f"Deleting {name}")
        done += 1
        if name != CONFIG:
            _retry(_deleter(pb, name))
    for name, data in new:
        say(done / steps, f"Writing {name}")
        done += 1
        blob = base64.b64decode(data)
        _retry(_writer(pb, name, blob))
    say(1.0, "Complete. Restarting…")
    with contextlib.suppress(DeviceError):  # it may restart before answering
        pb._http("/reboot", b"")
    log.info("restored an archive of %d files to %s and restarted it", len(new), pb.address)
