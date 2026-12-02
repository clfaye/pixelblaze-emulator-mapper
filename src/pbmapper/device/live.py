"""What the Pixelblaze is showing right now: its live LED colours, for the app's preview panes.

Asked with ``{"sendUpdates": true}`` (as its own web page does for the preview strip), a Pixelblaze
sends a binary frame about 30 times a second: type byte 5, then R, G, B for each preview pixel in
wiring order (checked on firmware 3.70: with 372 pixels every pixel is sent). ``LiveView`` keeps
one websocket open while a preview shows the device, hands each frame to ``feed``, and asks the
device to stop sending when it's done.
"""

from __future__ import annotations

import contextlib
import json
import logging
import threading
import time
from collections.abc import Callable

from websockets.sync.client import connect

log = logging.getLogger(__name__)

PREVIEW_FRAME = 5
MAX_FPS = 30.0

Feed = Callable[[bytes], None]


def preview_colors(frame: bytes) -> bytes | None:
    """The RGB bytes of a preview frame, or None if this isn't one."""
    if len(frame) < 4 or frame[0] != PREVIEW_FRAME:
        return None
    body = frame[1:]
    return body[: len(body) - len(body) % 3]


class LiveView:
    def __init__(self, feed: Feed, ws_port: int = 81) -> None:
        self._feed = feed
        self._ws_port = ws_port
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.address = ""
        self.error = ""

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self, address: str) -> None:
        if self.running and address == self.address:
            return
        self.stop()
        self.address, self.error = address, ""
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="pixelblaze-live", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=3)
        self._thread = None

    def _run(self) -> None:
        min_gap = 1.0 / MAX_FPS
        while not self._stop.is_set():
            try:
                with connect(f"ws://{self.address}:{self._ws_port}", open_timeout=5, max_size=None) as ws:
                    ws.send(json.dumps({"sendUpdates": True}))
                    log.info("live view of %s started", self.address)
                    self.error = ""
                    last = 0.0
                    try:
                        while not self._stop.is_set():
                            try:
                                msg = ws.recv(timeout=1.0)
                            except TimeoutError:
                                continue
                            if not isinstance(msg, bytes):
                                continue  # status messages (fps, memory…)
                            rgb = preview_colors(msg)
                            now = time.monotonic()
                            if rgb is not None and now - last >= min_gap:
                                last = now
                                self._feed(rgb)
                    finally:
                        with contextlib.suppress(Exception):  # the connection may already be gone
                            ws.send(json.dumps({"sendUpdates": False}))
            except Exception as e:  # unreachable, dropped: try again shortly
                self.error = f"Can't see the Pixelblaze's LEDs: {e}"
                log.warning("%s", self.error)
                self._stop.wait(2.0)
        log.info("live view of %s stopped", self.address)
