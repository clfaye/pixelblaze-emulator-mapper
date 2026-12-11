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
from collections.abc import Callable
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


# -- the editable model, written back the way firmware 4's page writes it ---------------------------------------------
#
# The page (4.0) keeps each frame as an in-memory "file" and, on every edit, sends the whole file again as its own
# binary frame (no length prefix, no save command; the device acknowledges it). These functions hold the same fields
# the page holds (``source1``/``source2``, ``holdMs100``, empty slots as None, unknown sections kept as they came) so
# a file read and written back is byte for byte the same.

MAX_SLOTS = 16  # inputs of one kind, and placements
MAX_REMOTES = 8
MAX_ROWS = 255  # bindings, and OSC addresses
NAME_MAX = 31


def _u8(v: Any, lo: int = 0, hi: int = 255) -> int:
    return max(lo, min(hi, round(float(v))))


def _other(sections: list[tuple[int, int, int, bytes]], known: set[int]) -> list[dict[str, Any]]:
    return [{"kind": k, "count": c, "size": s, "data": d.hex()} for k, c, s, d in sections if k not in known]


def _pack_other(other: list[dict[str, Any]]) -> bytes:
    out = b""
    for o in other:
        data = bytes.fromhex(str(o["data"]))
        out += bytes([int(o["kind"]), int(o["count"]), int(o["size"])]) + data
    return out


def model_placements(body: bytes) -> list[dict[str, Any]]:
    _version(body, "placements", 3)
    return [
        {"inputType": t, "slot": s, "x": x / 65536, "y": y / 65536, "z": z / 65536}
        for t, s, x, y, z in (struct.unpack_from("<BBHHH", body, at) for at in range(1, len(body) - 7, 8))
    ]


def _q16(v: Any) -> int:
    return min(65535, max(0, round(65536 * float(v))))


def pack_placements(rows: list[dict[str, Any]]) -> bytes:
    if len(rows) > MAX_SLOTS:
        raise ConfigError(f"At most {MAX_SLOTS} placements.")
    return bytes([3]) + b"".join(
        struct.pack("<BBHHH", _u8(r["inputType"]), _u8(r["slot"]), _q16(r["x"]), _q16(r["y"]), _q16(r.get("z", 0.5)))
        for r in rows
    )


def model_remotes(body: bytes) -> list[dict[str, Any] | None]:
    _version(body, "remotes", 1)
    out: list[dict[str, Any] | None] = []
    for at in range(1, min(len(body) - 7, 1 + 8 * MAX_REMOTES), 8):
        rec = body[at : at + 8]
        out.append({"mac": ":".join(f"{b:02x}" for b in rec[:6]), "type": rec[6], "flags": rec[7]} if rec[6] else None)
    return out


def pack_remotes(slots: list[dict[str, Any] | None]) -> bytes:
    slots = list(slots[:MAX_REMOTES])
    while slots and not slots[-1]:
        slots.pop()
    out = bytes([1])
    for r in slots:
        if not r:
            out += bytes(8)
            continue
        mac = bytes(int(x, 16) for x in str(r["mac"]).split(":"))
        if len(mac) != 6:
            raise ConfigError(f"Not a remote's address: {r['mac']}")
        out += mac + bytes([_u8(r["type"]), _u8(r.get("flags", 0))])
    return out


def model_routes(body: bytes) -> dict[str, Any]:
    _version(body, "bindings", 1)
    sections = _sections(body, "bindings")
    rows: list[dict[str, Any]] = []
    addresses: list[dict[str, str]] = []
    for kind, count, size, data in sections:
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
    return {"rows": rows, "addresses": addresses, "otherSections": _other(sections, {1, 2})}


def pack_routes(routes: dict[str, Any]) -> bytes:
    rows = list(routes.get("rows") or [])
    addresses = list(routes.get("addresses") or [])
    while addresses and not addresses[-1].get("address"):
        addresses.pop()
    if len(rows) > MAX_ROWS or len(addresses) > MAX_ROWS:
        raise ConfigError(f"At most {MAX_ROWS} bindings and {MAX_ROWS} OSC addresses.")
    out = bytes([1])
    if rows:
        out += bytes([1, len(rows), 16])
        for r in rows:
            s, m = r["source"], r["method"]
            value = bytes(_u8(b) for b in list(r.get("value") or [])[:6]).ljust(6, b"\0")
            out += bytes([_u8(s["kind"]), _u8(s["key"]), _u8(s["slot"]), 0])
            out += bytes([_u8(m["kind"]), _u8(m.get("n", 0)), _u8(m.get("compOrOp", 0)), _u8(m.get("flags", 0)), 0, 0])
            out += value
    if addresses:
        out += bytes([2, len(addresses), 36])
        for a in addresses:
            name, typ = str(a.get("address", "")), str(a.get("type", ""))
            if len(name) > NAME_MAX:
                raise ConfigError(f"OSC address {name!r} is longer than {NAME_MAX} characters.")
            out += name.encode("latin-1").ljust(32, b"\0") + typ[:3].encode("latin-1").ljust(4, b"\0")
    return out + _pack_other(routes.get("otherSections") or [])


def _m_button(r: bytes) -> dict[str, Any]:
    return {
        "sourceType": r[0],
        "source1": r[1],
        "invert": bool(r[2] & 1),
        "pullUp": bool(r[2] & 2),
        "pullDown": bool(r[2] & 4),
        "debounceMs": r[3],
        "holdMs100": r[4],
        "threshold": r[5] / 255,
    }


def _p_button(b: dict[str, Any]) -> bytes:
    flags = (1 if b.get("invert") else 0) | (2 if b.get("pullUp") else 0) | (4 if b.get("pullDown") else 0)
    return bytes(
        [
            _u8(b["sourceType"]),
            _u8(b["source1"]),
            flags,
            _u8(b.get("debounceMs", 30)),
            _u8(b.get("holdMs100", 10)),
            _u8(255 * float(b.get("threshold", 0.5))),
        ]
    )


def _m_level(r: bytes) -> dict[str, Any]:
    filter_ms, scale, offset = struct.unpack_from("<HHh", r, 6)
    return {
        "sourceType": r[0],
        "source1": r[1],
        "invert": bool(r[2] & 1),
        "clamp": not r[2] & 2,
        "quantize": r[3],
        "hysteresis": r[4] / 255,
        "filterMs": filter_ms,
        "scale": scale / 4096,
        "offset": offset / 32768,
    }


def _p_level(a: dict[str, Any]) -> bytes:
    flags = (1 if a.get("invert") else 0) | (0 if a.get("clamp", True) else 2)
    head = bytes(
        [
            _u8(a["sourceType"]),
            _u8(a["source1"]),
            flags,
            _u8(a.get("quantize", 0)),
            _u8(255 * float(a.get("hysteresis", 0))),
        ]
    )
    filter_ms = max(0, min(65535, round(float(a.get("filterMs", 50)))))
    scale = max(0, min(65535, round(4096 * float(a.get("scale", 1)))))
    offset = max(-32768, min(32767, round(32768 * float(a.get("offset", 0)))))
    return head + bytes(1) + struct.pack("<HHh", filter_ms, scale, offset)


def _m_rotary(r: bytes) -> dict[str, Any]:
    return {"sourceType": r[0], "source1": r[1], "source2": r[2], "swap": bool(r[3] & 1), "pullUp": bool(r[3] & 2)}


def _p_rotary(r: dict[str, Any]) -> bytes:
    flags = (1 if r.get("swap") else 0) | (2 if r.get("pullUp") else 0)
    return bytes([_u8(r["sourceType"]), _u8(r["source1"]), _u8(r["source2"]), flags])


_MODEL_INPUTS = {
    1: ("buttons", 6, _m_button, _p_button),
    2: ("analogs", 12, _m_level, _p_level),
    3: ("touches", 12, _m_level, _p_level),
    4: ("rotaries", 4, _m_rotary, _p_rotary),
}


def model_inputs(body: bytes) -> dict[str, Any]:
    _version(body, "inputs", 1)
    sections = _sections(body, "inputs")
    out: dict[str, Any] = {"buttons": [], "analogs": [], "touches": [], "rotaries": []}
    for kind, count, size, data in sections:
        if kind in _MODEL_INPUTS:
            name, want, read, _ = _MODEL_INPUTS[kind]
            out[name] = [read(r) if r[0] else None for r in _records(count, size, data, want)[:MAX_SLOTS]]
    if out["buttons"]:
        out["buttons"][0] = None  # the board's own button: the device keeps it (the page never writes it)
    out["otherSections"] = _other(sections, set(_MODEL_INPUTS))
    return out


def pack_inputs(inp: dict[str, Any]) -> bytes:
    out = bytes([1])
    for kind, (name, size, _, write) in _MODEL_INPUTS.items():
        slots = list(inp.get(name) or [])[:MAX_SLOTS]
        if kind == 1 and slots:
            slots[0] = None  # written as zeros, as the page does
        while slots and not slots[-1]:
            slots.pop()
        if not slots:
            continue
        out += bytes([kind, len(slots), size]) + b"".join(write(s) if s else bytes(size) for s in slots)
    return out + _pack_other(inp.get("otherSections") or [])


MODEL_PARTS: dict[int, tuple[str, Callable[[bytes], Any], Callable[[Any], bytes]]] = {
    SENSORS: ("placements", model_placements, pack_placements)
}
MODEL_PARTS[REMOTES] = ("remotes", model_remotes, pack_remotes)
MODEL_PARTS[ROUTES] = ("routes", model_routes, pack_routes)
MODEL_PARTS[INPUTS] = ("inputs", model_inputs, pack_inputs)


def model(frames: dict[int, bytes]) -> dict[str, Any]:
    """The four frames' bodies -> the editable model (``placements``, ``remotes``, ``routes``, ``inputs``; a frame
    that didn't come or couldn't be read is None, with the reason in ``problems``)."""
    out: dict[str, Any] = {"placements": None, "remotes": None, "routes": None, "inputs": None, "problems": []}
    for t, (key, read, _) in MODEL_PARTS.items():
        if t in frames:
            try:
                out[key] = read(frames[t])
            except (ConfigError, struct.error, IndexError) as e:
                out["problems"].append(str(e))
    return out


def pack(parts: dict[str, Any]) -> dict[int, bytes]:
    """The parts of the model given (any of placements, remotes, routes, inputs) -> {frame type: body}."""
    out: dict[int, bytes] = {}
    for t, (key, _, write) in MODEL_PARTS.items():
        if key in parts and parts[key] is not None:
            try:
                out[t] = write(parts[key])
            except (KeyError, TypeError, ValueError) as e:
                raise ConfigError(f"The {key} can't be saved: {e}") from e
    return out
