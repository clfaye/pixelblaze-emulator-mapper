"""The Python side of the UI: methods the page calls as ``window.pywebview.api.<name>(...)``.

pywebview runs each call on a worker thread and returns the value to JavaScript as a Promise, so
everything here must be thread-safe and return JSON-serialisable data. Raised exceptions become
rejected Promises whose message the UI shows, so messages are written for users.
"""

from __future__ import annotations

import base64
import contextlib
import json
import logging
import os
import platform
import re
import shutil
import sys
import threading
import time
import uuid
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, Protocol, TypedDict

import cv2

from pbmapper import __version__, credentials, docs, online
from pbmapper.audio import LoopbackListener
from pbmapper.codebook import make_codebook
from pbmapper.decode import ClipError, ClipResult, decode_clip
from pbmapper.device import DeviceError, DeviceInfo, Pixelblaze, discover
from pbmapper.device import client as device_client
from pbmapper.device.archive import check_archive, make_archive, restore_archive
from pbmapper.device.backup import check_backup, make_backup, pattern_sources, restore_backup
from pbmapper.device.live import LiveView
from pbmapper.device.protocol import decode_map
from pbmapper.device.settings import NEEDS_RESTART, WRITABLE
from pbmapper.inputs import InputListener, send_test_osc
from pbmapper.logs import recent_log_lines
from pbmapper.loop import layout_for, pattern_source
from pbmapper.mcp import CONFIG_FILE as MCP_CONFIG_FILE
from pbmapper.mcp import McpConfig, McpServer, new_token
from pbmapper.solver import solve
from pbmapper.weakspots import WeakSpot, weak_spots

log = logging.getLogger(__name__)
LIBRARY_FILE = "library.json"
LIBRARY_BACKUP = "library.bak.json"

VIDEO_TYPES = ("Videos (*.mov;*.mp4;*.m4v;*.avi;*.mkv)", "All files (*.*)")


class Window(Protocol):
    """The parts of ``webview.Window`` the bridge uses (lets tests pass a fake)."""

    def evaluate_js(self, script: str) -> Any: ...
    def run_js(self, script: str) -> Any: ...
    def create_file_dialog(
        self,
        dialog_type: int = ...,
        directory: str = ...,
        allow_multiple: bool = ...,
        save_filename: str = ...,
        file_types: Sequence[str] = ...,
    ) -> Sequence[str] | None: ...


class ClipInfo(TypedDict, total=False):
    id: str
    name: str
    found: int
    loops: int
    thumb: str
    error: str


class MapInfo(TypedDict):
    mode: str
    points: list[list[float]]
    status: list[int]
    views: list[int]
    counts: dict[str, int]
    last_seen: int
    clips_used: list[str]
    clips_rejected: dict[str, str]
    rms_px: float
    weak: list[WeakInfo]


class WeakInfo(TypedDict):
    summary: str
    one_view: int  # found by one clip only (blue)
    filled_in: int  # filled in (yellow)
    guessed: int  # never seen (red)
    first: int
    last: int
    count: int
    clip: str
    visible: int
    thumb: str


def thumbnail(clip: ClipResult, width: int = 320) -> str:
    """A small JPEG (data URL) of the clip with every found LED marked."""
    img = clip.preview
    if img is None:
        return ""
    h, w = img.shape[:2]
    s = width / w
    small = cv2.resize(img, (width, max(1, round(h * s))), interpolation=cv2.INTER_AREA)
    small = cv2.convertScaleAbs(small, alpha=0.6)
    for cands in clip.leds.values():
        c = cands[0]
        cv2.circle(small, (round(c.x * s), round(c.y * s)), 2, (80, 255, 80), -1, cv2.LINE_AA)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode() if ok else ""


def _jpeg_url(img: Any, width: int | None = None, quality: int = 85) -> str:
    if width is not None and img.shape[1] > width:
        h, w = img.shape[:2]
        img = cv2.resize(img, (width, max(1, round(h * width / w))), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode() if ok else ""


def _jpeg_from_data_url(url: str) -> bytes:
    if not url.startswith("data:image/jpeg;base64,"):
        return b""
    try:
        return base64.b64decode(url.split(",", 1)[1])
    except ValueError:
        return b""


def _blank_preview() -> bytes:
    """A black 100 x 150 JPEG, the size of the device's own previews (used when a pattern has none)."""
    import numpy as np

    ok, buf = cv2.imencode(".jpg", np.zeros((150, 100, 3), np.uint8))
    return buf.tobytes() if ok else b""


MAP_CHECK_WAITS = (0.0, 0.5, 1.0, 1.5)  # seconds before each read-back of a sent map (3 s in all)


def _timed_out(e: DeviceError) -> bool:
    """Did the device simply not answer in time (worth asking again), rather than refuse or answer wrongly?"""
    return isinstance(e.__cause__, TimeoutError) or "timed out" in str(e).lower()


def _supported(address: str, older_too: bool = False) -> DeviceInfo:
    """The device, if this app can do the job on its firmware: 3.5+, or with ``older_too`` also 2.x (compiling,
    saving patterns and maps work there; restoring a whole-device backup doesn't)."""
    info = Pixelblaze(address).info()
    if not info.supported and not (older_too and info.level == "basic"):
        need = "2.0" if older_too else "3.5"
        raise DeviceError(
            f"{info.name} runs firmware {info.firmware}; this needs firmware {need} or later. "
            "You can still copy the scan pattern and the map in by hand."
        )
    return info


class Api:
    """Bridge object handed to pywebview as ``js_api``.

    Only public methods are exposed to the page; attributes starting with ``_`` are not
    (pywebview would otherwise try to serialise the window object itself).
    """

    def __init__(
        self, video_picker: Callable[[], list[str] | None] | None = None, data_dir: Path | None = None
    ) -> None:
        self._window: Window | None = None
        self._data_dir = data_dir  # where the library file lives (None: the page keeps it itself)
        self._library_backed_up = False
        self._audio: LoopbackListener | None = None  # started when the page asks
        self._inputs: InputListener | None = None  # OSC and DMX for the Inputs tab, when switched on
        self._live: LiveView | None = None  # the connected Pixelblaze's live LED colours
        self._clips: dict[str, tuple[int, ClipResult]] = {}  # clip id -> (pixel count read with, result)
        self._weak: list[WeakSpot] = []  # weak-spot pictures of the last map built
        self._lock = threading.Lock()
        self._video_picker = video_picker  # replaces the file dialog (UI tests)
        self._compilers: dict[str, str] = {}  # "address|firmware" -> device compiler JavaScript
        self._infos: dict[str, tuple[float, dict[str, Any]]] = {}  # address -> (when, device_info answer)
        self._maps: dict[str, tuple[float, dict[str, Any]]] = {}  # address -> (when, device_map answer)
        self._map_lock = threading.Lock()
        self._backup: dict[str, Any] | None = None  # the backup file opened for restoring
        self._archive: dict[str, Any] | None = None  # the firmware 4 archive (.pbb) opened for restoring
        # The AI connector (MCP): its settings, server, and tool calls waiting for the page's answer.
        self._mcp_config = McpConfig(data_dir / MCP_CONFIG_FILE if data_dir else None)
        self._mcp: McpServer | None = None
        self._mcp_error = ""
        self._mcp_pending: dict[str, tuple[threading.Event, list[str]]] = {}

    def attach(self, window: Window) -> None:
        self._window = window

    # -- scan pattern ---------------------------------------------------------------------
    def scan_pattern(self, n: int) -> str:
        return pattern_source(int(n))

    # -- files ----------------------------------------------------------------------------
    def pick_videos(self) -> list[str] | None:
        if self._video_picker is not None:
            return self._video_picker()
        import webview

        assert self._window is not None
        res = self._window.create_file_dialog(webview.OPEN_DIALOG, allow_multiple=True, file_types=VIDEO_TYPES)
        return list(res) if res else None

    def save_text(self, default_name: str, text: str) -> str | None:
        import webview

        assert self._window is not None
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=default_name)
        if not res:
            return None
        path = res if isinstance(res, str) else res[0]
        Path(path).write_text(text, encoding="utf-8")
        log.info("saved %s", path)
        return path

    # -- decoding -------------------------------------------------------------------------
    def _progress(self, clip_id: str) -> Callable[[float, str], None]:
        def report(frac: float, msg: str) -> None:
            if self._window is not None:
                args = ", ".join(json.dumps(v) for v in (clip_id, round(frac, 3), msg))
                self._window.evaluate_js(f"window.pbScan && window.pbScan.progress({args})")

        return report

    def _build_progress(self, frac: float, msg: str) -> None:
        if self._window is not None:
            args = ", ".join(json.dumps(v) for v in (round(frac, 3), msg))
            self._window.evaluate_js(f"window.pbScan && window.pbScan.building && window.pbScan.building({args})")

    def decode_clip(self, clip_id: str, path: str, n: int) -> ClipInfo:
        n = int(n)
        name = Path(path).name
        cb = make_codebook(n)
        t0 = time.perf_counter()
        try:
            res = decode_clip(path, cb, layout_for(cb), progress=self._progress(clip_id))
        except ClipError as e:
            log.warning("clip %s not usable: %s", name, e)
            return {"id": clip_id, "name": name, "error": str(e)}
        except Exception as e:  # unreadable or unexpected file: report it, keep the app running
            log.exception("decoding %s failed", name)
            return {
                "id": clip_id,
                "name": name,
                "error": f"Couldn't read this video ({e}). Settings > Copy diagnostics has details.",
            }
        log.info("decoded %s: %d LEDs, %d loops, %.1f s", name, res.found, res.loops, time.perf_counter() - t0)
        with self._lock:
            self._clips[clip_id] = (n, res)
        return {"id": clip_id, "name": res.name, "found": res.found, "loops": res.loops, "thumb": thumbnail(res)}

    def forget_clip(self, clip_id: str) -> None:
        with self._lock:
            self._clips.pop(clip_id, None)

    # -- solving --------------------------------------------------------------------------
    def build_map(self, ids: list[str], n: int, spacing_mm: float) -> MapInfo:
        n = int(n)
        with self._lock:
            chosen = [self._clips[i] for i in ids if i in self._clips]
        # Clips read with a larger pixel count still work after lowering it (e.g. trimming to the
        # real count): solve at the count they were read with, then keep the first n LEDs.
        read_n = {cn for cn, _ in chosen}
        if not chosen or len(read_n) > 1 or min(read_n) < n:
            raise ValueError("Import the clips again: the pixel count changed since they were read.")
        cn = read_n.pop()
        t0 = time.perf_counter()
        try:
            m = solve([r for _, r in chosen], cn, led_spacing_mm=float(spacing_mm), progress=self._build_progress)
        except Exception:
            log.exception("solving %d clips failed", len(chosen))
            raise
        if n < cn:
            m = m.trimmed(n)
        self._build_progress(0.98, "Drawing the weak-spot pictures")
        try:
            spots = weak_spots([r for _, r in chosen], m)
        except Exception:  # the pictures are a help, not the map: never lose a map over them
            log.exception("drawing weak-spot pictures failed")
            spots = []
        with self._lock:
            self._weak = spots
        log.info(
            "built %s map from %d clips: %s, rms %.2f px, %.1f s",
            m.mode,
            len(chosen),
            m.counts(),
            m.rms_px,
            time.perf_counter() - t0,
        )
        return {
            "mode": m.mode,
            "points": m.pixelblaze_map(),
            "status": m.status.astype(int).tolist(),
            "views": m.views.astype(int).tolist(),
            "counts": m.counts(),
            "last_seen": m.last_seen,
            "clips_used": m.clips_used,
            "clips_rejected": m.clips_rejected,
            "rms_px": float(m.rms_px),
            "weak": [
                {
                    "summary": w.summary,
                    "one_view": w.one_view,
                    "filled_in": w.filled_in,
                    "guessed": w.guessed,
                    "first": w.first,
                    "last": w.last,
                    "count": len(w.leds),
                    "clip": w.clip,
                    "visible": w.visible,
                    "thumb": _jpeg_url(w.image, 320, 75) if w.image is not None else "",
                }
                for w in spots
            ],
        }

    def weak_spot_image(self, k: int) -> str:
        """Weak-spot picture ``k`` of the last map, as a JPEG data URL (up to 1920 wide)."""
        with self._lock:
            spots = self._weak
        k = int(k)
        if not 0 <= k < len(spots) or spots[k].image is None:
            return ""
        return _jpeg_url(spots[k].image, 1920, 88)

    def save_weak_spots(self, folder: str | None = None) -> str | None:
        """Write the last map's weak-spot pictures as JPEGs into a folder the user picks; returns it."""
        with self._lock:
            spots = list(self._weak)
        if not spots:
            return None
        if folder is None:
            import webview

            assert self._window is not None
            res = self._window.create_file_dialog(webview.FOLDER_DIALOG)
            if not res:
                return None
            folder = res if isinstance(res, str) else res[0]
        out = Path(folder)
        out.mkdir(parents=True, exist_ok=True)
        for k, w in enumerate(spots, 1):
            if w.image is not None:
                cv2.imwrite(str(out / f"{k:02d}_{w.file_name}"), w.image, [cv2.IMWRITE_JPEG_QUALITY, 88])
        log.info("saved %d weak-spot pictures to %s", len(spots), out)
        return str(out)

    # -- the Pixelblaze -------------------------------------------------------------------
    def device_find(self) -> list[dict[str, Any]]:
        """Pixelblazes on the local network, with their settings."""
        found = discover()
        out: list[dict[str, Any]] = []
        lock = threading.Lock()

        def probe(addr: str) -> None:
            try:
                try:
                    info = Pixelblaze(addr).info().as_dict()
                except DeviceError as e:
                    if not _timed_out(e):
                        raise
                    # A busy unit sometimes misses one answer and replies quickly to the next: ask once more.
                    log.info("%s didn't answer in time; asking once more", addr)
                    info = Pixelblaze(addr).info().as_dict()
            except DeviceError as e:
                log.info("found %s but couldn't read it: %s", addr, e)
                # Still listed (a Pixelblaze announced itself there), with why it can't be used.
                info = {
                    "address": addr,
                    "name": "Pixelblaze",
                    "pixelCount": 0,
                    "firmware": "?",
                    "activeProgramId": None,
                    "activeProgramName": None,
                    "supported": False,
                    "level": "none",
                    "chipId": "",
                    "mapFit": "fill",
                    "error": str(e),
                }
            with lock:
                out.append(info)

        threads = [threading.Thread(target=probe, args=(a,)) for a in found]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        log.info("found Pixelblazes: %s", [d["address"] for d in out])
        return sorted(out, key=lambda d: str(d["name"]))

    def device_info(self, address: str, check: bool = False) -> dict[str, Any]:
        """What the device is and plays. ``check``: a routine check, which a running request (proof the
        device is there) answers from the last reading instead of adding a conversation."""
        last = self._infos.get(address)
        if check and last and device_client.busy() and time.monotonic() - last[0] < 60:
            return last[1]
        # An older device (one connection at a time): a live view showing its LEDs proves it's there, so check
        # once a minute instead of every 15 s (each check makes the live view let go for a moment).
        live = self._live is not None and self._live.running and self._live.address == address
        if check and last and live and address in device_client.SINGLE_SLOT and time.monotonic() - last[0] < 60:
            return last[1]
        info = Pixelblaze(address).info().as_dict()
        self._infos[address] = (time.monotonic(), info)
        return info

    def device_compiler(self, address: str) -> str:
        """The device's own pattern compiler (JavaScript), cached per device and firmware."""
        info = _supported(address, older_too=True)
        key = f"{address}|{info.firmware}"
        with self._lock:
            cached = self._compilers.get(key)
        if cached is None:
            cached = Pixelblaze(address).compiler_env()
            with self._lock:
                self._compilers[key] = cached
            log.info("loaded the compiler of %s (firmware %s)", address, info.firmware)
        return cached

    def device_run(self, address: str, bytecode: list[int], name: str) -> str:
        """Play compiled bytecode without saving it on the device. Returns its program id."""
        pid = Pixelblaze(address).run_bytecode(bytes(bytecode), name)
        log.info("playing %r on %s (%d bytes)", name, address, len(bytecode))
        return pid

    def device_play(self, address: str, program_id: str) -> None:
        Pixelblaze(address).play(program_id)
        self._note_active(address, program_id)

    def _note_active(self, address: str, program_id: str | None, name: str | None = None) -> None:
        """What plays now, learned from a command's answer or the device's announcement: the routine 15-second
        check (which may answer from its last reading, see device_info) reports this from now on."""
        last = self._infos.get(address)
        if last is None or not program_id:
            return
        info = last[1]
        if info.get("activeProgramId") != program_id or name is not None:
            self._infos[address] = (last[0], {**info, "activeProgramId": program_id, "activeProgramName": name})

    def device_set_pixels(self, address: str, n: int) -> None:
        Pixelblaze(address).set_pixel_count(int(n))
        self._infos.pop(address, None)  # the next check reads the new count, not the last reading
        log.info("set %s to %d pixels", address, int(n))

    def device_send_map(self, address: str, points: list[list[float]], mode: str, text: str) -> int:
        """Install the map on the device. Returns how many points it now holds (read back)."""
        info = _supported(address, older_too=True)
        pb = Pixelblaze(address)
        self._maps.pop(address, None)
        if info.supported:
            sent = pb.send_map(points, text, "contain" if mode == "contain" else "fill")
        else:  # firmware 2.x: its older format, always Fill
            sent = pb.send_map_v1(points, text)
        # Read it back to check. Straight after saving, the device can still serve the old file or not answer (a
        # weak link): ask a few times before saying it wasn't kept, and don't claim that when it never answered.
        back: bytes | None = None
        for wait in MAP_CHECK_WAITS:
            time.sleep(wait)
            back = pb.map_blob()
            if back == sent:
                break
        if back is None:
            log.warning("sent a %d-point map to %s; couldn't read it back to check", len(points), address)
            raise DeviceError(
                "The map was sent, but the Pixelblaze didn't answer when asked for it back, so it couldn't be checked."
                " Its Mapper tab shows whether it arrived; send it again if not."
            )
        if back != sent:
            raise DeviceError("The Pixelblaze didn't keep the map. Try sending it again.")
        log.info("sent a %d-point map to %s", len(points), address)
        return len(points)

    def device_patterns(self, address: str) -> list[dict[str, str]]:
        """The device's saved patterns, by name."""
        return [{"id": i, "name": n} for i, n in sorted(Pixelblaze(address).programs(), key=lambda x: x[1].lower())]

    def device_pattern(self, address: str, program_id: str) -> dict[str, str]:
        """One saved pattern from the device: name, source and preview (a JPEG data URL). Also kept on disk."""
        sp = Pixelblaze(address).pattern(program_id)
        preview = "data:image/jpeg;base64," + base64.b64encode(sp.preview_jpeg).decode() if sp.preview_jpeg else ""
        got = {"id": sp.id, "name": sp.name, "source": sp.source, "preview": preview}
        if (path := self._pattern_cache(address, program_id)) is not None:
            with contextlib.suppress(OSError):
                path.parent.mkdir(parents=True, exist_ok=True)
                tmp = path.with_suffix(".tmp")
                tmp.write_text(json.dumps(got), encoding="utf-8")
                os.replace(tmp, path)
        return got

    def device_patterns_cached(self, address: str, ids: list[str]) -> dict[str, dict[str, str]]:
        """Saved patterns of this device kept on disk from earlier downloads (by id), so start-up needn't
        download every preview again; the page re-checks them slowly in the background."""
        out: dict[str, dict[str, str]] = {}
        for pid in ids:
            path = self._pattern_cache(address, pid)
            if path is None or not path.exists():
                continue
            with contextlib.suppress(OSError, ValueError):
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict) and data.get("id") == pid:
                    out[pid] = data
        return out

    def _pattern_cache(self, address: str, program_id: str) -> Path | None:
        """Where a device pattern is kept on disk (per device address), or None without a data folder."""
        if self._data_dir is None or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", program_id):
            return None
        return self._data_dir / "device-patterns" / re.sub(r"[^A-Za-z0-9.-]", "_", address) / f"{program_id}.json"

    def _forget_pattern(self, address: str, program_id: str | None) -> None:
        if program_id and (path := self._pattern_cache(address, program_id)) is not None:
            with contextlib.suppress(OSError):
                path.unlink(missing_ok=True)

    def device_save_pattern(
        self, address: str, name: str, source: str, bytecode: list[int], preview: str, program_id: str | None
    ) -> str:
        """Save a pattern on the device (replacing ``program_id`` if given). Returns its id."""
        _supported(address, older_too=True)
        jpeg = _jpeg_from_data_url(preview) or _blank_preview()
        self._forget_pattern(address, program_id)
        pid = Pixelblaze(address).save_pattern(name, source, jpeg, bytes(bytecode), program_id or None)
        self._forget_pattern(address, pid)
        log.info("saved %r on %s as %s", name, address, pid)
        return pid

    def device_delete_pattern(self, address: str, program_id: str) -> None:
        Pixelblaze(address).delete_pattern(program_id)
        self._forget_pattern(address, program_id)
        log.info("deleted %s on %s", program_id, address)

    def device_controls(self, address: str, program_id: str) -> dict[str, Any]:
        """A saved pattern's control values on the device ({} when never changed)."""
        return Pixelblaze(address).controls(program_id)

    def device_set_controls(self, address: str, program_id: str, values: dict[str, Any]) -> dict[str, Any]:
        """Store a saved pattern's control values on the device; returns them as read back."""
        pb = Pixelblaze(address)
        pb.set_controls(program_id, values)
        log.info("set %d control(s) of %s on %s", len(values), program_id, address)
        return pb.controls(program_id)

    def device_playlist(self, address: str) -> dict[str, Any]:
        """The device's playlist with its sequencer state (see ``Pixelblaze.playlist``)."""
        result = Pixelblaze(address).playlist()
        self._note_active(address, result.get("activeProgramId"))
        return result

    def device_set_playlist(
        self, address: str, items: list[dict[str, Any]], position: int | None = None
    ) -> dict[str, Any]:
        """Replace the device's playlist, keeping what plays (see ``Pixelblaze.set_playlist``)."""
        result = Pixelblaze(address).set_playlist(items, position)
        log.info("set the playlist on %s (%d entries)", address, len(result["items"]))
        self._note_active(address, result.get("activeProgramId"))
        return result

    def device_playlist_position(self, address: str, position: int) -> dict[str, Any]:
        """Jump to a playlist entry; the device plays it straight away."""
        result = Pixelblaze(address).set_playlist_position(position)
        self._note_active(address, result.get("activeProgramId"))
        return result

    def device_map(self, address: str) -> dict[str, Any]:
        """The device's map: its source text (as its Mapper shows it), size, dimensions and Fill/Contain.
        Read once for everything that asks within half a minute (the live view and the Mapper tab both do)."""
        with self._map_lock:  # two asking at once (live view, Mapper tab): the second waits for the first's answer
            last = self._maps.get(address)
            if last and time.monotonic() - last[0] < 30:
                return last[1]
            got = self._read_device_map(address)
            self._maps[address] = (time.monotonic(), got)
            return got

    def _read_device_map(self, address: str) -> dict[str, Any]:
        pb = Pixelblaze(address)
        info = pb.info()
        blob = pb.map_blob()
        points = decode_map(blob) if blob else []
        return {
            "text": pb.map_text() or "",
            "count": len(points),
            "dims": len(points[0]) if points else 0,
            "fit": info.map_fit,
            # Normalized 0..1 points, for a device whose map text is missing.
            "points": [[v / 65535 for v in pt] for pt in points] if points else [],
        }

    def device_settings(self, address: str) -> dict[str, Any]:
        """All settings, which ones the app may change, and which need a restart."""
        return {
            "values": Pixelblaze(address).settings(),
            "writable": sorted(WRITABLE),
            "needsRestart": sorted(NEEDS_RESTART),
        }

    def device_set_settings(self, address: str, values: dict[str, Any]) -> list[str]:
        try:
            sent = Pixelblaze(address).set_settings(values)
        except ValueError as e:
            raise DeviceError(str(e)) from e
        # The routine check may answer from its last reading (device_info); after a change it must read again, or the
        # Settings tab puts the old pixel count or name back (seen on firmware 2.29 with the live view open).
        self._infos.pop(address, None)
        log.info("changed %s on %s", sorted(sent), address)
        return sorted(sent)

    def device_wifi_status(self, address: str) -> dict[str, Any]:
        return Pixelblaze(address).wifi_status()

    def device_wifi(
        self,
        address: str,
        mode: str,
        ssid: str,
        passphrase: str,
        remember: bool = False,
        use_saved: bool = False,
        discover: bool = True,
    ) -> None:
        """Switch the device's WiFi. It leaves this network at once. The password is never logged; ``remember``
        keeps it in Windows Credential Manager, and ``use_saved`` sends the one kept there (the page never sees it).
        ``discover`` is the WiFi form's "Enable discovery service" box (sent with every mode, as the device page
        does)."""
        Pixelblaze(address).info()  # it's there (any firmware: its WiFi page is the same)
        if use_saved and not passphrase:
            passphrase = credentials.load(ssid) or ""
            if not passphrase:
                raise DeviceError(f'No password is saved for "{ssid}" on this PC; type it in.')
        Pixelblaze(address).wifi_save(mode, ssid, passphrase, bool(discover))
        if remember and passphrase and mode.upper() == "CLIENT":
            try:
                credentials.save(ssid, passphrase)
            except OSError as e:
                log.warning("couldn't save the WiFi password in Credential Manager: %s", e)
        log.info("asked %s to switch WiFi to %s %r", address, mode, ssid)

    def wifi_saved(self, ssid: str) -> dict[str, bool]:
        """Whether a password is remembered for ``ssid`` on this PC (never the password itself)."""
        return {"available": credentials.available(), "saved": bool(ssid) and credentials.has(ssid)}

    def wifi_forget(self, ssid: str) -> None:
        credentials.forget(ssid)

    def device_wifi_scan(self, address: str) -> list[dict[str, Any]]:
        """Networks the Pixelblaze can see, strongest first (ssid, rssi, secure)."""
        return Pixelblaze(address).wifi_scan()

    def device_controls_model(self, address: str) -> dict[str, Any]:
        """Firmware 4's Controls tab as an editable model (device/inputs.py ``model``)."""
        return Pixelblaze(address).controls_model()

    def device_set_controls_config(self, address: str, parts: dict[str, Any]) -> list[str]:
        """Save parts of the Controls model (placements, remotes, routes, inputs), as firmware 4's page does."""
        sent = Pixelblaze(address).set_controls_config(parts)
        log.info("saved controls (%s) on %s", ", ".join(sent), address)
        return sent

    def device_controls_config(self, address: str) -> dict[str, Any]:
        """Firmware 4's Controls tab configuration, read only (device/inputs.py)."""
        return Pixelblaze(address).controls_config()

    def device_expander(self, address: str) -> list[dict[str, Any]]:
        return Pixelblaze(address).expander()

    def device_set_expander(self, address: str, channels: list[dict[str, Any]]) -> list[dict[str, Any]]:
        try:
            clean = Pixelblaze(address).set_expander(channels)
        except ValueError as e:
            raise DeviceError(str(e)) from e
        log.info("set the output expander table on %s: %d outputs", address, len(clean))
        return clean

    def device_palettes(self, address: str) -> dict[str, Any]:
        """Firmware 4's palette list: {fileVersion, disabled: built-in ids switched off, nextUserId, user: [...]}."""
        return Pixelblaze(address).palettes()

    def device_set_palettes(self, address: str, config: dict[str, Any]) -> dict[str, Any]:
        try:
            clean = Pixelblaze(address).set_palettes(config)
        except (ValueError, KeyError, TypeError) as e:
            raise DeviceError(str(e)) from e
        log.info(
            "set the palette list on %s: %d own, %d built-ins off", address, len(clean["user"]), len(clean["disabled"])
        )
        return clean

    def device_peers(self, address: str) -> list[dict[str, Any]]:
        return Pixelblaze(address).peers()

    def device_set_leader(self, follower_address: str, leader_id: int) -> None:
        """Make another Pixelblaze follow ``leader_id`` (a chip id), or none (0), as the Pixelblaze page's Follower
        Management does: the setting is the follower's own."""
        Pixelblaze(follower_address).set_settings({"leaderId": leader_id})
        log.info("%s now follows %s", follower_address, leader_id or "nobody")

    def device_upgrade(self, address: str, action: str) -> dict[str, Any]:
        """The Pixelblaze's own firmware updater: "state", "check" or "update" (see Pixelblaze.upgrade)."""
        state = Pixelblaze(address).upgrade(action)
        if action != "state":
            log.info("firmware %s on %s: %s", action, address, state)
        return state

    def device_backup_file_system_image(self, address: str) -> None:
        Pixelblaze(address).backup_file_system_image()
        log.info("asked %s for a file system image backup", address)

    def _device_progress(self, frac: float, msg: str) -> None:
        if self._window is not None:
            args = ", ".join(json.dumps(v) for v in (round(frac, 3), msg))
            self._window.evaluate_js(f"window.pbDevice && window.pbDevice.progress({args})")

    def device_backup(self, address: str) -> str | None:
        """Back up the device (settings, map, every pattern) to a file the user picks. Returns the path."""
        import webview

        assert self._window is not None
        info = Pixelblaze(address).info()
        stamp = time.strftime("%Y-%m-%d")
        res = self._window.create_file_dialog(
            webview.SAVE_DIALOG, save_filename=f"{info.name}-backup-{stamp}.pbbackup.json"
        )
        if not res:
            return None
        path = res if isinstance(res, str) else res[0]
        backup = make_backup(Pixelblaze(address), self._device_progress)
        Path(path).write_text(json.dumps(backup, indent=1), encoding="utf-8")
        log.info("backed up %s (%d patterns) to %s", address, len(backup["patterns"]), path)
        return path

    def device_archive(self, address: str) -> str | None:
        """Firmware 4's backup archive (.pbb): every file on the device, to a file the user picks. Returns the path."""
        import webview

        assert self._window is not None
        info = Pixelblaze(address).info()
        stamp = time.strftime("%Y-%m-%d_%H-%M-%S")
        res = self._window.create_file_dialog(
            webview.SAVE_DIALOG, save_filename=f"{info.name or 'pixelblaze'}_{info.firmware or 'v4'}_{stamp}.pbb"
        )
        if not res:
            return None
        path = res if isinstance(res, str) else res[0]
        archive = make_archive(Pixelblaze(address), self._device_progress)
        Path(path).write_text(json.dumps(archive, indent=2), encoding="utf-8")
        log.info("saved an archive of %s (%d files) to %s", address, len(archive["files"]), path)
        return path

    def device_archive_load(self, name: str, text: str) -> dict[str, Any]:
        """An archive (.pbb) dropped on the window: check it and keep it for restoring; returns its summary."""
        try:
            data = json.loads(text)
            summary = check_archive(data)
        except ValueError as e:
            raise DeviceError(f"Couldn't use {name}: {e}") from e
        with self._lock:
            self._archive = data
        return {"path": name, **summary}

    def device_archive_restore(self, address: str) -> None:
        """Delete everything on the device and write the open archive back, then restart it (firmware 4's restore)."""
        with self._lock:
            archive = self._archive
        if archive is None:
            raise DeviceError("Open a backup archive (.pbb) first.")
        self._maps.pop(address, None)
        self._infos.pop(address, None)
        restore_archive(Pixelblaze(address), archive, self._device_progress)

    def device_backup_open(self) -> dict[str, Any] | None:
        """Pick a backup file; returns what's in it (kept until restored or another is opened)."""
        import webview

        assert self._window is not None
        res = self._window.create_file_dialog(
            webview.OPEN_DIALOG,
            file_types=(
                "Backups (*.json;*.pbb)",
                "This app's backups (*.json)",
                "Pixelblaze archives (*.pbb)",
                "All files (*.*)",
            ),
        )
        if not res:
            return None
        path = res[0] if not isinstance(res, str) else res
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
            # A firmware 4 archive (.pbb: {"files": ...}) or this app's own backup.
            if isinstance(data, dict) and "files" in data and "format" not in data:
                summary = check_archive(data)
                with self._lock:
                    self._archive = data
                return {"path": path, **summary}
            summary = check_backup(data)
        except (OSError, ValueError) as e:
            raise DeviceError(f"Couldn't use {Path(path).name}: {e}") from e
        with self._lock:
            self._backup = data
        return {"path": path, **summary}

    def device_backup_sources(self) -> list[dict[str, str]]:
        """The open backup's patterns as id, name and source (to compile again for other firmware)."""
        with self._lock:
            backup = self._backup
        if backup is None:
            raise DeviceError("Open a backup file first.")
        return pattern_sources(backup)

    def device_restore(self, address: str, parts: list[str]) -> dict[str, Any]:
        with self._lock:
            backup = self._backup
        if backup is None:
            raise DeviceError("Open a backup file first.")
        _supported(address)
        self._maps.pop(address, None)
        return restore_backup(Pixelblaze(address), backup, parts, self._device_progress)

    # -- the library file -------------------------------------------------------------------
    # The page's patterns, playlist, map and settings, as one JSON file in the data folder. The
    # window's own web storage is limited to a few MB; a file isn't. The first save of each run
    # keeps the previous file as library.bak.json.
    def _library_path(self) -> Path | None:
        return self._data_dir / LIBRARY_FILE if self._data_dir else None

    def library_load(self) -> str | None:
        """The saved library as JSON text, or None if there is no library file yet."""
        path = self._library_path()
        if path is None or not path.exists():
            return None
        return path.read_text(encoding="utf-8")

    def library_save(self, text: str) -> bool:
        """Save the library. Refuses text that isn't a library, so a bug can't wipe the file."""
        path = self._library_path()
        if path is None:
            return False
        try:
            data = json.loads(text)
        except ValueError as e:
            raise ValueError(f"not a library: {e}") from e
        if not isinstance(data, dict) or data.get("version") != 2 or not isinstance(data.get("patterns"), list):
            raise ValueError("not a library: missing version 2 or patterns")
        with self._lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            if not self._library_backed_up and path.exists():
                shutil.copyfile(path, path.with_name(LIBRARY_BACKUP))
                self._library_backed_up = True
            tmp = path.with_name(path.name + ".tmp")
            tmp.write_text(text, encoding="utf-8")
            os.replace(tmp, path)  # never leaves a half-written library
        return True

    # -- live view of the Pixelblaze's LEDs ------------------------------------------------------
    def _live_feed(self, rgb: bytes) -> None:
        if self._window is not None:
            data = base64.b64encode(rgb).decode()
            self._window.run_js(f"window.pbLive && window.pbLive.feed('{data}')")

    def _live_status(self, status: dict[str, Any]) -> None:
        if self._window is not None:
            self._window.run_js(f"window.pbLive && window.pbLive.status && window.pbLive.status({json.dumps(status)})")

    def device_live_start(self, address: str) -> dict[str, Any]:
        """Stream what the Pixelblaze's LEDs show to the page (until device_live_stop)."""
        if self._live is None:
            self._live = LiveView(
                self._live_feed,
                on_status=self._live_status,
                on_vars=self._live_vars,
                on_readouts=self._live_readouts,
                on_program=self._live_program,
                on_controls=self._live_controls,
            )
        self._live.start(address)
        return self.device_live_status()

    def _live_vars(self, values: dict[str, Any]) -> None:
        if self._window is not None:
            self._window.run_js(f"window.pbLive && window.pbLive.vars && window.pbLive.vars({json.dumps(values)})")

    def _live_controls(self, status: dict[str, Any]) -> None:
        if self._window is not None:
            self._window.run_js(
                f"window.pbLive && window.pbLive.controls && window.pbLive.controls({json.dumps(status)})"
            )

    def _live_program(self, news: dict[str, Any]) -> None:
        self._note_active(news["address"], news.get("activeProgramId"), news.get("activeProgramName"))
        if self._window is not None:
            self._window.run_js(f"window.pbLive && window.pbLive.program && window.pbLive.program({json.dumps(news)})")

    def _live_readouts(self, values: dict[str, Any]) -> None:
        if self._window is not None:
            self._window.run_js(
                f"window.pbLive && window.pbLive.readouts && window.pbLive.readouts({json.dumps(values)})"
            )

    def device_live_send(self, message: dict[str, Any]) -> bool:
        """Send a small message on the live view's connection: ``{"getVars": true}``, ``{"setControls": {...},
        "save": bool}`` or ``{"brightness": 0..1}`` (not saved). False when the live view has no connection open (send it another way then)."""
        allowed = {"getVars", "setControls", "save", "brightness", "getControls", "power"}
        allowed |= {"getInputStatus", "getRemoteStatus", "getDmxStatus"}  # the Controls tab's live readings
        if not isinstance(message, dict) or not message or set(message) - allowed:
            raise DeviceError("That message doesn't go on the live connection.")
        if "getControls" in message and message["getControls"] != "*":
            raise DeviceError('Only getControls "*" (the playing pattern\'s readouts) goes on the live connection.')
        if "brightness" in message and message.get("save"):
            raise DeviceError("Brightness from the top bar isn't saved (no flash write while streaming).")
        return self._live is not None and self._live.send(message)

    def device_power(self, address: str, on: bool) -> None:
        """Firmware 4: LEDs on or off, brightness kept (when the live view has no connection open)."""
        Pixelblaze(address).set_power(on)

    def device_brightness_now(self, address: str, brightness: float) -> None:
        """Change the device's brightness without saving it (when the live view has no connection open)."""
        Pixelblaze(address).set_brightness_now(brightness)

    def device_set_active_controls(self, address: str, values: dict[str, Any], save: bool) -> None:
        """Set controls of the pattern the device plays (its own connection, when the live view has none)."""
        Pixelblaze(address).set_active_controls(values, save)

    def device_live_resume(self) -> dict[str, Any]:
        """Try the live view again now after it paused itself (it also tries on its own every few minutes)."""
        if self._live is not None:
            self._live.resume()
        return self.device_live_status()

    def device_live_stop(self) -> dict[str, Any]:
        if self._live is not None:
            self._live.stop()
        return self.device_live_status()

    def device_live_status(self) -> dict[str, Any]:
        if self._live is None:
            return {
                "running": False,
                "address": "",
                "error": "",
                "paused": False,
                "fps": None,
                "mode": "poll",
                "level": "",
                "streamFps": None,
                "shownFps": None,
                "deviceFps": None,
                "slow": False,
                "retryAt": None,
                "retryEvery": 0,
                "device": {},
            }
        return self._live.status()

    # -- PC audio for sound-reactive patterns ---------------------------------------------------
    def _audio_feed(self, frame: dict[str, Any]) -> None:
        if self._window is not None:
            self._window.run_js(f"window.pbAudio && window.pbAudio.feed({json.dumps(frame)})")

    def _listener(self) -> LoopbackListener:
        if self._audio is None:
            self._audio = LoopbackListener(self._audio_feed)
        return self._audio

    def audio_start(self, gain: float = 1.0) -> dict[str, Any]:
        """Listen to what the PC is playing (the default speaker) and send sound values to the page."""
        listener = self._listener()
        listener.gain = max(0.01, min(float(gain), 10.0))
        listener.start()
        return self.audio_status()

    def audio_stop(self) -> dict[str, Any]:
        if self._audio is not None:
            self._audio.stop()
        return self.audio_status()

    def audio_set_gain(self, gain: float) -> None:
        self._listener().gain = max(0.01, min(float(gain), 10.0))

    def audio_status(self) -> dict[str, Any]:
        a = self._audio
        return {
            "running": bool(a and a.running),
            "device": a.device if a else "",
            "error": a.error if a else "",
            "gain": a.gain if a else 1.0,
            "autoGain": round(a.auto_gain, 2) if a else 1.0,
            "beatError": a.beat_error if a else "",
        }

    # -- OSC and DMX from the network (the Inputs tab) ---------------------------------------
    def inputs_listen(self, o: dict[str, Any]) -> dict[str, str]:
        """Listen for OSC on a UDP port (0: off) and DMX ('artnet', 'sacn' or '' off) for the emulator."""
        if self._inputs is None:
            self._inputs = InputListener(self._input_osc, self._input_dmx)
        port = int(o.get("osc") or 0)
        dmx = str(o.get("dmx") or "")
        return self._inputs.configure(
            port if 0 < port < 65536 else 0, dmx if dmx in ("artnet", "sacn") else "", int(o.get("universe") or 0)
        )

    def inputs_test_osc(self, port: int) -> None:
        """Send one OSC message (/pbmapper/test) to this PC's port, as a controller on the network would."""
        send_test_osc(int(port))

    def _input_osc(self, address: str, args: list[float], ints: list[bool]) -> None:
        if self._window is not None:
            self._window.run_js(
                f"window.pbInputs && window.pbInputs.osc({json.dumps(address)}, {json.dumps(args)}, {json.dumps(ints)})"
            )

    def _input_dmx(self, channels: list[int]) -> None:
        if self._window is not None:
            self._window.run_js(f"window.pbInputs && window.pbInputs.dmx({json.dumps(channels)})")

    # -- ElectroMage's documentation (the Reference pane) ------------------------------------
    def reference_doc(self, slug: str) -> dict[str, Any]:
        """One of ElectroMage's documentation pages, read from electromage.com (a copy kept for offline use)."""
        cache = self._data_dir / "docs" if self._data_dir else None
        try:
            return docs.reference(slug, cache)
        except docs.DocsError as e:
            raise DeviceError(str(e)) from e

    # -- online pattern library -------------------------------------------------------------
    def library_popular(self, limit: int = 100) -> list[dict[str, Any]]:
        """The online library's most popular patterns, with their code (downloaded when asked)."""
        try:
            found = online.popular(limit)
        except online.OnlineError as e:
            raise DeviceError(str(e)) from e
        log.info("online library: %d popular patterns", len(found))
        return found

    # -- the AI connector (MCP) ----------------------------------------------------------------
    # The server runs on its own thread; each tool call is handed to the page (window.pbMcp.call),
    # which answers through mcp_result. See mcp.py and web/src/app/mcpTools.ts.
    def start_mcp(self) -> None:
        """Start the connector if it is switched on (at startup, and when switched on)."""
        if not self._mcp_config.enabled or self._mcp is not None:
            return
        server = McpServer(self._call_ui, self._mcp_config.port, self._mcp_config.token)
        try:
            server.start()
            self._mcp = server
            self._mcp_error = ""
        except OSError as e:
            self._mcp_error = f"Couldn't listen on port {self._mcp_config.port}: {e.strerror or e}"
            log.warning("AI connector: %s", self._mcp_error)

    def stop_mcp(self) -> None:
        if self._mcp is not None:
            self._mcp.stop()
            self._mcp = None

    def _call_ui(self, name: str, args: dict[str, Any], timeout: float) -> dict[str, Any]:
        if self._window is None:
            return {"error": "The app window isn't open."}
        call_id = uuid.uuid4().hex
        done = threading.Event()
        box: list[str] = []
        self._mcp_pending[call_id] = (done, box)
        try:
            cid, fn, arg = json.dumps(call_id), json.dumps(name), json.dumps(args)
            not_ready = json.dumps(json.dumps({"error": "The app is still starting; try again in a moment."}))
            self._window.run_js(
                f"window.pbMcp ? window.pbMcp.call({cid}, {fn}, {arg}) : window.pywebview.api.mcp_result({cid}, {not_ready})"
            )
            if not done.wait(timeout):
                return {"error": f"The app didn't answer within {int(timeout)} seconds."}
            out = json.loads(box[0])
            return out if isinstance(out, dict) else {"error": "The app gave a malformed answer."}
        except Exception as e:  # the window closing, bad JSON…
            return {"error": f"The app couldn't run that: {e}"}
        finally:
            self._mcp_pending.pop(call_id, None)

    def mcp_result(self, call_id: str, result: str) -> None:
        """The page's answer to a tool call (JSON text)."""
        pending = self._mcp_pending.get(call_id)
        if pending:
            pending[1].append(result)
            pending[0].set()

    def mcp_status(self) -> dict[str, Any]:
        """The connector's settings for the Settings tab, including the token to give an AI tool."""
        c = self._mcp_config
        return {
            "enabled": c.enabled,
            "running": self._mcp is not None,
            "port": c.port,
            "url": f"http://127.0.0.1:{c.port}/mcp",
            "token": c.token,
            "error": self._mcp_error,
            "configFile": str(c.path) if c.path else "",
        }

    def mcp_set_enabled(self, on: bool) -> dict[str, Any]:
        self._mcp_config.enabled = bool(on)
        self._mcp_config.save()
        if on:
            self.start_mcp()
        else:
            self.stop_mcp()
            self._mcp_error = ""
        return self.mcp_status()

    def mcp_new_token(self) -> dict[str, Any]:
        """A new token: AI tools set up with the old one stop working."""
        self._mcp_config.token = new_token()
        self._mcp_config.save()
        if self._mcp is not None:
            self._mcp.token = self._mcp_config.token
        return self.mcp_status()

    # -- support --------------------------------------------------------------------------
    def diagnostics(self) -> str:
        """Versions and recent log lines, for bug reports."""
        import numpy
        import scipy

        try:
            import webview

            wv = getattr(webview, "__version__", "?")
        except Exception:  # pragma: no cover - only when pywebview is missing
            wv = "not installed"
        lines = [
            f"Pixelblaze Emulator Mapper {__version__}",
            f"Python {sys.version.split()[0]} on {platform.platform()}",
            f"numpy {numpy.__version__}, opencv {cv2.__version__}, scipy {scipy.__version__}, pywebview {wv}",
            f"packaged: {getattr(sys, 'frozen', False)}",
            "",
            "Recent log:",
            *recent_log_lines(200),
        ]
        return "\n".join(lines)
