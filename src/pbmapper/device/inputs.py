"""Firmware 4's Controls tab configuration, read only: hardware inputs, their placement, remotes and bindings.

A Pixelblaze running firmware 4 sends four binary frames with its settings (after ``getConfig``), each as one
frame of ``[type, START|END flags, body]``. Their layouts aren't documented; these are read the way the device's own
page (4.0) reads them:

    type 11, placements (the "sensor file"):  byte 0 version 3, then 8-byte records:
        input type (1 button, 2 analog, 3 touch, 4 rotary), slot, x, y, z (uint16 LE, / 65536)
    type 12, remotes:  byte 0 version 1, then up to 8 records of 8 bytes: MAC (6), type (0 empty, 1 WiZmote,
        2 WiZmote clone), flags
    type 13, bindings ("routes"):  byte 0 version 1, then sections ``[section type, count, record size, records]``:
        section 1, 16-byte rows: source kind, key, slot, 0, method kind, n, comp/op, flags, 2 unused, 6 value bytes
        section 2, 36-byte OSC custom addresses: name (32, NUL padded), argument type (4, e.g. "F" or "I")
    type 14, inputs:  byte 0 version 1, then sections as above, at most 16 records each (source type 0: empty):
        1 buttons, 6 bytes: source type, pin, flags (1 invert, 2 pull-up, 4 pull-down), debounce ms,
          hold time in 100 ms, threshold (/ 255). Button 0 is the board's own button.
        2 analogs and 3 touch pads, 12 bytes: source type, pin or channel, flags (1 invert, 2 no clamp), quantize,
          hysteresis (/ 255), 1 unused, filter ms (uint16), scale (uint16 / 4096), offset (int16 / 32768)
        4 rotaries, 4 bytes: source type, pin A, pin B, flags (1 swap, 2 pull-up)

Writing them back is possible (the page sends the same frames), but isn't done here: this app shows the
configuration and leaves changes to the device's own Controls tab. The OSC port and DMX settings are ordinary
settings (``oscPort``, ``dmx*`` in settings.py).
"""

from __future__ import annotations

import struct
from typing import Any

SENSORS, REMOTES, ROUTES, INPUTS = 11, 12, 13, 14
TYPES = (SENSORS, REMOTES, ROUTES, INPUTS)


class ConfigError(ValueError):
    pass


def _sections(body: bytes, what: str) -> list[tuple[int, int, int, bytes]]:
    out: list[tuple[int, int, int, bytes]] = []
    at = 1
    while at < len(body):
        if at + 3 > len(body):
            raise ConfigError(f"The device's {what} is truncated.")
        kind, count, size = body[at], body[at + 1], body[at + 2]
        end = at + 3 + count * size
        if end > len(body):
            raise ConfigError(f"The device's {what} is truncated.")
        out.append((kind, count, size, body[at + 3 : end]))
        at = end
    return out


def _records(count: int, size: int, data: bytes, want: int) -> list[bytes]:
    """Each record padded or cut to ``want`` bytes (newer firmware may add fields at the end)."""
    return [data[i * size : i * size + size][:want].ljust(want, b"\0") for i in range(count)]


def _version(body: bytes, what: str, version: int) -> None:
    if not body:
        raise ConfigError(f"The device's {what} is empty.")
    if body[0] != version:
        raise ConfigError(f"The device's {what} is version {body[0]}; this app reads version {version}.")


def parse_sensors(body: bytes) -> list[dict[str, Any]]:
    _version(body, "placements", 3)
    if (len(body) - 1) % 8:
        raise ConfigError("The device's placements are truncated.")
    out = []
    for at in range(1, len(body), 8):
        kind, slot, x, y, z = struct.unpack_from("<BBHHH", body, at)
        out.append({"inputType": kind, "slot": slot, "x": x / 65536, "y": y / 65536, "z": z / 65536})
    return out


def parse_remotes(body: bytes) -> list[dict[str, Any]]:
    _version(body, "remotes", 1)
    out = []
    for at in range(1, min(len(body) - 7, 1 + 8 * 8), 8):
        rec = body[at : at + 8]
        if rec[6]:
            out.append({"mac": ":".join(f"{b:02x}" for b in rec[:6]), "type": rec[6], "flags": rec[7]})
    return out


def parse_routes(body: bytes) -> dict[str, Any]:
    _version(body, "bindings", 1)
    rows: list[dict[str, Any]] = []
    addresses: list[dict[str, str]] = []
    for kind, count, size, data in _sections(body, "bindings"):
        if kind == 1:
            rows.extend(
                {
                    "source": {"kind": r[0], "key": r[1], "slot": r[2]},
                    "method": {"kind": r[4], "n": r[5], "compOrOp": r[6], "flags": r[7]},
                    "value": list(r[10:16]),
                }
                for r in _records(count, size, data, 16)
            )
        elif kind == 2:
            for r in _records(count, size, data, 36):
                name, typ = r[:32].split(b"\0")[0], r[32:].split(b"\0")[0]
                addresses.append({"address": name.decode("latin-1"), "type": typ.decode("latin-1")})
    return {"rows": rows, "addresses": addresses}


def _button(r: bytes) -> dict[str, Any]:
    return {
        "sourceType": r[0],
        "pin": r[1],
        "invert": bool(r[2] & 1),
        "pullUp": bool(r[2] & 2),
        "pullDown": bool(r[2] & 4),
        "debounceMs": r[3],
        "holdMs": r[4] * 100,
        "threshold": r[5] / 255,
    }


def _level(r: bytes) -> dict[str, Any]:
    filter_ms, scale, offset = struct.unpack_from("<HHh", r, 6)
    return {
        "sourceType": r[0],
        "pin": r[1],
        "invert": bool(r[2] & 1),
        "clamp": not r[2] & 2,
        "quantize": r[3],
        "hysteresis": r[4] / 255,
        "filterMs": filter_ms,
        "scale": scale / 4096,
        "offset": offset / 32768,
    }


def _rotary(r: bytes) -> dict[str, Any]:
    return {"sourceType": r[0], "pinA": r[1], "pinB": r[2], "swap": bool(r[3] & 1), "pullUp": bool(r[3] & 2)}


_INPUT_SECTIONS = {1: ("buttons", 6, _button), 2: ("analogs", 12, _level), 3: ("touches", 12, _level)}
_INPUT_SECTIONS[4] = ("rotaries", 4, _rotary)


def parse_inputs(body: bytes) -> dict[str, list[dict[str, Any] | None]]:
    """Each kind's slots in order; an empty slot is None (so slot numbers stay as the device counts them)."""
    _version(body, "inputs", 1)
    out: dict[str, list[dict[str, Any] | None]] = {"buttons": [], "analogs": [], "touches": [], "rotaries": []}
    for kind, count, size, data in _sections(body, "inputs"):
        if kind not in _INPUT_SECTIONS:
            continue
        name, want, read = _INPUT_SECTIONS[kind]
        out[name] = [read(r) if r[0] else None for r in _records(count, size, data, want)[:16]]
    return out


def parse(frames: dict[int, bytes]) -> dict[str, Any]:
    """The four frames' bodies (without the 2-byte frame header) -> one JSON-friendly dict. A frame that didn't
    come or couldn't be read is None, with the reason in ``problems``."""
    out: dict[str, Any] = {"placements": None, "remotes": None, "routes": None, "inputs": None, "problems": []}
    readers = (
        (SENSORS, "placements", parse_sensors),
        (REMOTES, "remotes", parse_remotes),
        (ROUTES, "routes", parse_routes),
        (INPUTS, "inputs", parse_inputs),
    )
    for t, key, read in readers:
        if t not in frames:
            continue
        try:
            out[key] = read(frames[t])
        except (ConfigError, struct.error, IndexError) as e:
            out["problems"].append(str(e))
    return out
