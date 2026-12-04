"""One log line for every connection the app makes to a Pixelblaze.

A Pixelblaze takes only a few websocket connections at a time; when they are used up (by too many at
once, or by ones a weak WiFi link left half-closed) it refuses every new one until they time out or it
restarts. To tell afterwards who was connected and why, each connection is numbered and logged when it
closes: what it was for, how long it took to open and how long it stayed, how it ended, and how many
other connections to the same device were open meanwhile. Long-lived ones (the live view) are also
logged when they open.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field

log = logging.getLogger("pbmapper.device.connections")

SLOW = 2.0  # seconds: a request slower than this is logged as a warning (the link or device is struggling)
TROUBLE_CONNECT = 1.0  # seconds: connecting slower than this (or failing) tells the live view the link struggles


@dataclass
class Conn:
    cid: int
    address: str
    kind: str  # "ws" or "http"
    what: str
    started: float = field(default_factory=time.monotonic)
    opened_in: float | None = None  # seconds to connect, once connected
    long_lived: bool = False  # meant to stay open (the live view): its length isn't a problem


_lock = threading.Lock()
_open: dict[int, Conn] = {}
_next = 0
_trouble: dict[str, float] = {}  # address -> when a request (not the live view) last connected slowly or failed


def begin(address: str, kind: str, what: str, long_lived: bool = False) -> Conn:
    """A connection is about to be opened."""
    global _next
    with _lock:
        _next += 1
        c = Conn(_next, address, kind, what, long_lived=long_lived)
        _open[c.cid] = c
        others = _others(c)
    if long_lived:
        log.info("%s #%d to %s (%s): opening, %d other(s) open", kind, c.cid, address, what, others)
    return c


def connected(c: Conn) -> None:
    c.opened_in = time.monotonic() - c.started
    if c.opened_in > TROUBLE_CONNECT and c.what != "live view":
        _trouble[c.address] = time.monotonic()
    if c.opened_in > SLOW:
        log.warning("%s #%d to %s (%s): took %.1f s to connect", c.kind, c.cid, c.address, c.what, c.opened_in)


def end(c: Conn, outcome: str = "ok", extra: str = "") -> None:
    """The connection is closed (or never opened); ``outcome`` is "ok" or what went wrong."""
    with _lock:
        _open.pop(c.cid, None)
        others = _others(c)
    if outcome != "ok" and c.what != "live view":
        _trouble[c.address] = time.monotonic()
    took = time.monotonic() - c.started
    opened = "never connected" if c.opened_in is None else f"connect {c.opened_in * 1000:.0f} ms"
    level = logging.INFO if outcome == "ok" and (took < SLOW or c.long_lived) else logging.WARNING
    if extra:
        extra = f", {extra}"
    log.log(
        level,
        "%s #%d to %s (%s): %s after %.2f s, %s%s, %d other(s) open",
        c.kind,
        c.cid,
        c.address,
        c.what,
        outcome,
        took,
        opened,
        extra,
        others,
    )


def last_trouble(address: str) -> float:
    """When a request to ``address`` (other than the live view) last connected slowly or failed; 0 if never."""
    return _trouble.get(address, 0.0)


def open_now(address: str | None = None) -> list[Conn]:
    """Connections open right now (to ``address``, or to any device)."""
    with _lock:
        return [c for c in _open.values() if address is None or c.address == address]


def _others(c: Conn) -> int:
    return sum(1 for o in _open.values() if o.address == c.address and o.cid != c.cid)
