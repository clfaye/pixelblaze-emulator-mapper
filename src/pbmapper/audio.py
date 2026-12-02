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
"""

from __future__ import annotations

import logging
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
    volume. Near-silence isn't boosted beyond ``MAX_GAIN``, so hiss doesn't fill the bands.
    """

    TARGET_ENERGY = 0.06
    MAX_GAIN = 40.0
    RELEASE = 0.9975  # per frame (~39 a second): about 10 s to fall back

    def __init__(self) -> None:
        self.peak = 0.0

    def update(self, block: np.ndarray) -> float:
        level = float(np.abs(np.asarray(block, dtype=np.float64)).mean())  # mean |sample|, 0..1
        self.peak = max(level, self.peak * self.RELEASE)
        target = self.TARGET_ENERGY * 65536 / FULL_SCALE  # the same level as a 0..1 sample average
        return float(np.clip(target / max(self.peak, 1e-6), 1.0 / self.MAX_GAIN, self.MAX_GAIN))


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
                            self._feed(analyzer.analyse(audio, self.auto_gain * self.gain))
            except Exception as e:  # device gone, no output device, driver trouble: retry
                self.error = f"Can't listen to the PC's audio: {e}"
                log.warning("%s", self.error)
                self._stop.wait(2.0)
        log.info("stopped listening")
        self.device = ""
