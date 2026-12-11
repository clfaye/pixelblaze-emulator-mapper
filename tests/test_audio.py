"""The sensor-board sound analysis, on synthetic audio (no sound device needed)."""

import numpy as np
import pytest

from pbmapper.audio import HIGH_MAP, LOW_MAP, NEEDED, RATE, SensorAnalyzer


def tone(hz: float, amp: float = 0.5, n: int = NEEDED) -> np.ndarray:
    return amp * np.sin(2 * np.pi * hz * np.arange(n) / RATE)


def band_of(hz: float) -> int:
    """Which of the 32 bands a frequency falls in, from the board's bin maps."""
    tops = [b * 12.5 for b in LOW_MAP] + [b * RATE / 512 for b in HIGH_MAP]
    edges = [3 * 12.5 - 6.25] + [t + (12.5 if i < 6 else RATE / 1024) for i, t in enumerate(tops)]
    return next(i for i in range(32) if edges[i] <= hz < edges[i + 1])


def test_silence_is_all_zero():
    out = SensorAnalyzer().analyse(np.zeros(NEEDED))
    assert out["frequencyData"] == [0.0] * 32
    assert out["energyAverage"] == 0 and out["maxFrequencyMagnitude"] == 0


@pytest.mark.parametrize("hz", [62.5, 100, 440, 1000, 3000, 8000])  # band centres, away from edges
def test_a_tone_lights_its_band_and_peak(hz):
    out = SensorAnalyzer().analyse(tone(hz))
    data = out["frequencyData"]
    assert len(data) == 32
    assert int(np.argmax(data)) == band_of(hz)
    if hz > 200:  # maxFrequency comes from the 512-point FFT: ~39 Hz resolution
        assert abs(out["maxFrequency"] - hz) <= RATE / 512


def test_levels_scale_like_the_board():
    quiet = SensorAnalyzer().analyse(tone(1000, 0.1))
    loud = SensorAnalyzer().analyse(tone(1000, 0.4))
    # energyAverage is the mean absolute sample of +-16384 audio, as a fraction of 65536
    assert loud["energyAverage"] == pytest.approx(0.4 * 16384 * 2 / np.pi / 65536, rel=0.03)
    assert loud["energyAverage"] == pytest.approx(4 * quiet["energyAverage"], rel=0.02)
    assert max(loud["frequencyData"]) == pytest.approx(4 * max(quiet["frequencyData"]), rel=0.02)
    # gain works like turning the music up
    assert SensorAnalyzer().analyse(tone(1000, 0.1), gain=4)["energyAverage"] == pytest.approx(
        loud["energyAverage"], rel=0.02
    )
    assert all(0 <= v <= 1 for v in loud["frequencyData"])


def test_short_input_is_padded():
    out = SensorAnalyzer().analyse(tone(1000, n=600))
    assert len(out["frequencyData"]) == 32 and out["energyAverage"] > 0


def test_auto_level_makes_quiet_and_loud_music_alike():
    from pbmapper.audio import AutoLevel

    analyzer = SensorAnalyzer()
    out = []
    for amp in (0.02, 0.5):
        level = AutoLevel()
        x = tone(1000, amp)
        for _ in range(5):
            g = level.update(x[-512:])
        out.append(analyzer.analyse(x, g)["energyAverage"])
    assert out[0] == pytest.approx(out[1], rel=0.05)
    assert out[1] == pytest.approx(AutoLevel.TARGET_ENERGY, rel=0.1)


def test_auto_level_does_not_blow_up_silence():
    from pbmapper.audio import AutoLevel

    level = AutoLevel()
    assert level.update(np.zeros(512)) == AutoLevel.MAX_GAIN
    assert SensorAnalyzer().analyse(np.zeros(NEEDED), AutoLevel.MAX_GAIN)["energyAverage"] == 0


def test_auto_level_does_not_clip_sparse_hits():
    """A lone click has a low average; boosting it to the target level would clip it, and loud and soft clicks
    would then look the same. Its peaks stay below full scale, so a louder click still reads louder."""
    from pbmapper.audio import AutoLevel

    n = 512
    loud = np.zeros(n)
    loud[:40] = 0.6 * np.sin(np.arange(40))
    soft = 0.55 * loud
    level = AutoLevel()
    g = 1.0
    for _ in range(5):
        g = level.update(loud)
    assert g * np.abs(loud).max() <= AutoLevel.HEADROOM + 1e-9
    analyzer = SensorAnalyzer()
    e_loud = analyzer.analyse(np.concatenate([np.zeros(NEEDED - n), loud]), g)["energyAverage"]
    e_soft = analyzer.analyse(np.concatenate([np.zeros(NEEDED - n), soft]), g)["energyAverage"]
    assert e_soft / e_loud == pytest.approx(0.55, rel=0.05)
