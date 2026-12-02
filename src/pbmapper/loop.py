"""The scan loop the Pixelblaze plays by itself while you film it.

Steps, each STEP_MS long, repeating forever:
    0: all dark          (background)
    1: all red           \
    2: all green          > color calibration, and the marker that finds the loop in video
    3: all blue          /
    4..: code steps      (each LED shows its own color, see codebook.py)
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from pbmapper.codebook import Codebook, make_codebook

PREAMBLE = 4
STEP_MS = 300.0
LEVEL = 0.55  # LED brightness during the scan (0..1)


@dataclass(frozen=True)
class LoopLayout:
    code_steps: int
    step_ms: float = STEP_MS

    @property
    def steps(self) -> int:
        return PREAMBLE + self.code_steps

    @property
    def period_ms(self) -> float:
        return self.steps * self.step_ms

    def template(self) -> np.ndarray:
        """(steps, 3) expected share of red/green/blue light (each channel scaled to its maximum)."""
        t = np.zeros((self.steps, 3), np.float32)
        t[1, 0] = t[2, 1] = t[3, 2] = 1.0
        t[PREAMBLE:] = 1.0 / 3.0
        return t


def layout_for(cb: Codebook, step_ms: float = STEP_MS) -> LoopLayout:
    return LoopLayout(cb.steps, step_ms)


def pattern_source(n_pixels: int, step_ms: float = STEP_MS, level: float = LEVEL) -> str:
    """Pixelblaze pattern source for the scan loop. Codes are baked in so device and decoder agree."""
    cb = make_codebook(n_pixels)
    # One base-3 number per pixel (digit s = color in code step s). Up to 9 digits per number
    # (3^9 = 19683 fits Pixelblaze 16.16 integers); a second array holds steps 9 and up.
    lo = cb.codes[:, :9].astype(np.int64)
    packed = (lo * (3 ** np.arange(lo.shape[1]))).sum(axis=1)
    hi = cb.codes[:, 9:].astype(np.int64)
    if hi.shape[1] > 9:
        raise ValueError(f"{n_pixels} pixels is more than this pattern supports")
    packed_hi = (hi * (3 ** np.arange(hi.shape[1]))).sum(axis=1) if hi.shape[1] else None

    def rows_of(vals: np.ndarray) -> str:
        return ",\n  ".join(", ".join(str(int(v)) for v in vals[i : i + 20]) for i in range(0, len(vals), 20))

    hi_decl = f"var codesHi = [\n  {rows_of(packed_hi)}\n]\n" if packed_hi is not None else ""
    pick = "s < 9 ? codes[i] : codesHi[i]" if packed_hi is not None else "codes[i]"
    shift = "s % 9" if packed_hi is not None else "s"
    steps = PREAMBLE + cb.steps
    return f"""/*
  Pixelblaze Emulator Mapper scan loop ({n_pixels} pixels).

  Plays by itself, forever: dark, red, green, blue, then {cb.steps} color-code steps,
  {step_ms:g} ms each ({steps * step_ms / 1000:g} s per loop). Film about 10 seconds from
  each spot, holding the phone still, then import the clips into Pixelblaze Emulator Mapper.

  Set up for {n_pixels} pixels: set the Pixelblaze pixel count to the same number.
  If you don't know exactly how many LEDs you have, use a number that's more than
  you have; the scan finds the real count as long as it's no more than {n_pixels}.
*/

var N = {n_pixels}
var STEP_MS = {step_ms:g}
var STEPS = {steps}
var LEVEL = {level:g}

// One base-3 number per pixel: digit s = color in code step s (0 red, 1 green, 2 blue).
var codes = [
  {rows_of(packed)}
]
{hi_decl}
var sym = array(N)
var t = 0
var step = -1
export var mapperStep = 0

function loadCodeStep(s) {{
  for (i = 0; i < N; i++) {{
    c = {pick}
    for (j = 0; j < {shift}; j++) c = floor(c / 3)
    sym[i] = c % 3
  }}
}}

export function beforeRender(delta) {{
  t = (t + delta) % (STEP_MS * STEPS)
  s = floor(t / STEP_MS)
  if (s != step) {{
    step = s
    mapperStep = s
    if (s >= {PREAMBLE}) loadCodeStep(s - {PREAMBLE})
  }}
}}

export function render(index) {{
  if (index >= N || step <= 0) {{
    rgb(0, 0, 0)
    return
  }}
  k = step < {PREAMBLE} ? step - 1 : sym[index]
  if (k == 0) rgb(LEVEL, 0, 0)
  else if (k == 1) rgb(0, LEVEL, 0)
  else rgb(0, 0, LEVEL)
}}
"""


def led_colors(cb: Codebook, layout: LoopLayout, t_ms: np.ndarray, level: float = LEVEL) -> np.ndarray:
    """What each LED shows at loop time t_ms (one time per LED): (n, 3) RGB 0..1. For simulation."""
    k = (np.floor(t_ms / layout.step_ms).astype(int)) % layout.steps
    out = np.zeros((len(t_ms), 3), np.float32)
    idx = np.arange(len(t_ms))
    cal = (k >= 1) & (k < PREAMBLE)
    out[idx[cal], k[cal] - 1] = level
    code = k >= PREAMBLE
    out[idx[code], cb.codes[idx[code], k[code] - PREAMBLE]] = level
    return out
