"""Talking to a Pixelblaze on the local network.

Each operation opens its own short websocket connection and closes it again: the device copes
badly with connections held open for long, and the app only needs a handful of commands.
"""

from __future__ import annotations

import http.client
import json
import logging
import socket
import threading
import time
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from typing import Any

from websockets.exceptions import InvalidMessage, WebSocketException
from websockets.sync.client import ClientConnection, connect

from pbmapper.device import connlog, expander, inputs, palettes
from pbmapper.device import protocol as p
from pbmapper.device.pbp import VERSION, VERSION_FW4, SavedPattern, decode_pbp, encode_pbp
from pbmapper.device.settings import validate

log = logging.getLogger(__name__)


class DeviceError(RuntimeError):
    """Something went wrong talking to the Pixelblaze; the message is meant for the user."""


PLAYLIST_ID = "_defaultplaylist_"  # the one playlist the device's sequencer plays
PLAYLIST_MAX_ITEMS = 500
PLAYLIST_MS = (1000, 24 * 3600 * 1000)  # 1 second to 24 hours per entry
FW4 = 4.0  # firmware 4: native code compiled by its page's compiler, patterns under /x/, at most 64 playlist entries
PLAYLIST_MAX_ITEMS_FW4 = 64
PLAYLIST_SINCE_2X = 2.29  # the first 2.x seen with a playlist (2.23 only shuffles; versions between untested)


def turned_away(e: BaseException) -> bool:
    """The device answered the connection and closed it straight away, before saying anything: a Pixelblaze does that
    when its few connection slots are taken (seen on 2.29 and on 4.0 with its page and other programs open)."""
    return isinstance(e, InvalidMessage) and isinstance(e.__cause__, EOFError)


def validate_playlist(items: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Playlist entries as the device takes them: [{"id": pattern id, "ms": milliseconds}]."""
    if len(items) > PLAYLIST_MAX_ITEMS:
        raise DeviceError(f"A playlist can have at most {PLAYLIST_MAX_ITEMS} entries.")
    clean = []
    for k, item in enumerate(items, 1):
        pid = item.get("id")
        if not isinstance(pid, str) or not pid or len(pid) > 64:
            raise DeviceError(f"Playlist entry {k} has no pattern id.")
        try:
            ms = int(item.get("ms", 0))
        except (TypeError, ValueError):
            raise DeviceError(f"Playlist entry {k} has no time.") from None
        lo, hi = PLAYLIST_MS
        if not lo <= ms <= hi:
            raise DeviceError(f"Playlist entry {k}: the time must be 1 second to 24 hours.")
        clean.append({"id": pid, "ms": ms})
    return clean


def _playlist_view(raw: dict[str, Any]) -> dict[str, Any]:
    items = [{"id": str(i.get("id", "")), "ms": int(i.get("ms", 0))} for i in raw.get("items") or []]
    return {"items": items, "position": int(raw.get("position") or 0), "remainingMs": int(raw.get("remainingMs") or 0)}


@dataclass(frozen=True)
class DeviceInfo:
    address: str
    name: str
    pixel_count: int
    firmware: str
    active_program_id: str | None
    active_program_name: str | None
    chip_id: str = ""  # stays the same if the device's address changes
    map_fit: str = "fill"  # the device Mapper's Fill / Contain choice

    @property
    def version(self) -> float:
        """The firmware as a number (Pixelblaze versions read as decimals: 3.47 < 3.5 < 3.51 < 3.70); 0 unknown."""
        try:
            return float(".".join(self.firmware.split(".")[:2]))
        except ValueError:
            return 0.0

    @property
    def supported(self) -> bool:
        """Firmware 3.5+: everything (the compiler can be found in its web page and maps use 16-bit coordinates)."""
        return self.version >= 3.5

    @property
    def fw4(self) -> bool:
        """Firmware 4: patterns compile to native code (with the compiler from its own page) and are kept under /x/."""
        return self.version >= FW4

    @property
    def level(self) -> str:
        """What this app can do with it: "full" (firmware 3.5 to 3.x); "v4" (firmware 4: everything too, with its own
        pattern format); "basic" (2.x up to 3.4: everything except changing its WiFi and whole-device backups; the
        playlist too when the firmware has one (2.29 does; older 2.x only shuffles); maps use its older format, always Fill); "none" (older or unknown)."""
        if self.fw4:
            return "v4"
        if self.supported:
            return "full"
        return "basic" if self.version >= 2.0 else "none"

    def as_dict(self) -> dict[str, Any]:
        return {
            "address": self.address,
            "name": self.name,
            "pixelCount": self.pixel_count,
            "firmware": self.firmware,
            "activeProgramId": self.active_program_id,
            "activeProgramName": self.active_program_name,
            "supported": self.supported,
            "level": self.level,
            "chipId": self.chip_id,
            "mapFit": self.map_fit,
        }


# One request at a time across the app (websocket or HTTP), with a breath between them. A Pixelblaze is a small
# chip with a small web server and a few websocket slots: several conversations at once (start-up reading the
# map, patterns, previews and settings together) knocked one off its WiFi for 10-18 seconds, while one thing at a
# time kept working even on a weak link. The live view stops asking for frames while a request runs (busy()).
_WS_LOCK = threading.RLock()  # re-entrant: a call made while another holds it in the same thread
_WS_GAP = 0.15  # seconds between one request finishing and the next starting
_ws_last = 0.0
_busy = 0  # requests running right now (0 or 1, more only when one call makes another in the same thread)
GET_TIMEOUT = 6.0  # seconds for a download: a stuck one gives the link back soon and is retried later
POST_TIMEOUT = 15.0  # uploads (patterns, maps) are bigger


def busy() -> bool:
    """Is a request to a Pixelblaze running right now?"""
    return _busy > 0


# Older Pixelblazes (firmware 2.x) keep few websocket slots: with the live view connected, a second connection is
# refused and the live view is dropped too. For those, the live view closes its connection while a request runs
# (live.py), and the request waits for that before connecting.
SINGLE_SLOT: set[str] = set()  # addresses of such devices (noted when their info is read)
FW4_DEVICES: set[str] = set()  # addresses running firmware 4 (noted when their info is read)
_SEEN: set[str] = set()  # addresses whose firmware has been read in this run
live_connected: dict[str, Callable[[], bool]] = {}  # address -> is a live view connected to it right now


def _wait_for_slot(address: str, seconds: float = 4.0) -> None:
    holding = live_connected.get(address)
    if address not in SINGLE_SLOT or holding is None:
        return
    end = time.monotonic() + seconds
    while holding() and time.monotonic() < end:
        time.sleep(0.05)


@contextmanager
def _turn() -> Iterator[None]:
    """Wait for this app's turn to talk to a Pixelblaze; hold it until done."""
    global _ws_last, _busy
    with _WS_LOCK:
        if (wait := _ws_last + _WS_GAP - time.monotonic()) > 0:
            time.sleep(wait)
        _busy += 1
        try:
            yield
        finally:
            _busy -= 1
            _ws_last = time.monotonic()


class Pixelblaze:
    def __init__(self, address: str, timeout: float = 5.0, ws_port: int = 81, http_port: int = 80) -> None:
        self.address = address.strip()
        self.timeout = timeout
        self.ws_port = ws_port  # the ports are fixed on real devices; tests use a fake on others
        self.http_port = http_port

    # -- plumbing ----------------------------------------------------------------------------
    @contextmanager
    def _ws(self, what: str) -> Iterator[ClientConnection]:
        """A short websocket connection for one operation (``what``, for the log)."""
        with _turn():
            _wait_for_slot(self.address)  # an older device: the live view lets go first
            c = connlog.begin(self.address, "ws", what)
            outcome = "ok"
            try:
                with connect(
                    f"ws://{self.address}:{self.ws_port}", open_timeout=self.timeout, close_timeout=2, max_size=None
                ) as ws:
                    connlog.connected(c)
                    yield ws
            except (OSError, TimeoutError, WebSocketException) as e:
                outcome = f"failed: {e!r}"
                if turned_away(e):
                    raise DeviceError(
                        f"The Pixelblaze at {self.address} turned the connection away: it is probably busy with "
                        "another program (its own web page in a browser, or another app). A Pixelblaze takes only "
                        "a few connections at once; close the other one, wait a minute and try again."
                    ) from e
                raise DeviceError(f"Couldn't reach a Pixelblaze at {self.address} ({e}).") from e
            except BaseException as e:
                outcome = f"failed: {e!r}"
                raise
            finally:
                connlog.end(c, outcome)

    def _read(self, ws: ClientConnection, until: float) -> Iterator[str | bytes]:
        while (left := until - time.monotonic()) > 0:
            try:
                yield ws.recv(timeout=left)
            except TimeoutError:
                return

    def _wait_json(self, ws: ClientConnection, key: str, seconds: float) -> dict[str, Any] | None:
        for msg in self._read(ws, time.monotonic() + seconds):
            if isinstance(msg, str):
                data = json.loads(msg)
                if key in data:
                    return dict(data)
        return None

    def _http(self, path: str, data: bytes | None = None, content_type: str | None = None) -> bytes:
        req = urllib.request.Request(f"http://{self.address}:{self.http_port}{path}", data=data)
        if content_type:
            req.add_header("Content-Type", content_type)
        timeout = POST_TIMEOUT if data is not None else max(self.timeout, GET_TIMEOUT)
        with _turn():
            c = connlog.begin(self.address, "http", f"{'POST' if data is not None else 'GET'} {path}")
            try:
                with urllib.request.urlopen(req, timeout=timeout) as resp:
                    connlog.connected(c)
                    body = bytes(resp.read())
            except (OSError, http.client.HTTPException) as e:  # unreachable, refused, cut off midway
                connlog.end(c, f"failed: {e!r}")
                raise DeviceError(f"The Pixelblaze at {self.address} didn't answer {path} ({e}).") from e
            except BaseException as e:
                connlog.end(c, f"failed: {e!r}")
                raise
            connlog.end(c, "ok", f"{len(body)} bytes")
            return body

    # -- reading -----------------------------------------------------------------------------
    def _fw4(self) -> bool:
        """Does it run firmware 4? (Read once per run; ``info`` keeps it current.)"""
        if self.address not in _SEEN:
            self.info()
        return self.address in FW4_DEVICES

    def _pattern_path(self, program_id: str) -> str:
        return f"/x/{program_id}" if self._fw4() else f"/p/{program_id}"

    def _send_frames(self, ws: ClientConnection, msg_type: int, payload: bytes) -> None:
        """Send a binary payload in pieces; firmware 4 takes up to 6144 bytes a piece and acknowledges each, and the
        next isn't sent until the last is acknowledged (as its own page does)."""
        if not self._fw4():
            for frame in p.frames(msg_type, payload):
                ws.send(frame)
            return
        for frame in p.frames(msg_type, payload, p.FRAME_BODY_MAX_FW4):
            ws.send(frame)
            if self._wait_json(ws, "ack", 5.0) is None:
                raise DeviceError("The Pixelblaze stopped answering while receiving; nothing was changed.")

    def info(self) -> DeviceInfo:
        with self._ws("info") as ws:
            ws.send(json.dumps({"getConfig": True}))
            settings: dict[str, Any] = {}
            active: dict[str, Any] = {}
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, str):
                    data = json.loads(msg)
                    if "pixelCount" in data:
                        settings = data
                    if "activeProgram" in data:
                        active = data["activeProgram"] or {}
                if settings and active:
                    break
        if not settings:
            raise DeviceError(f"{self.address} answered, but not like a Pixelblaze.")
        if str(settings.get("ver", "")).startswith(("1.", "2.")):
            SINGLE_SLOT.add(self.address)
        else:
            SINGLE_SLOT.discard(self.address)
        try:
            is_fw4 = float(".".join(str(settings.get("ver", "")).split(".")[:2])) >= FW4
        except ValueError:
            is_fw4 = False
        (FW4_DEVICES.add if is_fw4 else FW4_DEVICES.discard)(self.address)
        _SEEN.add(self.address)
        return DeviceInfo(
            self.address,
            str(settings.get("name", "Pixelblaze")),
            int(settings["pixelCount"]),
            str(settings.get("ver", "?")),
            active.get("activeProgramId") or None,
            active.get("name") or None,
            str(settings.get("chipId", "")),
            "contain" if settings.get("mapperFit") == 1 else "fill",
        )

    def settings(self) -> dict[str, Any]:
        """All settings the device reports (``getConfig``)."""
        with self._ws("settings") as ws:
            ws.send(json.dumps({"getConfig": True}))
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, str):
                    data = json.loads(msg)
                    if "pixelCount" in data:
                        return dict(data)
        raise DeviceError("The Pixelblaze didn't send its settings.")

    def set_settings(self, values: dict[str, Any]) -> dict[str, Any]:
        """Change settings (only the ones the app allows; see settings.py). Returns what was sent."""
        clean = validate(values)
        if not clean:
            return {}
        current = self.settings() if ("ledType" in clean or "sequencerMode" in clean) else {}
        if "ledType" in clean and "dataSpeed" not in clean:
            clean["dataSpeed"] = current.get("dataSpeed")  # the device expects them together
        # Setting the sequencer mode also starts the sequencer (seen on firmware 3.70), so say
        # afterwards whether it should be running: as requested, or as it was.
        run = clean.pop("runSequencer", current.get("runSequencer") if "sequencerMode" in clean else None)
        with self._ws("set_settings") as ws:
            ws.send(json.dumps({**clean, "save": True}))
            self._wait_json(ws, "ack", 1.5)
            if run is not None:
                ws.send(json.dumps({"runSequencer": bool(run)}))
                self._wait_json(ws, "ack", 1.0)
        if run is not None:
            clean["runSequencer"] = bool(run)
        return clean

    def wifi_status(self) -> dict[str, Any]:
        """How the device is on the network: status, ip, ssid (client mode), mac."""
        return dict(json.loads(self._http("/wifistatus")))

    def wifi_save(self, mode: str, ssid: str = "", passphrase: str = "", discover: bool = True) -> None:
        """Change the device's WiFi, as its WiFi page does. The device leaves this network straight away.

        mode: "CLIENT" (join ``ssid``), "AP" (make its own network ``ssid``, optional password of 8+
        characters) or "SETUP" (restart into the open setup network). The password is sent to the
        device only; it is never logged or stored.
        """
        mode = mode.upper()
        if mode not in ("CLIENT", "AP", "SETUP"):
            raise DeviceError(f"Unknown WiFi mode {mode!r}.")
        if mode != "SETUP" and not 1 <= len(ssid) <= 32:
            raise DeviceError("The network name must be 1 to 32 characters.")
        if mode != "SETUP" and passphrase and not 8 <= len(passphrase) <= 63:
            raise DeviceError("A WiFi password must be 8 to 63 characters (or leave it empty).")
        form = urllib.parse.urlencode(
            {"mode": mode, "ssid": ssid, "passphrase": passphrase, "discover": "true" if discover else "false"}
        ).encode()
        self._http("/wifisave", form, "application/x-www-form-urlencoded; charset=UTF-8")

    def wifi_scan(self, seconds: float = 12.0) -> list[dict[str, Any]]:
        """Networks the Pixelblaze can see (as its WiFi page lists them): ssid, rssi (dBm), secure; strongest first,
        one entry per name. The device scans for a few seconds first."""
        end = time.monotonic() + seconds
        while True:
            got = json.loads(self._http("/wifiscan"))
            if isinstance(got, list):
                best: dict[str, dict[str, Any]] = {}
                for n in got:
                    if not isinstance(n, dict) or not n.get("ssid"):
                        continue
                    ssid, rssi = str(n["ssid"]), int(n.get("rssi") or -100)
                    if ssid not in best or rssi > best[ssid]["rssi"]:
                        best[ssid] = {"ssid": ssid, "rssi": rssi, "secure": bool(n.get("secure"))}
                return sorted(best.values(), key=lambda x: -int(x["rssi"]))
            if time.monotonic() > end:
                raise DeviceError("The Pixelblaze is still scanning for networks; try again in a moment.")
            time.sleep(0.6)

    # -- the Output Expander, group sync, firmware ---------------------------------------------
    def expander(self) -> list[dict[str, Any]]:
        """The Output Expander's channel table (see expander.py); empty when it has none."""
        with self._ws("expander") as ws:
            ws.send(json.dumps({"getConfig": True}))
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] == expander.CONFIG_TYPE:
                    return expander.unpack(msg[2:])
        return []

    def controls_config(self) -> dict[str, Any]:
        """Firmware 4's Controls tab, read only (see inputs.py): inputs, placements, remotes, bindings, and the OSC
        and DMX settings. Older firmware sends none of the binary parts; they come back as None."""
        got: dict[int, bytes] = {}
        settings: dict[str, Any] = {}
        with self._ws("controls_config") as ws:
            ws.send(json.dumps({"getConfig": True}))
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] in inputs.TYPES:
                    got[msg[0]] = msg[2:]
                elif isinstance(msg, str):
                    data = json.loads(msg)
                    if "pixelCount" in data:
                        settings = data
                if settings and (len(got) == len(inputs.TYPES) or not str(settings.get("ver", "")).startswith("4")):
                    break
        if not settings:
            raise DeviceError("The Pixelblaze didn't send its settings.")
        out = inputs.parse(got)
        out["settings"] = {k: v for k, v in settings.items() if k == "oscPort" or k.startswith("dmx")}
        return out

    def controls_model(self) -> dict[str, Any]:
        """Firmware 4's Controls tab as an editable model (inputs.model): inputs, placements, remotes, bindings and
        OSC addresses, plus ``boardType`` (which pins it has) and the OSC / DMX settings."""
        got: dict[int, bytes] = {}
        settings: dict[str, Any] = {}
        with self._ws("controls_model") as ws:
            ws.send(json.dumps({"getConfig": True}))
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] in inputs.TYPES:
                    flags = msg[1]
                    got[msg[0]] = (b"" if flags & p.FIRST else got.get(msg[0], b"")) + msg[2:]
                elif isinstance(msg, str):
                    data = json.loads(msg)
                    if "pixelCount" in data:
                        settings = data
                if settings and len(got) == len(inputs.TYPES):
                    break
        if not settings:
            raise DeviceError("The Pixelblaze didn't send its settings.")
        out = inputs.model(got)
        out["boardType"] = settings.get("boardType")
        out["settings"] = {k: v for k, v in settings.items() if k == "oscPort" or k.startswith("dmx")}
        return out

    def set_controls_config(self, parts: dict[str, Any]) -> list[str]:
        """Save parts of the Controls model (any of placements, remotes, routes, inputs): each as the whole file, the
        way firmware 4's page saves on every edit. Returns the parts sent."""
        if not self._fw4():
            raise DeviceError("Only firmware 4 has a Controls tab.")
        try:
            frames = inputs.pack(parts)
        except inputs.ConfigError as e:
            raise DeviceError(str(e)) from e
        with self._ws("set_controls_config") as ws:
            for t, body in frames.items():
                self._send_frames(ws, t, body)
        return [inputs.MODEL_PARTS[t][0] for t in frames]

    def set_expander(self, channels: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Store the Output Expander's table, and the pixel count it adds up to (as the Pixelblaze page does)."""
        clean = expander.validate(channels)
        if (at := expander.gap(clean)) is not None:
            total = sum(c["pixels"] for c in clean)
            raise DeviceError(
                f"Pixel {at} of {total} isn't on any output: give each output a first pixel so they follow on "
                "without gaps or overlaps (Auto does that)."
            )
        total = sum(c["pixels"] for c in clean)
        with self._ws("set_expander") as ws:
            for frame in p.frames(expander.CONFIG_TYPE, expander.pack(clean)):
                ws.send(frame)
            self._wait_json(ws, "ack", 1.5)
            if total:
                ws.send(json.dumps({"pixelCount": total, "save": True}))
                self._wait_json(ws, "ack", 1.0)
        return clean

    # -- firmware 4's palettes ----------------------------------------------------------------
    def palettes(self) -> dict[str, Any]:
        """Firmware 4's palette list (see palettes.py): built-ins switched off and the user's palettes. A device
        that never changed them may send none: that reads as all built-ins on and no palettes of its own."""
        if not self._fw4():
            raise DeviceError("Only firmware 4 has a palette list.")
        with self._ws("palettes") as ws:
            ws.send(json.dumps({"getConfig": True}))
            body = b""
            for msg in self._read(ws, time.monotonic() + 3):
                if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] == palettes.CONFIG_TYPE:
                    body = (b"" if msg[1] & p.FIRST else body) + msg[2:]
                    if msg[1] & p.LAST:
                        return palettes.unpack(body)
        return palettes.empty()

    def set_palettes(self, config: dict[str, Any]) -> dict[str, Any]:
        """Store a whole new palette list, as firmware 4's Palettes tab does on every change. Returns what was sent."""
        clean = palettes.validate(config)
        if not self._fw4():
            raise DeviceError("Only firmware 4 has a palette list.")
        with self._ws("set_palettes") as ws:
            self._send_frames(ws, palettes.CONFIG_TYPE, palettes.pack_for_sending(clean))
        return clean

    def peers(self) -> list[dict[str, Any]]:
        """Other Pixelblazes it hears on the network, for group sync: id (chip id), name, address, whether each
        follows a leader, and how many follow it."""
        with self._ws("peers") as ws:
            ws.send(json.dumps({"getPeers": 1}))
            got = self._wait_json(ws, "peers", 3.0)
        return [
            {
                "id": int(x.get("id") or 0),
                "name": str(x.get("name") or ""),
                "address": str(x.get("address") or ""),
                "isFollowing": bool(x.get("isFollowing")),
                "followerCount": int(x.get("followerCount") or 0),
                "leaderId": int(x.get("leaderId") or 0),
                "nodeId": int(x.get("nodeId") or 0),
            }
            for x in (got or {}).get("peers") or []
            if isinstance(x, dict)
        ]

    def upgrade(self, action: str) -> dict[str, Any]:
        """Firmware updates, with the Pixelblaze's own updater (it downloads and installs its firmware itself, as
        its Settings page's buttons do). action: "state" (where it is), "check" (look for an update) or "update"
        (install it; the Pixelblaze restarts when done). Returns its state: code 1 checking, 2 or 7 updating,
        3 failed, 4 up to date, 5 update available, 6 done (restarting); progress, a message."""
        if action not in ("state", "check", "update"):
            raise DeviceError(f"Unknown firmware action {action!r}.")
        with self._ws(f"upgrade {action}") as ws:
            msg: dict[str, Any] = {"getUpgradeState": True}
            if action != "state":
                msg["upgradeVersion"] = action
            ws.send(json.dumps(msg))
            got = self._wait_json(ws, "upgradeState", 3.0)
        state = (got or {}).get("upgradeState")
        return dict(state) if isinstance(state, dict) else {"code": 0}

    def backup_file_system_image(self) -> None:
        """Pixelblaze XL: copy its whole file system to its spare space (hold its button at power-up to restore it).
        Its LEDs go off until done."""
        self._http("/backupFsImage", b"", "application/octet-stream")

    def program_file(self, program_id: str) -> bytes:
        """A saved pattern's file exactly as the device stores it."""
        return self._http(self._pattern_path(program_id))

    def put_program_file(self, program_id: str, blob: bytes) -> None:
        """Store a saved-pattern file under ``program_id`` (new, or replacing it)."""
        with self._ws("put_program_file") as ws:
            self._send_frames(ws, p.PUT_SOURCE_CODE, program_id.encode() + blob)
            self._wait_json(ws, "ack", 3.0)

    def programs(self) -> list[tuple[str, str]]:
        """Saved patterns as (id, name)."""
        with self._ws("programs") as ws:
            ws.send(json.dumps({"listPrograms": True}))
            payload = b""
            for msg in self._read(ws, time.monotonic() + 5):
                if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] == p.GET_PROGRAM_LIST:
                    payload += msg[2:]
                    if msg[1] & p.LAST:
                        return p.decode_program_list(payload)
        raise DeviceError("The Pixelblaze didn't send its list of patterns.")

    def pattern(self, program_id: str) -> SavedPattern:
        """A saved pattern: name, source, preview and bytecode."""
        return decode_pbp(program_id, self._http(self._pattern_path(program_id)))

    def save_pattern(
        self, name: str, source: str, preview_jpeg: bytes, bytecode: bytes, program_id: str | None = None
    ) -> str:
        """Save a pattern among the device's patterns (a new one, or replacing ``program_id``). Returns its id."""
        fw4 = self._fw4()
        if not (p.native_code_is_well_formed(bytecode) if fw4 else p.bytecode_is_well_formed(bytecode)):
            raise DeviceError("The compiled pattern looks damaged; not saving it.")
        pid = program_id or p.make_program_id("")
        version = VERSION_FW4 if fw4 else VERSION
        payload = pid.encode() + encode_pbp(name, source, preview_jpeg, bytecode, version)
        with self._ws("save_pattern") as ws:
            self._send_frames(ws, p.PUT_SOURCE_CODE, payload)
            self._wait_json(ws, "ack", 3.0)
        # The device writes to flash after the last frame; confirm it shows up.
        for _ in range(10):
            if any(i == pid for i, _ in self.programs()):
                return pid
            time.sleep(0.5)
        raise DeviceError(f'The Pixelblaze didn\'t confirm saving "{name}". Check its pattern list.')

    def delete_pattern(self, program_id: str) -> None:
        with self._ws("delete_pattern") as ws:
            ws.send(json.dumps({"deleteProgram": program_id}))
            self._wait_json(ws, "ack", 1.0)

    # -- a pattern's controls (slider and colour picker positions) ----------------------------
    def controls(self, program_id: str) -> dict[str, Any]:
        """A saved pattern's control values as the device keeps them: {"sliderSpeed": 0.5, "hsvPickerColor":
        [h, s, v]}; empty when they were never changed (the pattern's own defaults)."""
        with self._ws("controls") as ws:
            ws.send(json.dumps({"getControls": program_id}))
            got = self._wait_json(ws, "controls", 3.0)
        if got is None:
            raise DeviceError("The Pixelblaze didn't send the pattern's controls.")
        values = (got.get("controls") or {}).get(program_id)
        return dict(values) if isinstance(values, dict) else {}

    def set_controls(self, program_id: str, values: dict[str, Any]) -> None:
        """Store a saved pattern's control values (its controls file, /p/<id>.c, or /x/<id>.c on firmware 4, as the
        device keeps it; checked on firmware 3.70: the device uses it from then on). A playing pattern picks them up
        when it next starts. Firmware 4's palette override "__palette" may be null (off)."""
        clean: dict[str, Any] = {}
        for name, v in values.items():
            if not isinstance(name, str) or not name.isidentifier():
                raise DeviceError(f"{name!r} isn't a control name.")
            if name == "__palette" and v is None:
                clean[name] = None
                continue
            if isinstance(v, bool) or not (
                isinstance(v, (int, float)) or (isinstance(v, list) and all(isinstance(x, (int, float)) for x in v))
            ):
                raise DeviceError(f"Control {name} has a value the Pixelblaze can't keep.")
            clean[name] = v
        self._upload(f"{self._pattern_path(program_id)}.c", json.dumps(clean, separators=(",", ":")).encode())

    def set_brightness_now(self, brightness: float) -> None:
        """Change the brightness (0 to 1) without saving it: no flash write, so it's safe while the live view streams
        (a saved change during the stream once left a Pixelblaze frozen); after a power cut the saved one returns."""
        with self._ws("set_brightness_now") as ws:
            ws.send(json.dumps({"brightness": max(0.0, min(1.0, float(brightness)))}))

    def set_power(self, on: bool) -> None:
        """Firmware 4: turn the LEDs on or off without changing the brightness (not saved; it comes back on at
        restart, or as its auto-off timer says)."""
        with self._ws("set_power") as ws:
            ws.send(json.dumps({"power": 1 if on else 0}))

    def set_active_controls(self, values: dict[str, Any], save: bool = False) -> None:
        """Set controls of the playing pattern (as the device's own sliders do); ``save`` keeps them."""
        with self._ws("set_active_controls") as ws:
            ws.send(json.dumps({"setControls": values, "save": save}))

    # -- the sequencer's playlist -------------------------------------------------------------
    # Each call is one connection: the device refuses connections opened in quick succession.
    def _playlist_state(self, ws: ClientConnection) -> dict[str, Any]:
        """Playlist, sequencer mode and running, and the playing pattern's id, read on an open connection."""
        ws.send(json.dumps({"getConfig": True}))
        ws.send(json.dumps({"getPlaylist": PLAYLIST_ID}))
        settings: dict[str, Any] = {}
        active: dict[str, Any] = {}
        playlist: dict[str, Any] | None = None
        for msg in self._read(ws, time.monotonic() + 3):
            if isinstance(msg, str):
                data = json.loads(msg)
                if "pixelCount" in data:
                    settings = data
                if "activeProgram" in data:
                    active = data["activeProgram"] or {}
                if "playlist" in data and "items" in (data["playlist"] or {}):
                    playlist = data["playlist"]
            if settings and playlist is not None and active:
                break
        try:
            ver = float(".".join(str(settings.get("ver", "")).split(".")[:2]))
        except ValueError:
            ver = 0.0
        # Only firmware older than 2.29 has no playlist; on 2.29 and later a missing one just didn't come in time.
        if playlist is None and "sequencerEnable" in settings and ver < PLAYLIST_SINCE_2X:
            # Firmware 2.x without a playlist (2.23 in testing; 2.29 has one): it only shuffles all patterns (on or off).
            on = bool(settings.get("sequencerEnable"))
            return {
                "items": [],
                "position": 0,
                "remainingMs": 0,
                "mode": 1 if on else 0,
                "running": on,
                "shuffleSeconds": float(settings.get("sequenceTimer") or 15),
                "fadeSeconds": None,
                "activeProgramId": active.get("activeProgramId") or None,
                "noPlaylist": True,
            }
        if playlist is None:
            raise DeviceError(
                "The Pixelblaze didn't send its playlist in time (a weak WiFi link or a busy Pixelblaze can do that);"
                " try Refresh."
            )
        return {
            **_playlist_view(playlist),
            "mode": int(settings.get("sequencerMode") or 0),
            "running": bool(settings.get("runSequencer")),
            "shuffleSeconds": float(settings.get("sequenceTimer") or 15),  # each pattern's time in Shuffle all
            # crossfade between patterns (seconds), or None when the firmware has none
            "fadeSeconds": float(settings["transitionDuration"]) if "transitionDuration" in settings else None,
            "activeProgramId": active.get("activeProgramId") or None,
        }

    def _program_ids(self, ws: ClientConnection) -> set[str]:
        ws.send(json.dumps({"listPrograms": True}))
        payload = b""
        for msg in self._read(ws, time.monotonic() + 5):
            if isinstance(msg, bytes) and len(msg) >= 2 and msg[0] == p.GET_PROGRAM_LIST:
                payload += msg[2:]
                if msg[1] & p.LAST:
                    return {i for i, _ in p.decode_program_list(payload)}
        return set()

    def playlist(self) -> dict[str, Any]:
        """The playlist: ``items`` ([{id, ms}], in order), ``position``, ``remainingMs``; the sequencer's
        ``mode`` (2 is Playlist) and ``running``; and ``activeProgramId``."""
        with self._ws("playlist") as ws:
            return self._playlist_state(ws)

    def set_playlist(
        self, items: Sequence[dict[str, Any]], position: int | None = None, keep_playing: bool = True
    ) -> dict[str, Any]:
        """Replace the playlist; returns the state as after ``playlist()``.

        The device switches to the entry at ``position`` as soon as it gets a playlist (seen on firmware
        3.70), even when its sequencer isn't running. Without a position, it stays on the playing pattern if
        that's in the list; and with ``keep_playing``, when the sequencer isn't playing the playlist, the
        pattern that was playing is put back, so editing the list doesn't change what's on the LEDs.
        """
        clean = validate_playlist(items)
        if self._fw4() and len(clean) > PLAYLIST_MAX_ITEMS_FW4:
            raise DeviceError(
                f"A playlist on firmware 4 holds at most {PLAYLIST_MAX_ITEMS_FW4} entries; this one has {len(clean)}."
            )
        ids = [i["id"] for i in clean]
        with self._ws("set_playlist") as ws:
            before = self._playlist_state(ws)
            was = before["activeProgramId"]
            if position is None:
                position = ids.index(was) if was in ids else 0
            position = min(max(0, int(position)), max(0, len(clean) - 1))
            # "save" writes it to the device's storage (as its own web page does); without it the list is
            # only in memory and a power cycle loses it.
            ws.send(json.dumps({"playlist": {"position": position, "id": PLAYLIST_ID, "items": clean}, "save": True}))
            playing_list = before["mode"] == 2 and before["running"]
            if keep_playing and clean and was and was not in ids and not playing_list and was in self._program_ids(ws):
                ws.send(json.dumps({"activeProgramId": was, "save": True}))
                self._wait_json(ws, "activeProgram", 2.0)
            return self._playlist_state(ws)

    def set_playlist_position(self, position: int) -> dict[str, Any]:
        """Jump to an entry of the playlist (the device plays it straight away)."""
        with self._ws("set_playlist_position") as ws:
            ws.send(json.dumps({"playlist": {"position": int(position)}}))
            return self._playlist_state(ws)

    def map_text(self) -> str | None:
        """The map source shown in the device's Mapper tab (JSON array or a JavaScript function)."""
        try:
            return self._http("/pixelmap.txt").decode("utf-8", errors="replace") or None
        except DeviceError:
            return None

    def compiler_env(self) -> str:
        """The JavaScript of the device's own pattern compiler (see protocol.compiler_env)."""
        return p.compiler_env(self._http("/index.html.gz"))

    def map_blob(self) -> bytes | None:
        try:
            blob = self._http("/pixelmap.dat")
        except DeviceError:
            return None
        return blob or None

    # -- changing things ---------------------------------------------------------------------
    def set_pixel_count(self, n: int) -> None:
        with self._ws("set_pixel_count") as ws:
            ws.send(json.dumps({"pixelCount": int(n), "save": True}))
            self._wait_json(ws, "ack", 1.0)

    def run_bytecode(self, code: bytes, name: str, program_id: str | None = None) -> str:
        """Load compiled bytecode and play it, without saving it among the device's patterns.

        The device's saved patterns are untouched; switching back to one (``play``) ends this.
        """
        fw4 = self._fw4()
        if not (p.native_code_is_well_formed(code) if fw4 else p.bytecode_is_well_formed(code)):
            raise DeviceError("The compiled pattern looks damaged; not sending it.")
        pid = program_id or p.make_program_id()
        # Firmware 4's page sends size, name and id (native code, no checksum); 3.x also takes a CRC-32.
        set_code: dict[str, Any] = {"size": len(code), "name": name, "id": pid}
        if not fw4:
            set_code["crc"] = p.crc32(code)
        with self._ws("run_bytecode") as ws:
            ws.send(json.dumps({"pause": True, "setCode": set_code}))
            self._wait_json(ws, "ack", 2.0)
            self._send_frames(ws, p.PUT_BYTE_CODE, code)
            self._wait_json(ws, "ack", 2.0)
            ws.send(json.dumps({"setControls": {}}))
            ws.send(json.dumps({"pause": False}))
            self._wait_json(ws, "ack", 2.0)
        return pid

    def play(self, program_id: str) -> None:
        """Switch to a saved pattern (and remember it as the one to start with)."""
        with self._ws("play") as ws:
            ws.send(json.dumps({"activeProgramId": program_id, "save": True}))
            self._wait_json(ws, "activeProgram", 2.0)

    def send_map(self, points: Sequence[Sequence[float]], source_text: str, mode: str = "fill") -> bytes:
        """Install a pixel map: the files the device's Mapper keeps, then the live map, saved."""
        return self.send_map_data(p.encode_map(points, mode), source_text, mode)

    def send_map_data(self, blob: bytes, source_text: str, mode: str = "fill") -> bytes:
        """Install an already-encoded map (``pixelmap.dat`` contents) with its source text."""
        self._upload("/pixelmap.txt", source_text.encode("utf-8"))
        self._upload("/pixelmap.dat", blob)
        with self._ws("send_map_data") as ws:
            for frame in p.frames(p.PUT_PIXEL_MAP, blob):
                ws.send(frame)
            self._wait_json(ws, "ack", 2.0)
            ws.send(json.dumps({"savePixelMap": True}))
            self._wait_json(ws, "ack", 2.0)
            # Keep the device Mapper's own Fill / Contain choice in step (0 Fill, 1 Contain).
            ws.send(json.dumps({"mapperFit": 1 if mode == "contain" else 0}))
            self._wait_json(ws, "ack", 1.0)
        return blob

    def send_map_v1(self, points: Sequence[Sequence[float]], source_text: str) -> bytes:
        """Firmware 2.x: install a map as its own Mapper does: the source text as a file, then the map (older format,
        see protocol.encode_map_v1) live, then ``savePixelMap`` so the device keeps it."""
        blob = p.encode_map_v1(points)
        self._upload("/pixelmap.txt", source_text.encode("utf-8"))
        with self._ws("send_map_v1") as ws:
            for frame in p.frames(p.PUT_PIXEL_MAP, blob):
                ws.send(frame)
            self._wait_json(ws, "ack", 2.0)
            ws.send(json.dumps({"savePixelMap": True}))
            self._wait_json(ws, "ack", 2.0)
        return blob

    def _upload(self, path: str, data: bytes) -> None:
        """Store a file on the device (multipart POST to /edit, as its own web page does)."""
        boundary = uuid.uuid4().hex
        body = (
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="data"; filename="{path}"\r\n'
                "Content-Type: application/octet-stream\r\n\r\n"
            ).encode()
            + data
            + f"\r\n--{boundary}--\r\n".encode()
        )
        self._http("/edit", body, f"multipart/form-data; boundary={boundary}")


def discover(seconds: float = 2.0) -> list[str]:
    """Addresses of Pixelblazes on the local network.

    Listens for their discovery broadcasts and sends one probe, which every Pixelblaze answers. This computer's own
    addresses are left out: with two connections (WiFi and Ethernet) the probe comes back on the other one.
    """
    found: set[str] = set()
    mine = _local_ips()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            sock.bind(("", p.BEACON_PORT))
        except OSError:
            sock.bind(("", 0))  # another program holds the port; replies to our probe still arrive
        sock.settimeout(0.2)
        probe = b""
        me = _local_ip()
        if me:
            probe = p.beacon_packet(me, int(time.time() * 1000))
            with suppress(OSError):  # no broadcast route: passive listening still finds them
                sock.sendto(probe, ("255.255.255.255", p.BEACON_PORT))
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            try:
                data, (ip, _port) = sock.recvfrom(64)
            except TimeoutError:
                continue
            except OSError:
                break
            if ip in mine or ip.startswith("127.") or (probe and data == probe):
                continue  # this computer, or our own probe come back
            if p.parse_discovery(data) is not None:
                found.add(ip)
    finally:
        sock.close()
    return sorted(found, key=lambda a: tuple(int(x) for x in a.split(".")))


def _local_ip() -> str:
    """The address this computer uses for the local network ("" if it has none)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # no packet is sent; this picks the outgoing interface
        return str(s.getsockname()[0])
    except OSError:
        return ""
    finally:
        s.close()


def _local_ips() -> set[str]:
    """Every IPv4 address of this computer (WiFi, Ethernet, ...), as far as it can be told without extra tools."""
    ips: set[str] = set()
    host = socket.gethostname()
    with suppress(OSError):
        ips.update(str(a[4][0]) for a in socket.getaddrinfo(host, None, socket.AF_INET))
    with suppress(OSError):
        ips.update(socket.gethostbyname_ex(host)[2])
    if me := _local_ip():
        ips.add(me)
    return ips
