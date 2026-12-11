"""The Output Expander's channel table, as a Pixelblaze keeps it (LED type "Pixelblaze Output Expander").

Each Output Expander board has an address (0-7, set by its jumpers) and eight outputs. The Pixelblaze sends the table
with its settings (``getConfig``) as a binary frame of type 9, and takes it back the same way; this reads and writes
the same bytes its own Settings page does (checked against firmware 3.70):

    byte 0          5 (the table's format)
    then per output, 12 bytes:
        0           channel id: board address * 8 + output (0-7)
        1           type: 1 WS2812, 3 APA102 data, 4 APA102 clock
        2           colour elements: 4 for an order with W, else 3
        3           colour order (a byte code, below)
        4-5         pixels (little-endian)
        6-7         first pixel index
        8-11        data frequency (the Pixelblaze page always writes 2 MHz)
"""

from __future__ import annotations

import struct
from typing import Any

CONFIG_TYPE = 9  # the binary frame type
FORMAT = 5
WS2812, APA102_DATA, APA102_CLOCK = 1, 3, 4
TYPES = {WS2812: "WS2812", APA102_DATA: "APA102 data", APA102_CLOCK: "APA102 clock"}
ORDER_BYTES = {
    "RGB": 36,
    "RBG": 24,
    "BRG": 9,
    "BGR": 6,
    "GRB": 33,
    "GBR": 18,
    "RGBW": 228,
    "GRBW": 225,
    "WRGB": 57,
    "WGRB": 54,
}
_BYTE_ORDERS = {v: k for k, v in ORDER_BYTES.items()}
MAX_PIXELS = 1600  # per output, as the Pixelblaze page allows
FREQUENCY = 2_000_000


def unpack(data: bytes) -> list[dict[str, Any]]:
    """The table's outputs from the frame's body (after its two header bytes)."""
    out = []
    for at in range(1, len(data) - 11, 12):
        cid, kind, _elements, order, pixels, start, _freq = struct.unpack_from("<BBBBHHI", data, at)
        out.append(
            {
                "channel": cid,
                "type": kind,
                "colorOrder": _BYTE_ORDERS.get(order, "BGR"),
                "pixels": pixels,
                "start": start,
            }
        )
    return out


def validate(channels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Check a table before sending it. Raises ValueError saying what's wrong, in plain words."""
    clean = []
    seen = set()
    for c in channels:
        cid = int(c["channel"])
        if not 0 <= cid < 64:
            raise ValueError(f"Output {cid} doesn't exist (boards 0-7, outputs 0-7).")
        if cid in seen:
            raise ValueError(f"Board {cid >> 3} output {cid & 7} is listed twice.")
        seen.add(cid)
        kind = int(c["type"])
        if kind not in TYPES:
            raise ValueError(f"Board {cid >> 3} output {cid & 7}: unknown LED type {kind}.")
        order = str(c.get("colorOrder", "BGR")).upper()
        if order not in ORDER_BYTES:
            raise ValueError(f"Board {cid >> 3} output {cid & 7}: unknown colour order {order}.")
        pixels = 0 if kind == APA102_CLOCK else int(c.get("pixels", 0))
        start = int(c.get("start", 0))
        if not 0 <= pixels <= MAX_PIXELS:
            raise ValueError(f"Board {cid >> 3} output {cid & 7}: use 0 to {MAX_PIXELS} pixels.")
        if not 0 <= start <= 65535:  # a 16-bit number, as firmware 4's page stores it
            raise ValueError(f"Board {cid >> 3} output {cid & 7}: the first pixel must be 0 to 65535.")
        clean.append({"channel": cid, "type": kind, "colorOrder": order, "pixels": pixels, "start": start})
    return clean


def gap(channels: list[dict[str, Any]]) -> int | None:
    """The first pixel no output covers (the Pixelblaze page refuses such a table), or None."""
    total = sum(c["pixels"] for c in channels)
    for i in range(total):
        if not any(c["start"] <= i < c["start"] + c["pixels"] for c in channels):
            return i
    return None


def pack(channels: list[dict[str, Any]]) -> bytes:
    """The table as the Pixelblaze keeps it (validate first)."""
    body = bytearray([FORMAT])
    for c in channels:
        elements = 4 if "W" in c["colorOrder"] else 3
        body += struct.pack(
            "<BBBBHHI",
            c["channel"],
            c["type"],
            elements,
            ORDER_BYTES[c["colorOrder"]],
            c["pixels"],
            c["start"],
            FREQUENCY,
        )
    return bytes(body)
