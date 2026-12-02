"""Whole-device backups: settings, map and saved patterns in one JSON file (never WiFi details)."""

from __future__ import annotations

import base64
import datetime as dt
import logging
from collections.abc import Callable, Iterable
from typing import Any

from pbmapper import __version__
from pbmapper.device.client import DeviceError, Pixelblaze
from pbmapper.device.pbp import decode_pbp
from pbmapper.device.protocol import decode_map
from pbmapper.device.settings import BACKUP_FORMAT, BACKUP_VERSION, writable_subset

log = logging.getLogger(__name__)
Progress = Callable[[float, str], None]
PARTS = ("settings", "map", "patterns")


def make_backup(pb: Pixelblaze, progress: Progress | None = None) -> dict[str, Any]:
    say = progress or (lambda f, m: None)
    say(0.0, "Reading settings")
    settings = pb.settings()
    say(0.05, "Reading the map")
    text = pb.map_text()
    data = pb.map_blob()
    programs = pb.programs()
    patterns = []
    for k, (pid, name) in enumerate(programs):
        say(0.1 + 0.9 * k / max(1, len(programs)), f"Reading {name}")
        patterns.append({"id": pid, "name": name, "file": base64.b64encode(pb.program_file(pid)).decode()})
    say(1.0, "Done")
    return {
        "format": BACKUP_FORMAT,
        "version": BACKUP_VERSION,
        "created": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        "app": f"Pixelblaze Emulator Mapper {__version__}",
        "device": {
            "name": settings.get("name"),
            "chipId": settings.get("chipId"),
            "firmware": settings.get("ver"),
            "boardType": settings.get("boardType"),
        },
        "settings": writable_subset(settings),
        "map": {
            "text": text or "",
            "data": base64.b64encode(data).decode() if data else "",
            "fit": "contain" if settings.get("mapperFit") == 1 else "fill",
        },
        "patterns": patterns,
    }


def check_backup(backup: Any) -> dict[str, Any]:
    """Validate a backup and describe it (what the UI shows before restoring)."""
    if not isinstance(backup, dict) or backup.get("format") != BACKUP_FORMAT:
        raise ValueError("This isn't a Pixelblaze Emulator Mapper device backup.")
    if int(backup.get("version", 0)) > BACKUP_VERSION:
        raise ValueError("This backup was made by a newer version of the app.")
    m = backup.get("map") or {}
    points = 0
    if m.get("data"):
        points = len(decode_map(base64.b64decode(m["data"])))
    return {
        "device": backup.get("device") or {},
        "created": backup.get("created", ""),
        "settings": backup.get("settings") or {},
        "mapPoints": points,
        "patterns": [p["name"] for p in backup.get("patterns") or []],
    }


def restore_backup(
    pb: Pixelblaze, backup: dict[str, Any], parts: Iterable[str], progress: Progress | None = None
) -> dict[str, Any]:
    """Restore the chosen parts onto a device. Patterns are added or replaced, never deleted."""
    check_backup(backup)
    say = progress or (lambda f, m: None)
    parts = set(parts) & set(PARTS)
    done: dict[str, Any] = {}
    target = pb.settings()
    if "settings" in parts:
        values = dict(backup.get("settings") or {})
        same_device = backup.get("device", {}).get("chipId") == target.get("chipId")
        if not same_device:
            values.pop("name", None)  # don't give two controllers the same name
        values.pop("mapperFit", None)  # goes with the map
        say(0.02, "Restoring settings")
        done["settings"] = sorted(pb.set_settings(values))
    m = backup.get("map") or {}
    if "map" in parts and m.get("data"):
        say(0.08, "Restoring the map")
        pb.send_map_data(base64.b64decode(m["data"]), m.get("text") or "", m.get("fit", "fill"))
        done["map"] = True
    if "patterns" in parts:
        patterns = backup.get("patterns") or []
        for k, item in enumerate(patterns):
            say(0.1 + 0.85 * k / max(1, len(patterns)), f"Restoring {item.get('name', '')}")
            blob = base64.b64decode(item["file"])
            decode_pbp(item["id"], blob)  # refuse damaged files before sending
            pb.put_program_file(item["id"], blob)
        on_device = {pid for pid, _ in pb.programs()}
        missing = [p["name"] for p in patterns if p["id"] not in on_device]
        if missing:
            raise DeviceError(f"{len(missing)} pattern(s) didn't save: {', '.join(missing[:5])}")
        done["patterns"] = len(patterns)
    say(1.0, "Done")
    log.info("restored %s onto %s", done, pb.address)
    return done
