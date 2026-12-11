"""Sound bench, step 1: a sound file -> the sensor-board frames the emulator would get live.

Runs the file through the same path as the app's live PC sound (audio.py: 25 ms blocks, the automatic level, the
board's analysis, Beat This! Live's beats), and writes the frames as JSON: {"fps", "seconds", "frames": [{t,
frequencyData, energyAverage, maxFrequency, maxFrequencyMagnitude, beat}]}. WAV files only (16/24/32-bit or float).

    uv run python tools/sound_frames.py song.wav frames.json [--no-level] [--no-beats]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

from pbmapper.audio import HIGH_N, NEEDED, RATE, AutoLevel, LiveBeats, SensorAnalyzer

BLOCK_S = 0.025  # as LoopbackListener: 25 ms blocks


def read_wav(path: Path) -> tuple[int, np.ndarray]:
    """Mono floats in -1..1 at the file's rate."""
    rate, data = wavfile.read(path)
    x = np.asarray(data, dtype=np.float64)
    if data.dtype.kind == "i":
        x /= float(np.iinfo(data.dtype).max)
    elif data.dtype.kind == "u":
        x = (x - 128.0) / 128.0
    if x.ndim == 2:
        x = x.mean(axis=1)
    return int(rate), x


def frames(path: Path, level: bool = True, beats: bool = True) -> dict:
    rate, x = read_wav(path)
    live = LiveBeats(rate) if beats else None
    audio20 = resample_poly(x, RATE, rate) if rate != RATE else x
    block = round(BLOCK_S * RATE)
    analyzer, leveller = SensorAnalyzer(), AutoLevel()
    out = []
    for end in range(block, len(audio20) + 1, block):
        buf = audio20[max(0, end - NEEDED) : end]
        gain = leveller.update(buf[-HIGH_N:]) if level else 1.0
        f = analyzer.analyse(buf, gain)
        t = end / RATE
        f["t"] = round(t, 4)
        if live is not None:
            k = len(out)
            live.add(x[round(k * BLOCK_S * rate) : round((k + 1) * BLOCK_S * rate)], t)
            f["beat"] = live.take(t)
        out.append(f)
    return {"fps": 1 / BLOCK_S, "seconds": len(audio20) / RATE, "frames": out}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("wav", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--no-level", action="store_true", help="skip the automatic level (as a board on line-in)")
    ap.add_argument("--no-beats", action="store_true", help="no Beat This! Live beats (the built-in tracker only)")
    a = ap.parse_args()
    data = frames(a.wav, level=not a.no_level, beats=not a.no_beats)
    a.out.write_text(json.dumps(data))
    print(f"{a.wav.name}: {len(data['frames'])} frames, {data['seconds']:.1f} s", file=sys.stderr)


if __name__ == "__main__":
    main()
