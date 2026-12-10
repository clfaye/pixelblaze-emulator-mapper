"""A Pixelblaze's settings: which ones the app may change, and whole-device backups.

Settings are read with ``getConfig`` and written as small JSON messages, the way the device's own
Settings page does (checked against firmware 3.70). Everything that page can change can be changed here; only
the settings in ``WRITABLE`` can be written. WiFi and the Output Expander's table have their own calls in the
client. Following a leader (``leaderId``) and a remote server take control away from this app, so the page asks
before changing those, and backups include them so a bad change can be undone.

A device backup is one JSON file: the writable settings, the map (source text, stored data, Fill or
Contain) and every saved pattern as the exact file the device keeps (name, preview, bytecode and
source), so restoring needs no compiling. WiFi details are never included.
"""

from __future__ import annotations

import re
from typing import Any

BACKUP_FORMAT = "pixelblaze-mapper/device-backup"
BACKUP_VERSION = 1

LED_TYPES = {0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11}  # 10, 11: firmware 4 (WS2812 alt driver, Output Expander v4 SPI)
COLOR_ORDERS = {"RGB", "RBG", "GRB", "GBR", "BRG", "BGR", "RGBW", "GRBW", "WRGB", "WGRB"}
CPU_SPEEDS = {80, 160, 240}
SEQUENCER_MODES = {0, 1, 2}  # off, shuffle, playlist
_TIME = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$")


def _int_in(values: set[int]) -> Any:
    def check(v: Any) -> int:
        if int(v) not in values:
            raise ValueError(f"must be one of {sorted(values)}")
        return int(v)

    return check


def _num(lo: float, hi: float) -> Any:
    def check(v: Any) -> float:
        x = float(v)
        if not lo <= x <= hi:
            raise ValueError(f"must be between {lo:g} and {hi:g}")
        return x

    return check


def _text(max_len: int) -> Any:
    def check(v: Any) -> str:
        s = str(v)
        if len(s) > max_len:
            raise ValueError(f"must be at most {max_len} characters")
        return s

    return check


def _time(v: Any) -> str:
    s = str(v)
    if not _TIME.match(s):
        raise ValueError("must be a time like 22:30")
    return s


def _color_order(v: Any) -> str:
    s = str(v).upper()
    if s not in COLOR_ORDERS:
        raise ValueError(f"must be one of {sorted(COLOR_ORDERS)}")
    return s


# key -> validator. Anything else is refused.
WRITABLE: dict[str, Any] = {
    "name": _text(100),
    "brandName": _text(100),
    "pixelCount": lambda v: int(_num(1, 5000)(v)),
    "ledType": _int_in(LED_TYPES),
    "dataSpeed": lambda v: int(_num(100_000, 40_000_000)(v)),
    "colorOrder": _color_order,
    "maxBrightness": _num(0, 100),
    "brightness": _num(0, 1),
    "sequencerMode": _int_in(SEQUENCER_MODES),
    "runSequencer": bool,  # setting sequencerMode starts the sequencer; this says whether it should run
    "sequenceTimer": _num(1, 86400),
    "transitionDuration": _num(0, 3600),
    "savePatternOnButton": bool,
    "discoveryEnable": bool,
    "timezone": _text(64),
    "autoOffEnable": bool,
    "autoOffStart": _time,
    "autoOffEnd": _time,
    "cpuSpeed": _int_in(CPU_SPEEDS),
    "networkPowerSave": bool,
    "simpleUiMode": bool,
    "learningUiMode": bool,
    "mapperFit": _int_in({0, 1}),
    # boards with two outputs (pb32e): pixels on each; pixelCount is their sum
    "pixelCountO1": lambda v: int(_num(0, 5000)(v)),
    "pixelCountO2": lambda v: int(_num(0, 5000)(v)),
    # group sync: this controller's number in a group, the chip id of the one it follows (0: none), and how
    # long it waits before playing its own patterns again when that one is gone
    "nodeId": lambda v: int(_num(0, 65535)(v)),
    "leaderId": lambda v: int(_num(0, 2**32 - 1)(v)),
    "leaderGoneTimeout": _num(60, 86400),
    # sensor board readings when following: 0 prefer the leader's, 1 prefer this controller's own
    "soundSrc": _int_in({0, 1}),
    "accelSrc": _int_in({0, 1}),
    "lightSrc": _int_in({0, 1}),
    "analogSrc": _int_in({0, 1}),
    "remoteServer": _text(256),  # a websocket server that may control it ("" for none)
    "sequencerEnable": bool,  # firmware 2.x: its sequencer (shuffle) on or off
    # firmware 4
    "crashReportEnable": bool,  # send a small crash record to ElectroMage after a crash (off by default)
    "paletteTimer": _num(0.5, 600),  # seconds each palette holds while the palette override cycles
    "paletteBlendMs": _num(0, 5000),  # how long a palette change crossfades
    # firmware 4's Controls tab: the OSC server's UDP port (0 off) and DMX input, as its own page writes them
    "oscPort": lambda v: int(_num(0, 65535)(v)),
    "dmxProtocol": _int_in({0, 1, 2}),  # off, Art-Net, E1.31
    "dmxUniverse": lambda v: int(_num(0, 63999)(v)),  # E1.31: 1-63999; Art-Net: the 15-bit port address
    "dmxPersonality": _int_in({1, 2}),  # 8 bit, 16 bit
    "dmxStartChannel": lambda v: int(_num(1, 512)(v)),
    "dmxTimeout": lambda v: int(_num(0, 65535)(v)),  # ms without DMX before it plays its own patterns again
}

# Settings that take effect only after the Pixelblaze restarts.
NEEDS_RESTART = {"ledType", "dataSpeed", "cpuSpeed", "networkPowerSave"}


def validate(values: dict[str, Any]) -> dict[str, Any]:
    """Check and normalize settings to write. Raises ValueError naming the first bad one."""
    out: dict[str, Any] = {}
    for key, value in values.items():
        if key not in WRITABLE:
            raise ValueError(f"'{key}' can't be changed from this app")
        try:
            out[key] = WRITABLE[key](value)
        except (TypeError, ValueError) as e:
            raise ValueError(f"{key} {e}") from e
    return out


def writable_subset(settings: dict[str, Any]) -> dict[str, Any]:
    return {k: settings[k] for k in WRITABLE if k in settings}
