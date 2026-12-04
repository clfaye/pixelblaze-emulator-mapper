"""What the Pixelblaze is showing right now: its live LED colours, for the app's preview panes.

Asked with ``{"sendUpdates": true}`` (as its own web page does for the preview strip), a Pixelblaze
sends a binary frame for every frame it draws until told ``false``: type byte 5, then R, G, B for each
preview pixel in wiring order (checked on firmware 3.70: with 372 pixels every pixel is sent). It also
sends a status message about once a second with the frame rate it draws (``fps``). At 700 pixels and
40 fps the stream is about 85 KB/s, which a good WiFi link carries easily and a weak one can't: the
frames queue up, everything else gets slow, and dropped connections can use up the device's few
websocket slots.

So the live view starts small and measures as it goes. ``RateControl`` notes every frame's arrival, a
websocket ping's round trip each second, and slow or failed requests elsewhere in the app, and sets the rate;
``LiveView`` asks for frames in one of three ways depending on it:

- **poll** (below about 12 fps, including the start at 1 fps): one frame at a time (on, first frame, off).
- **burst** (from there to just under full speed): updates on for part of each half second, off for the rest.
- **stream** (full speed): updates on and left on; every frame the device draws comes.

It climbs while the link stays clean (doubling each second up to 8 fps, then 1.5 times every few seconds up
to the full stream). When frames stop or fall behind, pings take several times longer than usual, or other
requests get slow, it cuts at once to a bit less than what gets through, and remembers the rate that failed
(and every other rate that failed) as ceilings to stay under for a while. While any other request talks to the device it asks for nothing
(one conversation at a time). If even 1 fps struggles, or the connection keeps dropping, it pauses and
says so until ``resume``. Reconnects wait longer each time, and a new connection is only opened once the
old one is closed.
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

# -- how the rate is chosen (see RateControl) -------------------------------------------------------
START_FPS = 1.0  # start tiny and climb: a burst of everything at once knocked a weak link off for 18 s
MIN_FPS = 1.0
FAST_RAMP_UNTIL = 8.0  # up to here the rate doubles every second while clean (cheap rates, little risk)
FAST_RAMP_AFTER = 1.0
DOUBLE_AFTER = 2.0  # until something fails, above 8 it keeps doubling after each rate was judged this long
#   (8 -> 16 -> 32 -> full stream: a good link gets every frame about 9 s after the live view starts)
UP_STEP = 1.5  # once something has failed, each try asks for this much more...
UP_AFTER = 3.0  # ...after this many clean seconds
STREAM_SHARE = 0.9  # a rate at least this share of the device's fps just streams everything
POLL_MAX = 12.0  # below this many fps, ask for one frame at a time (smoother than short bursts)
BACKOFF = 0.8  # throttle to this share of what is actually getting through
CEILING_HOLD = 60.0  # after failing at a rate, stay under it (BELOW_CEILING of it) this many seconds...
CEILING_HOLD_MAX = 300.0  # ...twice as long after each failed try at it, up to this
BELOW_CEILING = 0.8
JUDGE_SPAN = 2.0  # seconds of frames the rate is judged over (longer at low rates: at least 3 frames)
BEHIND = 0.8  # streaming, fewer than this share of the device's frames getting through: the link can't keep up
BEHIND_ASKED = 0.6  # bursts or polling: the asking itself costs a round trip (about 75-85% arrive on a good
#   link), so only fewer than this share of the frames asked for counts as falling behind
STALL_FRAMES = 4  # streaming, no frame for this many of the device's frame times...
STALL_MIN = 0.4  # ...(and at least this many seconds): the link stalled (one late frame doesn't count)
CLUMPED = 0.5  # more than this share of frames bunched together means they queue on the link...
CLUMPED_BEHIND = 0.9  # ...which counts as trouble once fewer than this share of frames get through
RTT_FACTOR = 4.0  # a websocket ping round trip this many times the best seen...
RTT_MARGIN = 0.15  # ...and at least this many seconds over it: the link is filling up (10 ms -> 300 ms seen)
RTT_HIGH_TO_SLOW = 2  # high round trips in a row before acting (one can be a hiccup)
PAUSE_AFTER = 15.0  # at the slowest rate and still struggling this many seconds: pause (outlasts the ~10 s stalls seen)
DROPS_TO_PAUSE = 3  # connections lost or refused within DROP_SPAN seconds before pausing
DROP_SPAN = 60.0

# -- how frames are asked for ------------------------------------------------------------------------
CYCLE = 0.5  # seconds per burst: on for a share of it, off for the rest
FRAME_WAIT = 1.0  # polling: seconds to wait for a frame after asking
TICK = 0.1  # seconds between checks while waiting for frames
RTT_EVERY = 1.0  # seconds between websocket pings (a few bytes: costs the link nothing)
RTT_WAIT = 2.0  # a ping not answered in this many seconds counts as a high round trip
STATUS_EVERY = 1.0  # seconds between frame-rate updates to the page
RETRY_WAITS = (2.0, 4.0, 8.0, 16.0)  # seconds before reconnecting, longer after each failure in a row
SUMMARY_EVERY = 30.0  # seconds between the log's live-view summaries

Feed = Callable[[bytes], None]
StatusFeed = Callable[[dict[str, Any]], None]


def preview_colors(frame: bytes) -> bytes | None:
    """The RGB bytes of a preview frame, or None if this isn't one."""
    if len(frame) < 4 or frame[0] != PREVIEW_FRAME:
        return None
    body = frame[1:]
    return body[: len(body) - len(body) % 3]


@dataclass
class Failure:
    """A rate that failed: stay under it until ``until``, then try it once (``hold`` doubles if it fails again)."""

    rate: float
    hold: float
    until: float


@dataclass
class RateControl:
    """Sets the live view's frame rate from every frame and ping (no sockets: easy to test).

    ``target`` is the frames a second to ask for; None means the full stream (all the device draws). It
    starts at START_FPS and climbs while the link stays clean: doubling each second up to 8, then 1.5 times
    every few seconds up to the full stream. Trouble cuts it at once to a bit less than what gets through,
    and every rate that failed is remembered: it climbs back only to just under the lowest one, tries it after
    a minute, and waits twice as long after each failed try (a better link passes the try and it climbs on).
    """

    target: float | None = START_FPS
    device_fps: float | None = None  # what the device says it draws
    paused: str = ""  # why the live view paused, "" while it runs
    arrivals: deque[float] = field(default_factory=deque)  # arrival times, the last few seconds
    changed_at: float = 0.0  # when the rate last changed (or the stream started)
    clean_since: float = 0.0  # since when nothing has looked wrong
    struggling_since: float | None = None  # at the slowest rate, since when it has struggled
    trouble_seen: float = 0.0  # the last slow request already acted on (connlog.last_trouble)
    drops: deque[float] = field(default_factory=deque)
    failures: list[Failure] = field(default_factory=list)  # rates that failed (fps; the device's fps for the stream)
    struggled: bool = False  # slowed down since the full stream last ran (the WiFi link is slow)
    ever_failed: bool = False  # any rate failed on this connection: climb carefully from then on
    best_rtt: float | None = None  # the quickest websocket ping round trip seen (seconds)
    last_rtt: float | None = None
    rtt_high: int = 0  # high round trips in a row

    def begin(self, now: float, trouble_seen: float = 0.0) -> None:
        """A connection (re)started, or another request just finished: judge from now on (the frames already
        counted stay, so the rate shown doesn't jump; judging waits for a fresh window)."""
        self.changed_at = self.clean_since = now
        self.trouble_seen = max(self.trouble_seen, trouble_seen)
        self.rtt_high = 0

    @property
    def mode(self) -> str:
        if self.target is None or (self.device_fps and self.target >= STREAM_SHARE * self.device_fps):
            return "stream"
        return "burst" if self.target >= POLL_MAX else "poll"

    def _rate(self) -> float:
        """The current rate in fps (the device's fps, or a guess, for the full stream)."""
        return self.target if self.target is not None else (self.device_fps or 40.0)

    def expected(self) -> float | None:
        """Frames a second that should arrive at the current rate (None: not known yet)."""
        if self.target is None:
            return self.device_fps
        return min(self.target, self.device_fps) if self.device_fps else self.target

    def _limit(self, above: float) -> Failure | None:
        """The lowest failed rate at or above ``above`` fps."""
        over = [f for f in self.failures if f.rate >= above * 0.99]
        return min(over, key=lambda f: f.rate) if over else None

    @property
    def ceiling(self) -> float | None:
        """The failed rate the live view stays under now (None: nothing above it failed)."""
        f = self._limit(self._rate())
        return f.rate if f else None

    @property
    def hold(self) -> float:
        f = self._limit(self._rate())
        return f.hold if f else CEILING_HOLD

    def frame(self, now: float) -> None:
        self.arrivals.append(now)
        while self.arrivals and now - self.arrivals[0] > 3.0:
            self.arrivals.popleft()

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

    def shown(self, now: float, span: float = 1.0) -> float:
        """Frames a second that arrived over the last ``span`` seconds."""
        return sum(1 for t in self.arrivals if now - t <= span) / span

    @property
    def slow(self) -> bool:
        """Is the WiFi link known to be slow? Paused, or it had to slow down and isn't back at the full stream
        (every frame the device plays). Climbing after a start, with nothing failed, isn't slow."""
        return bool(self.paused) or (self.struggled and self.target is not None)

    def _clumped(self, now: float) -> bool:
        """Streaming: are frames arriving in bunches (queued on the link) rather than evenly?"""
        if self.mode != "stream" or not self.device_fps:
            return False
        recent = [t for t in self.arrivals if now - t <= 1.0]
        gaps = [b - a for a, b in itertools.pairwise(recent)]
        if len(gaps) < 5:
            return False
        bunched = sum(1 for g in gaps if g < 0.3 / self.device_fps)
        return bunched / len(gaps) > CLUMPED

    def check(self, now: float, last_trouble: float = 0.0) -> str | None:
        """Judge the link right now; change the rate if needed. Returns what changed, if anything."""
        if self.paused:
            return None
        problem = ""
        if last_trouble > self.trouble_seen:
            self.trouble_seen = last_trouble
            problem = "other requests to the device got slow"
        elif self.rtt_high >= RTT_HIGH_TO_SLOW:
            self.rtt_high = 0
            got = "no answer" if self.last_rtt is None else f"{self.last_rtt * 1000:.0f} ms"
            problem = f"ping round trips went from {(self.best_rtt or 0) * 1000:.0f} ms to {got}"
        exp = self.expected()
        span = min(3.0, max(JUDGE_SPAN, 3.0 / exp)) if exp else JUDGE_SPAN
        settled = now - self.changed_at >= span  # the window holds only frames at the current rate
        if not problem and settled and exp:
            last = max(self.arrivals[-1], self.changed_at) if self.arrivals else self.changed_at
            got_fps = self.shown(now, span)
            if self.mode == "stream" and now - last > max(STALL_FRAMES / exp, STALL_MIN):
                problem = f"no frame for {(now - last) * 1000:.0f} ms"
            elif got_fps < (BEHIND if self.mode == "stream" else BEHIND_ASKED) * exp:
                problem = f"{got_fps:.1f} of {exp:.0f} frames a second got through"
            elif got_fps < CLUMPED_BEHIND * exp and self._clumped(now):
                problem = f"frames arrive in bunches, {got_fps:.1f} of {exp:.0f} a second"
        if problem:
            return self._slower(now, problem, span)
        if self.struggling_since is not None and settled:
            self.struggling_since = None
        if self.target is None:
            return None
        if self.target < FAST_RAMP_UNTIL:
            wait = FAST_RAMP_AFTER
        else:
            wait = UP_AFTER if self.ever_failed else max(DOUBLE_AFTER, span)
        arrived = sum(1 for a in self.arrivals if a >= self.changed_at)  # at the current rate
        if now - self.clean_since >= wait and arrived >= min(3, max(1, self.target * wait / 2)):
            return self._faster(now)
        return None

    def _slower(self, now: float, problem: str, span: float = 1.0) -> str | None:
        self.clean_since = now
        self.struggled = self.ever_failed = True
        current = self._rate()
        if current <= MIN_FPS:
            if self.struggling_since is None:
                self.struggling_since = now
            if now - self.struggling_since >= PAUSE_AFTER:
                self.paused = (
                    f"Live view paused: the WiFi connection to the Pixelblaze is too slow even for "
                    f"{MIN_FPS:g} frame a second ({problem})."
                )
                return self.paused
            return None
        # Remember the failed rate (failing at a remembered one again doubles its hold); higher ones stay too.
        same = next((f for f in self.failures if abs(f.rate - current) <= 0.05 * current), None)
        if same is not None:
            same.hold = min(same.hold * 2, CEILING_HOLD_MAX)
            same.until = now + same.hold
            hold = same.hold
        else:
            self.failures.append(Failure(current, CEILING_HOLD, now + CEILING_HOLD))
            hold = CEILING_HOLD
        got = self.shown(now, span)
        new = BACKOFF * got if got > 0 else current / 2
        self.target = max(MIN_FPS, min(new, BACKOFF * current))
        self.changed_at = now
        return f"slower: {self.target:.0f} fps ({problem}); staying under {current:.0f} fps for {hold:.0f} s"

    def _faster(self, now: float) -> str | None:
        current = self._rate()
        f = self._limit(current)
        if f is not None and current >= f.rate * 0.99:  # held a rate that failed before: the link got better
            self.failures.remove(f)
            f = self._limit(current * 1.01)
        cap = None
        if f is not None:
            cap = f.rate if now >= f.until else BELOW_CEILING * f.rate
            if current >= cap * 0.99:
                return None  # stay just under the lowest rate that failed until it's time to try it again
        if current < FAST_RAMP_UNTIL:
            new = min(current * 2, FAST_RAMP_UNTIL)
        else:
            new = current * (UP_STEP if self.ever_failed else 2.0)
        if cap is not None:
            new = min(new, cap)
        self.changed_at = self.clean_since = now
        if self.device_fps and new >= STREAM_SHARE * self.device_fps:
            self.target = None
            self.struggled = False  # every frame again: the link keeps up
            return "faster: full stream"
        self.target = new
        trying = f is not None and new >= f.rate * 0.99
        return f"faster: {new:.0f} fps" + (" (trying a rate that failed before)" if trying else "")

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
        """Start again carefully from the bottom, with a clean slate (it climbs if the link keeps up)."""
        self.target = START_FPS
        self.paused = ""
        self.struggled = True  # it paused for a reason: say so until the full stream runs again
        self.struggling_since = None
        self.failures.clear()
        self.arrivals.clear()
        self.drops.clear()


class LiveView:
    def __init__(self, feed: Feed, ws_port: int = 81, on_status: StatusFeed | None = None) -> None:
        self._feed = feed
        self._on_status = on_status
        self._ws_port = ws_port
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.address = ""
        self.error = ""
        self.rate = RateControl()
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
            "fps": r.target,  # asked for; None: the full stream
            "mode": r.mode,
            "shownFps": r.shown(now, 3.0) if r.arrivals else None,  # arriving, last 3 seconds
            "deviceFps": r.device_fps,  # what the Pixelblaze draws
            "slow": r.slow,  # showing clearly fewer frames than the Pixelblaze draws
        }

    def start(self, address: str) -> None:
        if self.running and address == self.address:
            return
        old = self._thread
        self.stop()
        self.address, self.error = address, ""
        self.rate = RateControl()
        self._launch(old)

    def resume(self) -> None:
        """Start again after a pause (slowly at first)."""
        if not self.address:
            return
        old = self._thread
        self.stop()
        self.rate.resume()
        self.error = ""
        self._launch(old)
        log.info("live view of %s resumed at %g fps", self.address, START_FPS)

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
        failures = 0
        while not stop.is_set() and not self.rate.paused:
            while device_client.busy() and not stop.is_set():
                stop.wait(TICK)  # open the live view between requests, not on top of one
            c = connlog.begin(self.address, "ws", "live view", long_lived=True)
            outcome = "ok"
            self._summary_frames = 0
            try:
                with connect(
                    f"ws://{self.address}:{self._ws_port}", open_timeout=5, close_timeout=2, max_size=None
                ) as ws:
                    connlog.connected(c)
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
                self.error = f"Can't see the Pixelblaze's LEDs: {e}"
                if (why := self.rate.dropped(time.monotonic())) is not None:
                    log.warning("live view of %s: %s", self.address, why)
            finally:
                connlog.end(c, outcome, f"{self._summary_frames} frames since the last summary, {self._rate_text()}")
            if stop.is_set() or self.rate.paused:
                break
            wait = RETRY_WAITS[min(max(failures, 1), len(RETRY_WAITS)) - 1]
            log.info("live view of %s: reconnecting in %g s", self.address, wait)
            self._push()
            stop.wait(wait)
        self._push()
        log.info("live view of %s stopped%s", self.address, f" ({self.rate.paused})" if self.rate.paused else "")

    def _rate_text(self) -> str:
        r = self.rate
        return "full stream" if r.target is None else f"{r.target:.0f} fps ({r.mode})"

    def _stream(self, ws: ClientConnection, stop: threading.Event) -> None:
        """Ask for frames the way the current rate needs until stopped or paused."""
        r = self.rate
        now = time.monotonic()
        r.begin(now, connlog.last_trouble(self.address))
        self._summary_at = now + SUMMARY_EVERY
        streaming = False  # updates switched on (and left on)
        self._latency = 0.06  # seconds from asking to the first frame (a running average)
        self._ping_at = now
        self._ping_busy = False
        self._rtt_result: list[float | None] = []
        while not stop.is_set() and not r.paused:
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
            mode = r.mode
            if mode == "stream":
                if not streaming:
                    ws.send(json.dumps({"sendUpdates": True}))
                    streaming = True
                self._receive(ws, stop, time.monotonic() + TICK)
                continue
            if streaming:
                ws.send(json.dumps({"sendUpdates": False}))
                streaming = False
            start = time.monotonic()
            if mode == "burst":
                # On for the share of the cycle that carries the asked rate, plus the time the first frame
                # takes to come (frames still on the way after "off" arrive too, and are counted).
                share = min(1.0, (r.target or 0) / (r.device_fps or r.target or 1))
                ws.send(json.dumps({"sendUpdates": True}))
                first = self._receive(ws, stop, start + min(CYCLE, CYCLE * share + self._latency))
                if first is not None:
                    self._latency = 0.8 * self._latency + 0.2 * (first - start)
                ws.send(json.dumps({"sendUpdates": False}))
                self._receive(ws, stop, start + CYCLE)
            else:  # poll: one frame at a time
                ws.send(json.dumps({"sendUpdates": True}))
                self._receive(ws, stop, start + FRAME_WAIT, first_only=True)
                ws.send(json.dumps({"sendUpdates": False}))
                self._receive(ws, stop, start + 1.0 / (r.target or MIN_FPS))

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
            if judge:
                self._measure_rtt(ws)
                self._judge(now)
            if got and first_only:
                return first  # polling: the rest of this frame's time is spent in the next call
        return first

    def _note_status(self, msg: str) -> None:
        with contextlib.suppress(ValueError, TypeError):
            data = json.loads(msg)
            if isinstance(data, dict) and isinstance(data.get("fps"), int | float) and data["fps"] > 0:
                self.rate.device_fps = float(data["fps"])

    def _judge(self, now: float) -> None:
        r = self.rate
        was_slow = r.slow
        if (change := r.check(now, connlog.last_trouble(self.address))) is not None:
            self._summary_changes += 1
            level = logging.WARNING if r.paused or change.startswith("slower") else logging.INFO
            log.log(level, "live view of %s: %s", self.address, change)
            self._push()
        elif r.slow != was_slow or now - self._status_at >= STATUS_EVERY:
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
        clean = f", clean for {now - r.clean_since:.0f} s" + (f", ceiling {r.ceiling:.0f} fps" if r.ceiling else "")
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
