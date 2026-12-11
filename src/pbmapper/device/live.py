"""What the Pixelblaze is showing right now: its live LED colours, for the app's preview panes.

Asked with ``{"sendUpdates": true}`` (as its own web page does for the preview strip), a Pixelblaze
streams binary preview frames until told ``false``: type byte 5, then R, G, B for each preview pixel in
wiring order (checked on firmware 3.70: with 372 pixels every pixel is sent). It sends a frame for every
other frame it draws (measured on firmware 3.70: a steady 23.4 fps while drawing 46.9), about 48 KB/s at
700 pixels, and a status message about once a second with the frame rate it draws (``fps``).

The live view climbs to that stream gently, the way its own web page uses it once there:

- it starts with one frame at a time (updates on, first frame, off) at 1, 2, 4 and 8 frames a second,
  a second at each while the link stays healthy;
- then it switches updates on and leaves them on (the stream), learns how fast the Pixelblaze actually
  sends, and judges the link against that, not against the frame rate the Pixelblaze draws;
- when the link struggles (frames stop or fall behind, websocket pings take several times longer than
  usual for a while, other requests to the device get slow) it steps down: long bursts (a second on, a
  second off; then a second on, three off), then one frame at a time at 4 and 1 a second.

A single stumble (a pattern switch stalls the Pixelblaze for a second or two) steps down only briefly.
A level that fails twice within a minute is held off for a minute, twice as long after each further
failure, so it doesn't keep climbing back into what the link can't carry. If even 1 frame a second
struggles, or the connection keeps dropping, it pauses: it tries again on its own every few minutes
(PAUSED_RETRY), from the bottom, or at once on ``resume``. While any other request talks to
the device it asks for nothing (one conversation at a time). Reconnects wait longer each time, and a new
connection is only opened once the old one is closed.
"""

from __future__ import annotations

import contextlib
import itertools
import json
import logging
import statistics
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from websockets.sync.client import ClientConnection, connect

from pbmapper.device import client as device_client
from pbmapper.device import connlog

log = logging.getLogger(__name__)

PREVIEW_FRAME = 5


@dataclass(frozen=True)
class Level:
    """One way of asking for frames: ``poll`` (one at a time, ``fps`` a second), ``burst`` (updates on for
    ``on`` seconds, off for ``off``) or ``stream`` (on and left on)."""

    kind: str
    fps: float = 0.0
    on: float = 0.0
    off: float = 0.0

    def __str__(self) -> str:
        if self.kind == "stream":
            return "full stream"
        if self.kind == "burst":
            return f"bursts ({self.on:g} s on, {self.off:g} s off)"
        return f"{self.fps:g} fps, one at a time"


LEVELS = (
    Level("poll", fps=1.0),
    Level("poll", fps=2.0),
    Level("poll", fps=4.0),
    Level("poll", fps=8.0),
    Level("burst", on=1.0, off=3.0),
    Level("burst", on=1.0, off=1.0),
    Level("stream"),
)
STREAM = len(LEVELS) - 1
START = 0
CLIMB = {0: 1, 1: 2, 2: 3, 3: STREAM, 4: 5, 5: STREAM}  # the next level up (straight from 8 fps to the stream)
DROP = {STREAM: 5, 5: 4, 4: 2, 3: 2, 2: 0, 1: 0}  # the next level down when the link struggles

# -- how the level is chosen (see RateControl) -------------------------------------------------------
POLL_CLEAN = 1.0  # seconds clean at a one-at-a-time level before climbing
UP_AFTER = 3.0  # seconds clean at a burst level, or after a stumble, before climbing
LEARN = 3.0  # seconds of streaming that set how fast the Pixelblaze actually sends
RELEARN_CHANGE = 0.2  # relearn when the device's frame rate changes by more than this share (new pattern)
JUDGE_SPAN = 2.0  # seconds of frames judged together one at a time (longer at low rates: at least 3 frames)
STREAM_SPAN = 4.0  # ...streaming (a 1 s gap, like a pattern switch, is then 75% rather than half)
BURST_CYCLES = 2  # ...in bursts: whole on/off cycles, never a window that falls in the "off" part
BEHIND_POLL = 0.4  # one at a time: fewer than this share of the frames asked (the asking itself limits it)
BEHIND_BURST = 0.5  # bursts: fewer than this share of the stream's rate times the on-share (lumpy by nature)
BEHIND_STREAM = 0.7  # stream: fewer than this share of what the Pixelblaze was sending
STALL = 1.0  # stream: no frame for this many seconds (or 4 of its frame times, if longer)
# Frames alone don't decide: while pings stay at their usual value and requests connect quickly, the WiFi is
# fine and a dip in frames is the Pixelblaze (a pattern switch, a busy moment), so the live view stays put.
TROUBLE_FRESH = 10.0  # seconds a slow request elsewhere keeps counting as "the link is struggling"
LONG_STALL = 6.0  # no frame for this long counts even while pings look healthy
NOTE_EVERY = 30.0  # seconds between log notes about frame dips on a healthy link
RTT_FACTOR = 4.0  # a websocket ping round trip this many times the best seen...
RTT_MARGIN = 0.15  # ...and at least this many seconds over it counts as high (10 ms -> 300 ms seen when overloaded)
RTT_HIGH_POLL = 2  # high round trips in a row that count as trouble below the stream
RTT_HIGH_STREAM = 4  # streaming, pings alone must stay high this long (seconds) to count...
RTT_HIGH_WITH_FRAMES = 2  # ...or this long while frames also slow down
FAILS_TO_HOLD = 2  # a level failing this many times within HOLD_WINDOW is held off...
HOLD_WINDOW = 60.0
HOLD = 60.0  # ...for this many seconds, twice as long after each further failure...
HOLD_MAX = 300.0  # ...up to this
STREAM_TRUSTED = 30.0  # seconds of clean streaming that forget the stream's failures
SLOW_AFTER = 5.0  # this long after first stepping down from the stream: tell the user the WiFi is slow...
STREAM_SETTLED = 10.0  # ...until the stream has run cleanly this long again
PAUSE_AFTER = 15.0  # at the lowest level and still struggling this long: pause (outlasts the ~10 s stalls seen)
DROPS_TO_PAUSE = 3  # connections lost or refused within DROP_SPAN seconds before pausing
DROP_SPAN = 60.0
PAUSED_RETRY = 180.0  # paused: try again on its own this many seconds later (from the bottom of the ladder)

# -- how frames are asked for ------------------------------------------------------------------------
FRAME_WAIT = 1.0  # polling: seconds to wait for a frame after asking
TICK = 0.1  # seconds between checks while waiting for frames
RTT_EVERY = 1.0  # seconds between websocket pings (a few bytes: costs the link nothing)
RTT_WAIT = 2.0  # a ping not answered in this many seconds counts as a high round trip
STATUS_EVERY = 1.0  # seconds between frame-rate updates to the page
RETRY_WAITS = (2.0, 4.0, 8.0, 16.0)  # seconds before reconnecting, longer after each failure in a row
SUMMARY_EVERY = 30.0  # seconds between the log's live-view summaries

Feed = Callable[[bytes], None]
StatusFeed = Callable[[dict[str, Any]], None]
VarsFeed = Callable[[dict[str, Any]], None]
# Status message fields kept for the page (as the Pixelblaze's own status menu shows them): frames a second, pattern
# memory, expansion boards (bit 1 sensor board, bit 2 six-axis), pattern kind (0 none, 1-3 1D-3D), uptime (ms), storage.
STAT_KEYS = ("fps", "mem", "exp", "renderType", "uptime", "storageSize", "storageUsed", "vmerr")
OUTBOX_MAX = 20  # messages waiting to go out on the live connection (older ones are dropped first)


def program_news(data: dict[str, Any]) -> dict[str, Any] | None:
    """What a status message says about the playing pattern and the sequencer, or None if nothing.

    A Pixelblaze tells every open connection when the pattern changes, the sequencer pauses or carries on, or the
    playlist moves on (seen on firmware 4: ``{"activeProgram": {...}, "sequencerMode", "runSequencer", "playlist":
    {"position", "remainingMs", ...}}``), so the page can follow it without asking. Keys: ``activeProgramId``,
    ``activeProgramName``, ``mode``, ``running``, ``position``, ``remainingMs`` (only those the message has)."""
    out: dict[str, Any] = {}
    active = data.get("activeProgram")
    if isinstance(active, dict) and active.get("activeProgramId"):
        out["activeProgramId"] = str(active["activeProgramId"])
        if isinstance(active.get("name"), str):
            out["activeProgramName"] = active["name"]
    if not out and "pixelCount" in data:
        return None  # the settings answer to getConfig: the page reads those itself
    if isinstance(data.get("sequencerMode"), int | float):
        out["mode"] = int(data["sequencerMode"])
    if isinstance(data.get("runSequencer"), bool):
        out["running"] = data["runSequencer"]
    elif isinstance(data.get("sequencerEnable"), bool):  # firmware 2.x: shuffling on or off
        out["running"] = data["sequencerEnable"]
    pl = data.get("playlist")
    if isinstance(pl, dict) and isinstance(pl.get("position"), int | float):
        out["position"] = int(pl["position"])
        if isinstance(pl.get("remainingMs"), int | float):
            out["remainingMs"] = float(pl["remainingMs"])
    return out or None


def preview_colors(frame: bytes) -> bytes | None:
    """The RGB bytes of a preview frame, or None if this isn't one."""
    if len(frame) < 4 or frame[0] != PREVIEW_FRAME:
        return None
    body = frame[1:]
    return body[: len(body) - len(body) % 3]


@dataclass
class Failure:
    """A level that failed: how often lately, and until when it is held off (0: not held)."""

    count: int
    last: float
    hold: float = 0.0
    until: float = 0.0


@dataclass
class RateControl:
    """Picks the live view's level (see LEVELS) from every frame and ping (no sockets: easy to test)."""

    level: int = START
    device_fps: float | None = None  # what the device says it draws
    stream_fps: float | None = None  # what it actually sends when streaming (learned)
    learned_at_device_fps: float | None = None
    learn_until: float = 0.0
    paused: str = ""  # why the live view paused, "" while it runs
    arrivals: deque[float] = field(default_factory=deque)  # arrival times, the last few seconds
    changed_at: float = 0.0  # when the level last changed (or judging restarted)
    clean_since: float = 0.0  # since when nothing has looked wrong
    struggling_since: float | None = None  # at the lowest level, since when it has struggled
    struggled_at: float | None = None  # when it last stepped down from the stream (None: back at it since)
    trouble_seen: float = 0.0  # the last slow request already acted on (connlog.last_trouble)
    dip_noted_at: float = -1e9  # when a frame dip on a healthy link was last noted in the log
    drops: deque[float] = field(default_factory=deque)
    failures: dict[int, Failure] = field(default_factory=dict)
    best_rtt: float | None = None  # the quickest websocket ping round trip seen (seconds)
    last_rtt: float | None = None
    rtt_high: int = 0  # high round trips in a row

    # -- what it is doing --------------------------------------------------------------------------
    @property
    def current(self) -> Level:
        return LEVELS[self.level]

    @property
    def mode(self) -> str:
        return self.current.kind

    @property
    def target(self) -> float | None:
        """Frames a second asked for one at a time; None for bursts and the stream."""
        return self.current.fps if self.mode == "poll" else None

    @property
    def ceiling(self) -> str | None:
        """The lowest level above this one that is held off, for the log."""
        held = [k for k, f in self.failures.items() if k > self.level and f.until > time.monotonic()]
        return str(LEVELS[min(held)]) if held else None

    def expected(self) -> float | None:
        """Frames a second that should arrive at this level (None: not known yet)."""
        lv = self.current
        if lv.kind == "poll":
            return lv.fps
        rate = self.stream_fps or (self.device_fps / 2 if self.device_fps else None)
        if lv.kind == "burst":
            return rate * lv.on / (lv.on + lv.off) if rate else None
        return self.stream_fps  # stream: unknown until learned

    def slow_at(self, now: float) -> bool:
        """Is the WiFi link known to be slow? Paused, or it first stepped down from the stream a while ago and
        the stream hasn't run cleanly since (a brief dip, like a pattern switch, doesn't count)."""
        if self.paused:
            return True
        return self.struggled_at is not None and now - self.struggled_at >= SLOW_AFTER

    @property
    def slow(self) -> bool:
        return self.slow_at(time.monotonic())

    # -- what it sees ------------------------------------------------------------------------------
    def begin(self, now: float, trouble_seen: float = 0.0) -> None:
        """A connection (re)started, or another request just finished: judge afresh from now on."""
        self.changed_at = self.clean_since = now
        self.trouble_seen = max(self.trouble_seen, trouble_seen)
        self.rtt_high = 0
        if self.level == STREAM:
            self.learn_until = now + LEARN

    def frame(self, now: float) -> None:
        self.arrivals.append(now)
        while self.arrivals and now - self.arrivals[0] > 4.0:
            self.arrivals.popleft()

    def shown(self, now: float, span: float = 1.0) -> float:
        """Frames a second that arrived over the last ``span`` seconds."""
        return sum(1 for t in self.arrivals if now - t <= span) / span

    def device(self, fps: float, now: float) -> None:
        """The device reported the frame rate it draws (a new pattern changes it: learn the stream again)."""
        old = self.learned_at_device_fps
        self.device_fps = fps
        if self.level == STREAM and old and abs(fps - old) > RELEARN_CHANGE * old:
            self.learn_until = now + LEARN

    def rtt(self, seconds: float | None) -> None:
        """A websocket ping came back after ``seconds`` (None: it didn't come back in time)."""
        if seconds is not None and seconds < 0.002:
            return  # quicker than WiFi can answer: not a real round trip
        self.last_rtt = seconds
        if seconds is not None:
            self.best_rtt = seconds if self.best_rtt is None else min(self.best_rtt, seconds)
        best = self.best_rtt
        if best is None:
            return  # no pong ever: the device may not answer pings; judge by frames alone
        high = seconds is None or seconds > max(RTT_FACTOR * best, best + RTT_MARGIN)
        self.rtt_high = self.rtt_high + 1 if high else 0

    # -- judging -----------------------------------------------------------------------------------
    def check(self, now: float, last_trouble: float = 0.0) -> str | None:
        """Judge the link right now; change the level if needed. Returns what changed, if anything."""
        if self.paused:
            return None
        lv = self.current
        problem, stumble = "", False
        if lv.kind == "stream" and now >= self.learn_until > 0:
            problem = self._learn(now)
        exp = self.expected()
        if lv.kind == "stream":
            span = STREAM_SPAN
        elif lv.kind == "burst":
            span = BURST_CYCLES * (lv.on + lv.off)
        else:
            span = min(3.0, max(JUDGE_SPAN, 3.0 / exp)) if exp else JUDGE_SPAN
        settled = now - self.changed_at >= span
        got = self.shown(now, span)

        if not problem and last_trouble > self.trouble_seen:
            self.trouble_seen = last_trouble
            problem, stumble = "other requests to the device got slow", True
        if not problem:
            if lv.kind == "stream":
                behind = bool(self.stream_fps) and got < 0.85 * (self.stream_fps or 0)
                if self.rtt_high >= RTT_HIGH_STREAM or (self.rtt_high >= RTT_HIGH_WITH_FRAMES and behind):
                    problem = self._rtt_problem()
            elif self.rtt_high >= RTT_HIGH_POLL:
                problem = self._rtt_problem()
        frames_only = False  # the problem is fewer frames, with nothing wrong in pings or requests
        if problem and lv.kind == "stream" and not stumble and self.rtt_high == 0:
            frames_only = True  # from learning: "far fewer frames than it sends"
        if not problem and settled and exp and self.learn_until == 0.0:
            last = max(self.arrivals[-1], self.changed_at) if self.arrivals else self.changed_at
            if lv.kind == "stream":
                if now - last > max(STALL, 4.0 / exp):
                    problem, stumble, frames_only = f"no frame for {now - last:.1f} s", True, True
                elif got < BEHIND_STREAM * exp:
                    problem = f"{got:.1f} of the {exp:.1f} frames a second it was sending got through"
                    frames_only = True
            elif got < (BEHIND_POLL if lv.kind == "poll" else BEHIND_BURST) * exp:
                problem, frames_only = f"{got:.1f} of {exp:.1f} frames a second got through", True
        if problem and frames_only and self._link_healthy(now):
            stall = now - (self.arrivals[-1] if self.arrivals else self.changed_at)
            if stall < LONG_STALL:
                # Pings and requests say the WiFi is fine: it's the Pixelblaze (a pattern switch, a busy
                # moment). Stay at this level; just note it now and then.
                self.changed_at = now  # judge a fresh window from here
                if now - self.dip_noted_at >= NOTE_EVERY:
                    self.dip_noted_at = now
                    return f"steady at {lv}: {problem}, but pings and requests are fine"
                return None
        if problem:
            self.rtt_high = 0
            return self._down(now, problem, stumble)

        if self.struggling_since is not None and settled:
            self.struggling_since = None
        if self.level == STREAM:
            if self.struggled_at is not None and now - self.clean_since >= STREAM_SETTLED:
                self.struggled_at = None  # streaming cleanly again: the link keeps up
            f = self.failures.get(STREAM)
            if f and now - self.clean_since >= STREAM_TRUSTED:
                del self.failures[STREAM]  # streamed cleanly for a while: forget its trouble
            return None
        wait = POLL_CLEAN if lv.kind == "poll" and not self.failures else UP_AFTER
        arrived = sum(1 for a in self.arrivals if a >= self.changed_at)
        if now - self.clean_since >= wait and arrived >= min(3, max(1, (exp or 1) * wait / 2)):
            return self._up(now)
        return None

    def _learn(self, now: float) -> str:
        """Set how fast the Pixelblaze sends while streaming. Returns a problem, or ""."""
        since = self.learn_until - LEARN  # only frames since streaming (re)started
        self.learn_until = 0.0
        rate = sum(1 for a in self.arrivals if a > since) / max(now - since, 1e-6)
        if rate <= 0:
            return "no frames while streaming"
        old, at = self.stream_fps, self.learned_at_device_fps
        same_pattern = old and at and self.device_fps and abs(self.device_fps - at) <= RELEARN_CHANGE * at
        if same_pattern and old and rate < BEHIND_STREAM * old:
            # Same pattern as when it was learned, far fewer frames: the link, not a new normal.
            return f"{rate:.1f} of the {old:.1f} frames a second it sends got through"
        self.stream_fps = max(old or 0.0, rate) if same_pattern else rate
        self.learned_at_device_fps = self.device_fps
        return ""

    def _link_healthy(self, now: float) -> bool:
        """Do pings and requests say the WiFi is fine right now? (Unknown, without ping answers: no.)"""
        if self.best_rtt is None or self.last_rtt is None or self.rtt_high > 0:
            return False
        return self.trouble_seen == 0.0 or now - self.trouble_seen > TROUBLE_FRESH  # 0: no slow request yet

    def _rtt_problem(self) -> str:
        got = "no answer" if self.last_rtt is None else f"{self.last_rtt * 1000:.0f} ms"
        return f"ping round trips went from {(self.best_rtt or 0) * 1000:.0f} ms to {got}"

    def _down(self, now: float, problem: str, stumble: bool) -> str | None:
        self.clean_since = now
        if self.level == START or self.level not in DROP:
            if self.struggling_since is None:
                self.struggling_since = now
            if now - self.struggling_since >= PAUSE_AFTER:
                self.paused = (
                    "Live view paused: the WiFi connection to the Pixelblaze is too slow even for "
                    f"1 frame a second ({problem})."
                )
                return self.paused
            return None
        failed = self.level
        f = self.failures.get(failed)
        if f is not None and now - f.last <= HOLD_WINDOW:
            f.count += 1
        else:
            f = self.failures[failed] = Failure(count=1, last=now)
        f.last = now
        held = ""
        if f.count >= FAILS_TO_HOLD and not stumble:
            f.hold = HOLD if f.hold == 0 else min(f.hold * 2, HOLD_MAX)
            f.until = now + f.hold
            held = f"; {LEVELS[failed]} held off for {f.hold:.0f} s"
        if failed == STREAM and self.struggled_at is None and (not stumble or f.count >= FAILS_TO_HOLD):
            self.struggled_at = now  # a lone stumble (a pattern switch) isn't "slow WiFi"; repeated ones are
        self.level = DROP[failed]
        self.changed_at = now
        return f"slower: {self.current} ({problem}){held}"

    def _up(self, now: float) -> str | None:
        nxt = CLIMB.get(self.level)
        if nxt is None:
            return None
        f = self.failures.get(nxt)
        if f is not None and f.until > now:
            # Held off: climb into the bursts below the stream instead, or wait.
            if nxt == STREAM and self.level < 4:
                nxt = 4
                f = self.failures.get(nxt)
                if f is not None and f.until > now:
                    return None
            else:
                return None
        passed = self.level
        if passed in self.failures and passed != START:
            del self.failures[passed]  # this level held up: forget its trouble
        self.level = nxt
        self.changed_at = self.clean_since = now
        if nxt == STREAM:
            self.learn_until = now + LEARN
        return f"faster: {self.current}"

    def dropped(self, now: float) -> str | None:
        """The connection was lost or refused. Returns the reason to pause, if it should."""
        self.drops.append(now)
        while self.drops and now - self.drops[0] > DROP_SPAN:
            self.drops.popleft()
        if len(self.drops) >= DROPS_TO_PAUSE:
            self.paused = (
                f"Live view paused: the connection to the Pixelblaze dropped {len(self.drops)} times in a minute."
            )
            return self.paused
        return None

    def resume(self) -> None:
        """Start again from the bottom with a clean slate (it climbs if the link keeps up)."""
        self.level = START
        self.paused = ""
        self.struggling_since = None
        self.struggled_at = time.monotonic()  # it paused for a reason: say so until the stream runs again
        self.failures.clear()
        self.arrivals.clear()
        self.drops.clear()


class LiveView:
    def __init__(
        self,
        feed: Feed,
        ws_port: int = 81,
        on_status: StatusFeed | None = None,
        on_vars: VarsFeed | None = None,
        on_readouts: VarsFeed | None = None,
        on_program: VarsFeed | None = None,
        on_controls: VarsFeed | None = None,
    ) -> None:
        self._feed = feed
        self._on_status = on_status
        self._on_vars = on_vars
        self._on_readouts = on_readouts  # the playing pattern's showNumber / gauge values ({"getControls": "*"})
        self._on_program = on_program  # the playing pattern and the sequencer changed (program_news)
        self._on_controls = on_controls  # the Controls tab's live readings (inputStatus, remoteStatus, dmxStatus)
        # What the Pixelblaze says about itself in its status messages (fps, pattern memory, expansion boards,
        # uptime, storage), for the page's status line.
        self.device_stats: dict[str, Any] = {}
        self._yielded = False  # closed the connection for a request (an older device), not because it failed
        # Small messages for the device sent on the live connection itself (controls while dragging, asking for
        # the pattern's variables): a separate request would pause the live view each time.
        self._outbox: deque[str] = deque(maxlen=OUTBOX_MAX)
        self._open = False
        self._ws_port = ws_port
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.address = ""
        self.error = ""
        self.rate = RateControl()
        self.retry_at: float | None = None  # paused: when it tries again on its own (time.time())
        self._status_at = 0.0
        self._summary_at = 0.0
        self._summary_frames = 0
        self._summary_changes = 0

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    @property
    def paused(self) -> str:
        return self.rate.paused

    def status(self) -> dict[str, Any]:
        r = self.rate
        now = time.monotonic()
        return {
            "running": self.running,
            "address": self.address,
            "error": r.paused or self.error,
            "paused": bool(r.paused),
            "fps": r.target,  # asked for one at a time; None for bursts and the stream
            "mode": r.mode,
            "level": str(r.current),
            "streamFps": r.stream_fps,  # what the Pixelblaze sends when streaming (learned)
            "shownFps": r.shown(now, 3.0) if r.arrivals else None,  # arriving, last 3 seconds
            "deviceFps": r.device_fps,  # what the Pixelblaze draws
            "slow": r.slow_at(now),  # the WiFi link is known to be slow
            "retryAt": self.retry_at * 1000 if r.paused and self.retry_at else None,  # ms since 1970
            "retryEvery": PAUSED_RETRY,
            "device": dict(self.device_stats),
        }

    def start(self, address: str) -> None:
        if self.running and address == self.address:
            return
        old = self._thread
        self.stop()
        self.address, self.error = address, ""
        self.rate = RateControl()
        self.device_stats = {}
        device_client.live_connected[address] = lambda: self._open
        self._launch(old)

    def resume(self) -> None:
        """Start again after a pause (slowly at first)."""
        if not self.address:
            return
        old = self._thread
        self.stop()
        self.rate.resume()
        self.error = ""
        self.retry_at = None
        self._launch(old)
        log.info("live view of %s resumed at %s", self.address, self.rate.current)

    def _launch(self, old: threading.Thread | None) -> None:
        self._stop = threading.Event()  # a fresh flag: an old thread still closing keeps seeing its own
        self._thread = threading.Thread(target=self._run, args=(old, self._stop), name="pixelblaze-live", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=3)
        self._thread = None

    def _push(self) -> None:
        self._status_at = time.monotonic()
        if self._on_status is not None:
            with contextlib.suppress(Exception):
                self._on_status(self.status())

    # -- the connection ------------------------------------------------------------------------
    def _run(self, previous: threading.Thread | None, stop: threading.Event) -> None:
        if previous is not None and previous.is_alive():
            previous.join()  # never two live connections: wait for the old one to close
        while not stop.is_set():
            self._connect_until_paused(stop)
            if stop.is_set() or not self.rate.paused:
                break
            # Paused: rest the link, then try again from the bottom (Resume tries at once).
            self.retry_at = time.time() + PAUSED_RETRY
            log.info("live view of %s: trying again in %g s", self.address, PAUSED_RETRY)
            self._push()
            if stop.wait(PAUSED_RETRY):
                break
            self.retry_at = None
            self.rate.resume()
            self.error = ""
            log.info("live view of %s: trying again at %s", self.address, self.rate.current)
        self.retry_at = None
        self._push()
        log.info("live view of %s stopped%s", self.address, f" ({self.rate.paused})" if self.rate.paused else "")

    def _connect_until_paused(self, stop: threading.Event) -> None:
        failures = 0
        while not stop.is_set() and not self.rate.paused:
            while device_client.busy() and not stop.is_set():
                stop.wait(TICK)  # open the live view between requests, not on top of one
            self._yielded = False
            c = connlog.begin(self.address, "ws", "live view", long_lived=True)
            outcome = "ok"
            self._summary_frames = 0
            try:
                with connect(
                    f"ws://{self.address}:{self._ws_port}", open_timeout=5, close_timeout=2, max_size=None
                ) as ws:
                    connlog.connected(c)
                    self._open = True
                    self.error = ""
                    failures = 0
                    self._push()
                    try:
                        self._stream(ws, stop)
                    finally:
                        with contextlib.suppress(Exception):  # the connection may already be gone
                            ws.send(json.dumps({"sendUpdates": False}))
            except Exception as e:  # unreachable, refused, dropped
                outcome = f"failed: {e!r}"
                failures += 1
                self.error = (
                    "Can't see the Pixelblaze's LEDs: it turned the connection away (probably busy with another "
                    "program, such as its own web page; a Pixelblaze takes only a few connections at once)."
                    if device_client.turned_away(e)
                    else f"Can't see the Pixelblaze's LEDs: {e}"
                )
                if (why := self.rate.dropped(time.monotonic())) is not None:
                    log.warning("live view of %s: %s", self.address, why)
            finally:
                self._open = False
                self._outbox.clear()
                connlog.end(c, outcome, f"{self._summary_frames} frames since the last summary, {self._rate_text()}")
            if stop.is_set() or self.rate.paused:
                break
            if self._yielded:
                continue  # let go for a request (an older device): back as soon as it's done
            wait = RETRY_WAITS[min(max(failures, 1), len(RETRY_WAITS)) - 1]
            log.info("live view of %s: reconnecting in %g s", self.address, wait)
            self._push()
            stop.wait(wait)

    def _rate_text(self) -> str:
        return str(self.rate.current)

    def _stream(self, ws: ClientConnection, stop: threading.Event) -> None:
        """Ask for frames the way the current rate needs until stopped or paused."""
        r = self.rate
        now = time.monotonic()
        r.begin(now, connlog.last_trouble(self.address))
        self._summary_at = now + SUMMARY_EVERY
        streaming = False  # updates switched on (and left on)
        self._ping_at = now
        self._ping_busy = False
        self._rtt_result: list[float | None] = []
        while not stop.is_set() and not r.paused:
            if device_client.busy() and self.address in device_client.SINGLE_SLOT:
                # An older device can't take the request's connection while this one is open: close it.
                self._yielded = True
                return
            if device_client.busy():
                # Another request is talking to the device: one conversation at a time, so ask for nothing
                # (and judge nothing) until it's done, then start judging afresh.
                if streaming:
                    ws.send(json.dumps({"sendUpdates": False}))
                    streaming = False
                while device_client.busy() and not stop.is_set():
                    self._receive(ws, stop, time.monotonic() + TICK, judge=False)
                r.begin(time.monotonic(), connlog.last_trouble(self.address))
                continue
            lv = r.current
            if lv.kind == "stream":
                if not streaming:
                    ws.send(json.dumps({"sendUpdates": True}))
                    streaming = True
                self._receive(ws, stop, time.monotonic() + TICK)
                continue
            if streaming:
                ws.send(json.dumps({"sendUpdates": False}))
                streaming = False
            start = time.monotonic()
            if lv.kind == "burst":  # a second or so of the stream, then a rest
                ws.send(json.dumps({"sendUpdates": True}))
                self._receive(ws, stop, start + lv.on)
                ws.send(json.dumps({"sendUpdates": False}))
                self._receive(ws, stop, start + lv.on + lv.off)
            else:  # poll: one frame at a time
                ws.send(json.dumps({"sendUpdates": True}))
                self._receive(ws, stop, start + FRAME_WAIT, first_only=True)
                ws.send(json.dumps({"sendUpdates": False}))
                self._receive(ws, stop, start + 1.0 / lv.fps)

    def _measure_rtt(self, ws: ClientConnection) -> None:
        """About once a second, send a websocket ping; a helper thread times the answer exactly."""
        if self._rtt_result:
            self.rate.rtt(self._rtt_result.pop())
        now = time.monotonic()
        if self._ping_busy or now - self._ping_at < RTT_EVERY:
            return
        self._ping_at = now
        try:
            pong = ws.ping()
        except Exception:
            return
        self._ping_busy = True

        def wait() -> None:
            answered = pong.wait(RTT_WAIT)
            self._rtt_result.append(time.monotonic() - now if answered else None)
            self._ping_busy = False

        threading.Thread(target=wait, name="pixelblaze-live-ping", daemon=True).start()

    def _receive(
        self,
        ws: ClientConnection,
        stop: threading.Event,
        until: float,
        first_only: bool = False,
        judge: bool = True,
    ) -> float | None:
        """Take frames (feeding each) and status messages until ``until``; check the link as they come.

        Returns when the first frame arrived (None if none did)."""
        r = self.rate
        first: float | None = None
        while not stop.is_set() and not r.paused and (left := until - time.monotonic()) > 0:
            try:
                msg = ws.recv(timeout=min(left, TICK))
            except TimeoutError:
                msg = None
            now = time.monotonic()
            got = False
            if isinstance(msg, bytes) and (rgb := preview_colors(msg)) is not None:
                r.frame(now)
                self._summary_frames += 1
                self._feed(rgb)
                got = True
                if first is None:
                    first = now
            elif isinstance(msg, str):
                self._note_status(msg)
            self._send_outbox(ws)
            if judge:
                self._measure_rtt(ws)
                self._judge(now)
            if got and first_only:
                return first  # polling: the rest of this frame's time is spent in the next call
        return first

    def send(self, message: dict[str, Any]) -> bool:
        """Queue a small message for the device on the live connection; False when there is none open (send it as an
        ordinary request then)."""
        if not (self.running and self._open):
            return False
        self._outbox.append(json.dumps(message))
        return True

    def _send_outbox(self, ws: ClientConnection) -> None:
        while self._outbox:
            try:
                ws.send(self._outbox.popleft())
            except Exception:  # the connection is going: the reconnect starts afresh
                self._outbox.clear()
                return

    def _note_status(self, msg: str) -> None:
        with contextlib.suppress(ValueError, TypeError):
            data = json.loads(msg)
            if isinstance(data, dict) and isinstance(data.get("vars"), dict) and self._on_vars is not None:
                self._on_vars(data["vars"])
            if isinstance(data, dict) and isinstance(data.get("fps"), int | float) and data["fps"] > 0:
                self.rate.device(float(data["fps"]), time.monotonic())
            if isinstance(data, dict):
                for k in STAT_KEYS:
                    if k in data:
                        self.device_stats[k] = data[k]
                readouts = (data.get("controls") or {}).get("*") if isinstance(data.get("controls"), dict) else None
                if isinstance(readouts, dict) and self._on_readouts is not None:
                    self._on_readouts(readouts)
                if self._on_controls is not None:
                    got = {k: data[k] for k in ("inputStatus", "remoteStatus", "dmxStatus") if k in data}
                    if got:
                        self._on_controls({**got, "address": self.address})
                if self._on_program is not None and (news := program_news(data)) is not None:
                    self._on_program({**news, "address": self.address})

    def _judge(self, now: float) -> None:
        r = self.rate
        was_slow = r.slow_at(now)
        if (change := r.check(now, connlog.last_trouble(self.address))) is not None:
            self._summary_changes += 1
            level = logging.WARNING if r.paused or change.startswith("slower") else logging.INFO
            log.log(level, "live view of %s: %s", self.address, change)
            self._push()
        elif r.slow_at(now) != was_slow or now - self._status_at >= STATUS_EVERY:
            self._push()  # about once a second: the page shows the frame rates
        if now >= self._summary_at:
            self._summary(now)

    def _summary(self, now: float) -> None:
        r = self.rate
        frames = self._summary_frames
        device = f", device draws {r.device_fps:.1f} fps" if r.device_fps else ""
        ping = (
            f", ping best {r.best_rtt * 1000:.0f} ms, last "
            + ("none" if r.last_rtt is None else f"{r.last_rtt * 1000:.0f} ms")
            if r.best_rtt is not None
            else ", no ping answers"
        )
        sends = f", it sends {r.stream_fps:.1f} fps when streaming" if r.stream_fps else ""
        clean = f", clean for {now - r.clean_since:.0f} s{sends}" + (f", held off: {r.ceiling}" if r.ceiling else "")
        gaps = [b - a for a, b in itertools.pairwise(r.arrivals)]
        worst = f", worst gap {max(gaps) * 1000:.0f} ms" if gaps else ""
        median = f", median gap {statistics.median(gaps) * 1000:.0f} ms" if gaps else ""
        log.info(
            "live view of %s: %.1f fps shown over %g s, now %s, %d rate change(s)%s%s%s%s%s",
            self.address,
            frames / SUMMARY_EVERY,
            SUMMARY_EVERY,
            self._rate_text(),
            self._summary_changes,
            median,
            worst,
            device,
            ping,
            clean,
        )
        self._summary_frames = self._summary_changes = 0
        self._summary_at = now + SUMMARY_EVERY
