"""Sound bench: test signals with exact answers (click tracks, a drum loop, a tempo change, 3/4 and 4/4 bars,
quiet and loud copies, silence), written as WAV files plus truth.json (tempo, beats per bar, beat times).

    uv run python tools/make_test_signals.py OUTPUT_FOLDER
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

SR = 44_100
rng = np.random.default_rng(7)


def click(n: int, accent: bool) -> np.ndarray:
    t = np.arange(n) / SR
    env = np.exp(-t / 0.012)
    tone = np.sin(2 * np.pi * (1500 if accent else 1000) * t) + 0.5 * rng.standard_normal(n)
    return (1.0 if accent else 0.55) * env * tone / 1.5


def kick(n: int) -> np.ndarray:
    t = np.arange(n) / SR
    f = 50 + 70 * np.exp(-t / 0.03)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.12)


def hat(n: int) -> np.ndarray:
    t = np.arange(n) / SR
    return 0.25 * rng.standard_normal(n) * np.exp(-t / 0.02)


def place(out: np.ndarray, at: float, sound: np.ndarray) -> None:
    i = int(at * SR)
    n = min(len(sound), len(out) - i)
    if n > 0:
        out[i : i + n] += sound[:n]


def beats_for(bpm_at, seconds: float) -> list[float]:
    t, out = 0.25, []
    while t < seconds:
        out.append(round(t, 5))
        t += 60.0 / bpm_at(t)
    return out


def track(seconds, bpm_at, per_bar=4, style="click", gain=0.7):
    out = np.zeros(int(seconds * SR))
    beats = beats_for(bpm_at, seconds)
    for k, b in enumerate(beats):
        down = k % per_bar == 0
        if style == "click":
            place(out, b, click(int(0.08 * SR), down))
        else:  # a simple drum loop: kick on 1 and 3 (accented downbeat), hats on every eighth, snare-ish on 2 and 4
            if k % 2 == 0:
                place(out, b, kick(int(0.4 * SR)) * (1.0 if down else 0.8))
            else:
                place(out, b, 0.6 * rng.standard_normal(int(0.1 * SR)) * np.exp(-np.arange(int(0.1 * SR)) / SR / 0.04))
            place(out, b, hat(int(0.05 * SR)))
            place(out, b + 30.0 / bpm_at(b), hat(int(0.05 * SR)))
    out *= gain / max(1e-9, np.abs(out).max())
    return out, beats


def main() -> None:
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    truth = {}
    cases = [(f"click-{bpm}", 45, lambda t, b=bpm: b, 4, "click", 0.7, bpm) for bpm in (60, 90, 120, 128, 140, 174)]
    cases += [(f"drums-{bpm}", 45, lambda t, b=bpm: b, 4, "drums", 0.7, bpm) for bpm in (100, 128)]
    cases += [
        ("change-120-to-140", 60, lambda t: 120 if t < 30 else 140, 4, "drums", 0.7, None),
        ("waltz-3-4-120", 45, lambda t: 120, 3, "click", 0.7, 120),
        ("drums-120-quiet", 45, lambda t: 120, 4, "drums", 0.02, 120),
        ("drums-120-loud", 45, lambda t: 120, 4, "drums", 0.9, 120),
    ]
    for name, secs, bpm_at, per_bar, style, gain, bpm in cases:
        audio, beats = track(secs, bpm_at, per_bar, style, gain)
        wavfile.write(folder / f"{name}.wav", SR, (audio * 32767).astype(np.int16))
        truth[name] = {"bpm": bpm, "perBar": per_bar, "beats": beats}
    wavfile.write(folder / "silence.wav", SR, np.zeros(20 * SR, dtype=np.int16))
    truth["silence"] = {"bpm": None, "perBar": None, "beats": []}
    (folder / "truth.json").write_text(json.dumps(truth, indent=1))
    print(f"{len(truth)} signals in {folder}")


if __name__ == "__main__":
    main()
