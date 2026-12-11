"""Beat This! Live in the app (pbmapper.beats): the model file loads, finds the beats of a drum loop as it streams,
and LiveBeats reports them on the caller's clock."""

from __future__ import annotations

import numpy as np
import pytest

from pbmapper.beats.live import available

pytestmark = pytest.mark.skipif(bool(available()), reason=available() or "")

SR = 22_050


def drum_loop(bpm: float, seconds: float, sr: int = SR) -> tuple[np.ndarray, list[float]]:
    rng = np.random.default_rng(3)
    x = np.zeros(int(seconds * sr), dtype=np.float32)
    period = 60 / bpm
    beats = [0.25 + k * period for k in range(int((seconds - 0.5) / period))]
    n = int(0.3 * sr)
    t = np.arange(n) / sr
    kick = np.sin(2 * np.pi * np.cumsum(50 + 80 * np.exp(-t / 0.03)) / sr) * np.exp(-t / 0.1)
    snare = rng.standard_normal(n) * np.exp(-t / 0.05) * 0.5
    hat = rng.standard_normal(n) * np.exp(-t / 0.01) * 0.2
    for k, b in enumerate(beats):
        i = int(b * sr)
        x[i : i + n] += (kick if k % 2 == 0 else snare)[: len(x) - i]
        j = int((b + period / 2) * sr)
        if j < len(x):
            x[j : j + n] += hat[: len(x) - j]
    return 0.5 * x / np.abs(x).max(), beats


def test_model_streams_the_beats_of_a_drum_loop() -> None:
    from pbmapper.beats.live import BeatStream

    x, truth = drum_loop(120, 16)
    s = BeatStream()
    found = []
    for i in range(0, len(x), 551):  # ~25 ms pieces, as the PC's sound arrives
        found += s.feed(x[i : i + 551])
    times = [b.time for b in found if b.time > 4]
    late = [t for t in truth if t > 4.2]
    # Most true beats have a model beat within 80 ms (it reports them about 40 ms late).
    hits = sum(any(-0.02 <= f - t <= 0.08 for f in times) for t in late)
    assert hits >= 0.8 * len(late), (hits, len(late), times[:8])
    gaps = np.diff(times)
    assert np.median(gaps) == pytest.approx(0.5, abs=0.03)


def test_live_beats_report_how_long_ago() -> None:
    from pbmapper.audio import LiveBeats

    x, _ = drum_loop(120, 10, sr=48_000)
    live = LiveBeats(48_000)
    events = []
    block = 1200
    for i in range(0, len(x), block):
        end = (i + block) / 48_000
        live.add(x[i : i + block], end)
        got = live.take(end)
        assert 0 <= got["prob"] <= 1
        events += [(end - e["ago"]) for e in got["events"]]
        assert all(0 <= e["ago"] < 0.5 for e in got["events"])
    assert len(events) >= 12
    assert np.median(np.diff(events)) == pytest.approx(0.5, abs=0.03)
