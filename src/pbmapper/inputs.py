"""OSC and DMX from the network for the emulator's Inputs tab.

Off unless the user switches them on there. ``InputListener`` listens on:

- a UDP port for OSC (messages and bundles; int32, float32, int64, double, true and false arguments), so a
  controller app such as TouchOSC can drive the emulator with firmware 4's OSC addresses;
- Art-Net (UDP 6454, ArtDmx packets) or E1.31 / sACN (UDP 5568, the universe's multicast group) for DMX, passing on
  one universe's channels when they change (at most 40 times a second).

What it hears goes to ``on_osc(address, args, ints)`` and ``on_dmx(channels)``; the page decides what it means
(inputsTab.ts). Nothing is sent anywhere.
"""

from __future__ import annotations

import logging
import socket
import struct
import threading
import time
from collections.abc import Callable

log = logging.getLogger(__name__)

ARTNET_PORT = 6454
SACN_PORT = 5568
DMX_EVERY_S = 1 / 40

OscHandler = Callable[[str, list[float], list[bool]], None]
DmxHandler = Callable[[list[int]], None]


# ── OSC ──


def _osc_string(data: bytes, i: int) -> tuple[str, int]:
    end = data.index(b"\0", i)
    s = data[i:end].decode("utf-8", errors="replace")
    return s, (end + 4) & ~3  # padded to a multiple of 4


def parse_osc(data: bytes) -> list[tuple[str, list[float], list[bool]]]:
    """The messages in an OSC packet (a message or a bundle): address, numeric arguments, which are integers."""
    if data.startswith(b"#bundle\0"):
        out = []
        i = 16  # "#bundle\0" and the time tag
        while i + 4 <= len(data):
            (size,) = struct.unpack(">i", data[i : i + 4])
            i += 4
            if size <= 0 or i + size > len(data):
                break
            out += parse_osc(data[i : i + size])
            i += size
        return out
    address, i = _osc_string(data, 0)
    if not address.startswith("/"):
        return []
    if i >= len(data) or data[i : i + 1] != b",":
        return [(address, [], [])]
    tags, i = _osc_string(data, i)
    args: list[float] = []
    ints: list[bool] = []
    for t in tags[1:]:
        if t == "i":
            args.append(float(struct.unpack(">i", data[i : i + 4])[0]))
            ints.append(True)
            i += 4
        elif t == "f":
            args.append(float(struct.unpack(">f", data[i : i + 4])[0]))
            ints.append(False)
            i += 4
        elif t == "h":
            args.append(float(struct.unpack(">q", data[i : i + 8])[0]))
            ints.append(True)
            i += 8
        elif t == "d":
            args.append(float(struct.unpack(">d", data[i : i + 8])[0]))
            ints.append(False)
            i += 8
        elif t in "TF":
            args.append(1.0 if t == "T" else 0.0)
            ints.append(True)
        elif t == "s":
            _, i = _osc_string(data, i)  # strings aren't firmware 4 arguments: skipped
        elif t == "b":
            (size,) = struct.unpack(">i", data[i : i + 4])
            i += 4 + ((size + 3) & ~3)
        # N, I and others carry no data
    return [(address, args, ints)]


# ── DMX ──


def parse_artnet(data: bytes) -> tuple[int, list[int]] | None:
    """An ArtDmx packet's 15-bit port address (net, sub-net, universe) and channels, or None."""
    if len(data) < 18 or not data.startswith(b"Art-Net\0"):
        return None
    (opcode,) = struct.unpack("<H", data[8:10])
    if opcode != 0x5000:
        return None
    universe = data[14] | (data[15] << 8)
    (length,) = struct.unpack(">H", data[16:18])
    return universe & 0x7FFF, list(data[18 : 18 + length])


def parse_sacn(data: bytes) -> tuple[int, list[int]] | None:
    """An E1.31 data packet's universe and channels (start code 0 only), or None."""
    if len(data) < 126 or data[4:16] != b"ASC-E1.17\0\0\0":
        return None
    if struct.unpack(">I", data[18:22])[0] != 4 or struct.unpack(">I", data[40:44])[0] != 2:
        return None
    (universe,) = struct.unpack(">H", data[113:115])
    (count,) = struct.unpack(">H", data[123:125])
    if data[125] != 0:
        return None  # not DMX levels (another start code)
    return universe, list(data[126 : 125 + count])


TEST_ADDRESS = "/pbmapper/test"


def send_test_osc(port: int) -> None:
    """One OSC message to this PC's port (the Inputs tab's "Test the listener"): it arrives through the network."""
    msg = b"/pbmapper/test\x00\x00" + b",\x00\x00\x00"
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.sendto(msg, ("127.0.0.1", port))


class InputListener:
    """OSC and DMX listeners; ``configure`` starts, changes or stops them."""

    def __init__(self, on_osc: OscHandler, on_dmx: DmxHandler) -> None:
        self._on_osc = on_osc
        self._on_dmx = on_dmx
        self._lock = threading.Lock()
        self._osc: tuple[int, threading.Event, socket.socket] | None = None
        self._dmx: tuple[str, int, threading.Event, socket.socket] | None = None
        self.osc_status = "Off."
        self.dmx_status = "Off."

    def configure(self, osc_port: int, dmx: str, universe: int) -> dict[str, str]:
        """``osc_port`` 0 stops OSC; ``dmx`` 'artnet', 'sacn' or '' (off)."""
        with self._lock:
            if self._osc and self._osc[0] != osc_port:
                self._stop_osc()
            if osc_port and not self._osc:
                self._start_osc(osc_port)
            if not osc_port:
                self.osc_status = "Off."
            if self._dmx and (self._dmx[0], self._dmx[1]) != (dmx, universe):
                self._stop_dmx()
            if dmx and not self._dmx:
                self._start_dmx(dmx, universe)
            if not dmx:
                self.dmx_status = "Off."
        return {"osc": self.osc_status, "dmx": self.dmx_status}

    def stop(self) -> None:
        self.configure(0, "", 0)

    # OSC

    def _start_osc(self, port: int) -> None:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.bind(("0.0.0.0", port))
            sock.settimeout(0.5)
        except OSError as e:
            self.osc_status = (
                f"Couldn't listen on UDP port {port}: {e}. Another program may be using it; try another port."
            )
            return
        stop = threading.Event()
        self._osc = (port, stop, sock)
        self.osc_status = f"Listening for OSC on UDP port {port}."
        threading.Thread(target=self._run_osc, args=(sock, stop), name="osc", daemon=True).start()
        log.info("OSC: listening on UDP %d", port)

    def _stop_osc(self) -> None:
        if self._osc:
            self._osc[1].set()
            self._osc[2].close()
            self._osc = None

    def _run_osc(self, sock: socket.socket, stop: threading.Event) -> None:
        while not stop.is_set():
            try:
                data, _ = sock.recvfrom(65535)
            except TimeoutError:
                continue
            except OSError:
                break
            try:
                messages = parse_osc(data)
            except (ValueError, struct.error, IndexError):
                continue  # not OSC
            for address, args, ints in messages:
                self._on_osc(address, args, ints)

    # DMX

    def _start_dmx(self, protocol: str, universe: int) -> None:
        port = ARTNET_PORT if protocol == "artnet" else SACN_PORT
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("0.0.0.0", port))
            if protocol == "sacn":
                group = f"239.255.{(universe >> 8) & 255}.{universe & 255}"
                mreq = socket.inet_aton(group) + socket.inet_aton("0.0.0.0")
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
            sock.settimeout(0.5)
        except OSError as e:
            name = "Art-Net" if protocol == "artnet" else "sACN"
            self.dmx_status = f"Couldn't listen for {name} (UDP {port}): {e}. Another lighting program may be using it."
            return
        stop = threading.Event()
        self._dmx = (protocol, universe, stop, sock)
        name = "Art-Net" if protocol == "artnet" else "sACN"
        self.dmx_status = f"Listening for {name} universe {universe} (UDP {port})."
        threading.Thread(target=self._run_dmx, args=(sock, stop, protocol, universe), name="dmx", daemon=True).start()
        log.info("DMX: listening for %s universe %d", name, universe)

    def _stop_dmx(self) -> None:
        if self._dmx:
            self._dmx[2].set()
            self._dmx[3].close()
            self._dmx = None

    def _run_dmx(self, sock: socket.socket, stop: threading.Event, protocol: str, universe: int) -> None:
        parse = parse_artnet if protocol == "artnet" else parse_sacn
        last: list[int] | None = None
        sent_at = 0.0
        while not stop.is_set():
            try:
                data, _ = sock.recvfrom(1024)
            except TimeoutError:
                continue
            except OSError:
                break
            got = parse(data)
            if not got or got[0] != universe:
                continue
            channels = got[1]
            now = time.monotonic()
            if channels != last and now - sent_at >= DMX_EVERY_S:
                last, sent_at = channels, now
                self._on_dmx(channels)
