"""Per-pixel decoding of averaged step images (synthetic images, no video)."""

import numpy as np

from pbmapper.codebook import make_codebook
from pbmapper.decode import decode_images
from pbmapper.loop import PREAMBLE

H, W = 60, 80
# Camera response (BGR channels) to each LED color, with some leakage between channels.
RESPONSE = np.array([[30, 25, 200], [40, 210, 20], [220, 35, 10]], np.float32)  # rows: red, green, blue LED


def render_steps(cb, leds, sigma=1.2, reflections=()):
    """Averaged step images: dark, red, green, blue, then code steps. leds: {index: (x, y)}."""
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dark = np.full((H, W, 3), 12, np.float32)
    imgs = [dark.copy() for _ in range(PREAMBLE + cb.steps)]
    spots = [(i, x, y, 1.0) for i, (x, y) in leds.items()] + [(i, x, y, 0.3) for i, (x, y) in reflections]
    for i, x, y, gain in spots:
        glow = np.exp(-((xx - x) ** 2 + (yy - y) ** 2) / (2 * sigma**2))[..., None] * gain
        for c in range(3):
            imgs[1 + c] += glow * RESPONSE[c]
        for s in range(cb.steps):
            imgs[PREAMBLE + s] += glow * RESPONSE[cb.codes[i, s]]
    return imgs


def test_finds_each_led_at_its_position():
    cb = make_codebook(50)
    leds = {3: (15.3, 20.6), 17: (50.0, 12.2), 42: (62.7, 44.1)}
    out = decode_images(render_steps(cb, leds), cb)
    assert set(out) == set(leds)
    for i, (x, y) in leds.items():
        c = out[i][0]
        assert abs(c.x - x) < 0.3 and abs(c.y - y) < 0.3


def test_leds_whose_glows_touch_are_told_apart():
    cb = make_codebook(50)
    leds = {10: (40.0, 30.0), 11: (43.5, 30.0)}  # 3.5 px apart with ~1.2 px glow
    out = decode_images(render_steps(cb, leds), cb)
    assert set(out) == {10, 11}
    assert out[10][0].x < out[11][0].x


def test_reflection_is_kept_as_a_weaker_candidate():
    cb = make_codebook(50)
    out = decode_images(render_steps(cb, {7: (20.0, 15.0)}, reflections=[(7, (20.0, 48.0))]), cb)
    cands = out[7]
    assert len(cands) == 2
    assert abs(cands[0].y - 15.0) < 0.3 and abs(cands[1].y - 48.0) < 0.5
    assert cands[0].weight > cands[1].weight


def test_dark_image_finds_nothing():
    cb = make_codebook(50)
    assert decode_images(render_steps(cb, {}), cb) == {}
