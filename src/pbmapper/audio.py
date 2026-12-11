"""Sound for the emulator: what the PC is playing, analysed like the Pixelblaze sensor board.

Sound-reactive patterns read ``frequencyData`` (32 bands), ``energyAverage``, ``maxFrequency`` and
``maxFrequencyMagnitude`` from the sensor expansion board. ``SensorAnalyzer`` repeats that board's
processing (simap/pixelblaze_sensor_board, ``src/output.c``): audio at 20 kHz, a 512-point FFT with
a sine window for 26 bands from about 195 Hz up, a 32-point FFT of the audio averaged down to 400 Hz
for 6 bands from 37.5 Hz, each band the loudest FFT bin in its range, magnitudes scaled as the
board's fixed-point code does, and values handed to patterns as fractions of 65536.

``LoopbackListener`` records what the default speaker is playing (WASAPI loopback, via the
``soundcard`` package), so the patterns follow the music playing on the PC. Nothing is recorded
to disk or sent anywhere.

``LiveBeats`` runs Beat This! Live (``pbmapper.beats``) on the same sound for firmware 4's beat
functions: each frame sent to the page carries the beats found since the last one (``beat``).
Without PyTorch the frames carry none and the emulator's built-in tracker takes over.
"""

from __future__ import annotations

import contextlib
import logging
import queue
import threading
import warnings
from collections.abc import Callable
from typing import Any

import numpy as np
from scipy.signal import resample_poly

log = logging.getLogger(__name__)

RATE = 20_000  # the board samples at 20 kHz
HIGH_N = 512
LOW_N = 32
LOW_DOWNSAMPLE = 50  # 20 kHz / 50 = 400 Hz
FULL_SCALE = 16384  # the board's centred 15-bit samples swing about +-16384
# FFT bins per band (inclusive upper bin; each band starts after the previous one), from output.c.
LOW_MAP = (3, 4, 6, 8, 10, 13)
HIGH_MAP = (5, 6, 8, 10, 12, 15, 18, 22, 25, 30, 35, 40, 46, 53, 61, 70, 80, 92, 105, 119, 136, 154, 175, 199, 225, 255)
NEEDED = LOW_N * LOW_DOWNSAMPLE  # 1600 samples (80 ms) at 20 kHz cover both FFTs


def _magnitudes(x: np.ndarray) -> np.ndarray:
    """The board's windowed FFT magnitudes for the first half of the bins (as uint16 values)."""
    n = len(x)
    window = 0.5 * np.sin(np.pi * np.arange(n) / n)  # Q15 sine table times the sample, >> 16
    spectrum = np.fft.fft(x * window) / n  # fix_fft halves at every stage of a forward transform
    mag = 16.0 * np.abs(spectrum[: n // 2])  # fix16_sqrt keeps 8 extra bits, then >> 4
    return np.minimum(mag, 65535.0)


def _bands(mag: np.ndarray, top_bins: tuple[int, ...]) -> list[float]:
    out = []
    k = top_bins[0]
    for top in top_bins:
        out.append(float(mag[k : top + 1].max()) if top + 1 > k else 0.0)
        k = top + 1
    return out


class SensorAnalyzer:
    """Turns the last 80 ms of 20 kHz audio (floats, -1..1) into the sensor board's sound values."""

    def analyse(self, audio: np.ndarray, gain: float = 1.0) -> dict[str, Any]:
        x = np.asarray(audio, dtype=np.float64)[-NEEDED:]
        if len(x) < NEEDED:
            x = np.concatenate([np.zeros(NEEDED - len(x)), x])
        x = np.clip(x * gain, -1.0, 1.0) * FULL_SCALE
        high = x[-HIGH_N:]
        energy = float(np.abs(high).mean())  # before the window, as on the board
        mag_high = _magnitudes(high)
        low = x.reshape(LOW_N, LOW_DOWNSAMPLE).mean(axis=1)  # the board's 50:1 averaging
        mag_low = _magnitudes(low)
        peak = int(np.argmax(mag_high[1:]) + 1)
        bands = _bands(mag_low, LOW_MAP) + _bands(mag_high, HIGH_MAP)
        return {
            "frequencyData": [round(b / 65536, 6) for b in bands],
            "energyAverage": round(energy / 65536, 6),
            "maxFrequencyMagnitude": round(float(mag_high[peak]) / 65536, 6),
            "maxFrequency": round(RATE * peak / HIGH_N, 2),
        }


class AutoLevel:
    """Automatic level: louder or quieter PC playback looks the same to patterns.

    The loudest recent level (fast to rise, ~10 s to fall back) is scaled so loud passages reach
    about ``TARGET_ENERGY`` energyAverage, roughly what a sensor board on line-in reads at full
    volume. Near-silence isn't boosted beyond ``MAX_GAIN``, so hiss doesn't fill the bands. Nor is
    anything boosted past the point where its recent peaks would clip: sparse sounds (a click, a kick
    drum alone) have a low average, and clipping them would make loud and soft hits look the same.
    """

    TARGET_ENERGY = 0.06
    MAX_GAIN = 40.0
    RELEASE = 0.9975  # per frame (~39 a second): about 10 s to fall back

    HEADROOM = 0.95  # the loudest recent sample may reach this much of full scale

    def __init__(self) -> None:
        self.peak = 0.0
        self.sample_peak = 0.0

    def update(self, block: np.ndarray) -> float:
        x = np.abs(np.asarray(block, dtype=np.float64))
        level = float(x.mean())  # mean |sample|, 0..1
        self.peak = max(level, self.peak * self.RELEASE)
        self.sample_peak = max(float(x.max(initial=0.0)), self.sample_peak * self.RELEASE)
        target = self.TARGET_ENERGY * 65536 / FULL_SCALE  # the same level as a 0..1 sample average
        gain = min(target / max(self.peak, 1e-6), self.HEADROOM / max(self.sample_peak, 1e-6))
        return float(np.clip(gain, 1.0 / self.MAX_GAIN, self.MAX_GAIN))


class LiveBeats:
    """Beat This! Live on a stream of mono sound at ``rate``: ``add`` sound, ``take`` the beats found.

    Times count seconds of sound added. ``take(now)`` reports each new beat as how long before ``now``
    it fell (``ago``), so the page can line its beat clock up however late the frame arrives.
    """

    def __init__(self, rate: int) -> None:
        import soxr

        from pbmapper.beats.live import RATE as MODEL_RATE
        from pbmapper.beats.live import BeatStream

        self.stream = BeatStream()
        self._resample = soxr.ResampleStream(rate, MODEL_RATE, 1, dtype="float32")
        self._lock = threading.Lock()
        self._found: list[dict[str, Any]] = []

    def add(self, mono: np.ndarray, end: float | None = None) -> None:
        """Add sound; ``end`` is when it ends on the caller's clock (default: seconds of sound added)."""
        from pbmapper.beats.live import RATE as MODEL_RATE

        y = self._resample.resample_chunk(np.asarray(mono, dtype=np.float32))
        beats = self.stream.feed(y)
        # The model's clock counts the sound it was fed; line it up with the caller's at the end of this block
        # (sound skipped while loading or dropped when behind would otherwise put the beats late).
        offset = 0.0 if end is None else end - self.stream.fed / MODEL_RATE
        with self._lock:
            self._found += [
                {
                    "t": b.time + offset,
                    "down": b.downbeat,
                    "strength": round(b.strength, 3),
                    "downStrength": round(b.down_strength, 3),
                }
                for b in beats
            ]

    def take(self, now: float) -> dict[str, Any]:
        with self._lock:
            found, self._found = self._found, []
        return {
            "events": [
                {
                    "ago": round(max(0.0, now - e["t"]), 4),
                    "down": e["down"],
                    "strength": e["strength"],
                    "downStrength": e["downStrength"],
                }
                for e in found
            ],
            "prob": round(self.stream.beat_prob, 3),
        }


class BeatWorker:
    """``LiveBeats`` on its own thread, so the model never holds up the sound frames.

    The model loads in the background (PyTorch takes a second or two); until then, or if it can't
    load, ``take`` returns None and the emulator uses its built-in tracker.
    """

    def __init__(self, rate: int) -> None:
        self._rate = rate
        self._queue: queue.Queue[tuple[np.ndarray, float] | None] = queue.Queue(maxsize=200)
        self._beats: LiveBeats | None = None
        self.error = ""
        self._thread = threading.Thread(target=self._run, name="beat-this-live", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        from pbmapper.beats.live import available

        why = available()
        if why:
            self.error = f"Using the built-in beat tracker: {why}"
            log.warning("%s", self.error)
            return
        try:
            beats = LiveBeats(self._rate)
        except Exception as e:  # a broken install: fall back
            self.error = f"Using the built-in beat tracker: the beat model didn't load ({e})"
            log.warning("%s", self.error)
            return
        log.info("beat tracker: Beat This! Live")
        self._beats = beats
        while (item := self._queue.get()) is not None:
            beats.add(*item)

    def add(self, mono: np.ndarray, end: float) -> None:
        """Sound that ends at ``end`` seconds on the listener's clock."""
        if self._beats is None:
            return  # still loading (sound before that is skipped) or unavailable
        # If the PC can't keep up, drop sound rather than fall ever further behind.
        with contextlib.suppress(queue.Full):
            self._queue.put_nowait((mono, end))

    def take(self, now: float) -> dict[str, Any] | None:
        return self._beats.take(now) if self._beats is not None else None

    def stop(self) -> None:
        self._queue.put(None)


Feed = Callable[[dict[str, Any]], None]


class LoopbackListener:
    """Records the default speaker's output and calls ``feed`` about 40 times a second."""

    CAPTURE_RATE = 48_000
    BLOCK = 1200  # 25 ms at 48 kHz, close to the board's ~39 frames a second

    def __init__(self, feed: Feed) -> None:
        self._feed = feed
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.gain = 1.0  # the user's sensitivity, on top of the automatic level
        self.auto_gain = 1.0
        self.device = ""
        self.error = ""
        self.beat_error = ""

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self) -> None:
        if self.running:
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="pc-audio", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2)
        self._thread = None

    def _run(self) -> None:
        analyzer = SensorAnalyzer()
        leveller = AutoLevel()
        beats = BeatWorker(self.CAPTURE_RATE)
        captured = 0  # samples recorded, for the beats' timing
        keep = int(NEEDED * self.CAPTURE_RATE / RATE) + self.BLOCK  # ~80 ms of 48 kHz audio, plus a block
        while not self._stop.is_set():
            try:
                import soundcard as sc

                speaker = sc.default_speaker()
                mic = sc.get_microphone(id=str(speaker.name), include_loopback=True)
                self.device, self.error = speaker.name, ""
                log.info("listening to %s", speaker.name)
                buf = np.zeros(keep)
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")  # "data discontinuity" when nothing is playing
                    with mic.recorder(samplerate=self.CAPTURE_RATE, channels=2, blocksize=self.BLOCK) as rec:
                        while not self._stop.is_set():
                            block = rec.record(numframes=self.BLOCK)
                            if sc.default_speaker().name != speaker.name:
                                break  # output switched (headphones…): follow it
                            mono = np.asarray(block, dtype=np.float64).mean(axis=1) if block.ndim == 2 else block
                            buf = np.concatenate([buf, mono])[-keep:]
                            audio = resample_poly(buf, 5, 12)  # 48 kHz -> 20 kHz
                            self.auto_gain = leveller.update(audio[-HIGH_N:])
                            frame = analyzer.analyse(audio, self.auto_gain * self.gain)
                            captured += len(mono)
                            beats.add(mono, captured / self.CAPTURE_RATE)
                            found = beats.take(captured / self.CAPTURE_RATE)
                            if found is not None:
                                frame["beat"] = found
                            self.beat_error = beats.error
                            self._feed(frame)
            except Exception as e:  # device gone, no output device, driver trouble: retry
                self.error = f"Can't listen to the PC's audio: {e}"
                log.warning("%s", self.error)
                self._stop.wait(2.0)
        beats.stop()
        log.info("stopped listening")
        self.device = ""
