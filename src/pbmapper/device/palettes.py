"""Firmware 4's palette list (its Palettes tab), as a Pixelblaze keeps it.

Firmware 4 has eleven built-in palettes (ids 0-10) that can be switched off, and palettes the user makes (shown with
ids 1000 + their own id). The device sends the list with its settings (``getConfig``) as a binary frame of type 10, and
takes a whole new list back the same way. This reads and writes the same bytes its own page does (read from the page
of firmware 4.0; all numbers little-endian):

    0-3         file version (1)
    4-11        the built-in palettes switched off: a bit per id, bit (id & 7) of byte (id >> 3)
    12-15       the id the next user palette gets
    16-19       how many user palettes follow
    then per user palette:
        0-3     its id
        4-35    its name, UTF-8, at most 31 bytes, zero-padded
        36-39   how many colour stops (at most 16)
        then per stop four 32-bit floats: position, red, green, blue (0..1)

When the page sends a new list it puts the list's length (4 bytes) in front of it; the device's own frame has none.
"""

from __future__ import annotations

import struct
from typing import Any

CONFIG_TYPE = 10  # the binary frame type
FILE_VERSION = 1
HEADER = 20
RECORD = 40  # a user palette's fixed part, before its stops
MAX_STOPS = 16
MAX_NAME_BYTES = 31
MAX_USER = 64  # not a device limit; keeps a list within a few frames
BUILTIN_IDS = range(11)
USER_ID_BASE = 1000  # how the device numbers user palettes in the palette override


def empty() -> dict[str, Any]:
    """A device that never changed its palettes: all built-ins on, no user palettes."""
    return {"fileVersion": FILE_VERSION, "disabled": [], "nextUserId": 0, "user": []}


def _clamp01(v: float) -> float:
    return 0.0 if v != v or v < 0 else 1.0 if v > 1 else v  # NaN -> 0, as the page reads them


def unpack(data: bytes) -> dict[str, Any]:
    """The list from the frame's body (after its two header bytes; pieces joined). Short or cut-off data reads as
    far as it goes, like the device's page."""
    if len(data) < HEADER:
        return empty()
    version, *bits = struct.unpack_from("<I8B", data, 0)
    next_id, count = struct.unpack_from("<II", data, 12)
    disabled = [8 * i + b for i, byte in enumerate(bits) for b in range(8) if byte & (1 << b)]
    user = []
    at = HEADER
    for _ in range(count):
        if at + RECORD > len(data):
            break
        pid = struct.unpack_from("<I", data, at)[0]
        raw = data[at + 4 : at + 36]
        name = raw.split(b"\0", 1)[0].decode("utf-8", "replace")
        n = struct.unpack_from("<I", data, at + 36)[0]
        end = at + RECORD + 16 * n
        if end > len(data):
            break
        stops: list[float] = []
        for k in range(min(n, MAX_STOPS)):
            pos, r, g, b = struct.unpack_from("<4f", data, at + RECORD + 16 * k)
            stops += [_clamp01(pos), r, g, b]
        user.append({"id": pid, "name": name, "stops": stops})
        at = end
    return {"fileVersion": version, "disabled": disabled, "nextUserId": next_id, "user": user}


def _name_bytes(name: str) -> bytes:
    """At most 31 bytes of UTF-8, not cutting a character in half."""
    b = name.encode("utf-8")[:MAX_NAME_BYTES]
    return b.decode("utf-8", "ignore").encode("utf-8")


def validate(config: dict[str, Any]) -> dict[str, Any]:
    """Check a list before sending it. Raises ValueError saying what's wrong, in plain words."""
    disabled = sorted({int(i) for i in config.get("disabled", [])})
    for i in disabled:
        if not 0 <= i < 64:
            raise ValueError(f"There is no built-in palette {i}.")
    user = []
    seen = set()
    for u in config.get("user", []):
        pid = int(u["id"])
        name = str(u.get("name", "")).strip()
        if not 0 <= pid < 2**31:
            raise ValueError(f"Palette id {pid} is out of range.")
        if pid in seen:
            raise ValueError(f"Two palettes have the id {pid}.")
        seen.add(pid)
        if not name:
            raise ValueError("Give every palette a name.")
        stops = [float(v) for v in u.get("stops", [])]
        if len(stops) % 4 or not stops:
            raise ValueError(f'"{name}": a palette needs one or more colour stops (position, red, green, blue).')
        if len(stops) > 4 * MAX_STOPS:
            raise ValueError(f'"{name}" has {len(stops) // 4} colour stops; the Pixelblaze keeps at most {MAX_STOPS}.')
        if any(not 0 <= v <= 1 for v in stops):
            raise ValueError(f'"{name}": positions and colours must be 0 to 1.')
        user.append({"id": pid, "name": _name_bytes(name).decode("utf-8"), "stops": stops})
    if len(user) > MAX_USER:
        raise ValueError(f"That's {len(user)} palettes of your own; this app sends at most {MAX_USER}.")
    next_id = max(int(config.get("nextUserId", 0)), max(seen, default=-1) + 1)
    return {"fileVersion": FILE_VERSION, "disabled": disabled, "nextUserId": next_id, "user": user}


def pack(config: dict[str, Any]) -> bytes:
    """The list as the device keeps it (validate first): what its getConfig frame carries."""
    bits = bytearray(8)
    for i in config["disabled"]:
        bits[i >> 3] |= 1 << (i & 7)
    body = bytearray(struct.pack("<I", config["fileVersion"]) + bits)
    body += struct.pack("<II", config["nextUserId"], len(config["user"]))
    for u in config["user"]:
        stops = u["stops"]
        body += struct.pack("<I", u["id"]) + _name_bytes(u["name"]).ljust(32, b"\0")
        body += struct.pack("<I", len(stops) // 4) + struct.pack(f"<{len(stops)}f", *stops)
    return bytes(body)


def pack_for_sending(config: dict[str, Any]) -> bytes:
    """What the device's page sends to store a list: its length, then the list."""
    body = pack(config)
    return struct.pack("<I", len(body)) + body
