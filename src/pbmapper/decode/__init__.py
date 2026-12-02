"""Turn one phone clip of the scan loop into "LED number i is at pixel (x, y)".

0. If the phone moved while filming, measure the movement and undo it on every frame
   (:mod:`.stabilize`), so hand-held clips decode like ones from a tripod.
1. Read the clip small and measure how the red, green and blue LED light changes over time.
2. Fit where the loop starts, and how fast the controller's clock runs, against the known step
   pattern; the dark/red/green/blue preamble makes this unambiguous (:mod:`.timing`).
3. Re-read at full size and average, per step, only frames safely inside the step, across every
   loop in the clip: clean dark, red, green, blue and code images (:mod:`.video`).
4. Decode every lit pixel and group pixels by LED number into candidate positions (:mod:`.pixels`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
from numpy.typing import NDArray

from pbmapper.codebook import Codebook
from pbmapper.decode.pixels import Candidate, decode_images
from pbmapper.decode.settings import DecodeSettings
from pbmapper.decode.timing import LoopFit, channel_signal, fit_loop, frames_per_step
from pbmapper.decode.video import ClipError, Progress, SmallClip, average_frames, read_small
from pbmapper.loop import LoopLayout

__all__ = ["Candidate", "ClipError", "ClipResult", "DecodeSettings", "LoopFit", "decode_clip", "decode_images"]


@dataclass
class ClipResult:
    name: str
    width: int
    height: int
    fps: float
    loops: int
    fit_residual: float
    leds: dict[int, list[Candidate]] = field(default_factory=dict)  # LED index -> candidates, strongest first
    preview: NDArray[np.uint8] | None = None  # all LEDs on (BGR), for display

    @property
    def found(self) -> int:
        return len(self.leds)


def decode_clip(
    path: str | Path,
    cb: Codebook,
    layout: LoopLayout,
    settings: DecodeSettings | None = None,
    progress: Progress | None = None,
) -> ClipResult:
    """Decode one clip. Raises :class:`ClipError` with a user-facing message if the clip can't be used."""
    s = settings or DecodeSettings()
    path = Path(path)
    clip = read_small(path, s.signal_width, progress, s.stabilize)
    ts, fps = clip.ts, clip.fps
    signal, contrast = channel_signal(clip.smalls, clip.valid)
    if contrast < s.min_contrast:
        raise ClipError(
            f"The lights barely change in {path.name}. Check the scan pattern is running, the lights are "
            "in view, and the picture isn't too bright or too dark."
        )
    fit = fit_loop(ts, signal, layout, s.max_drift)
    if fit.residual > s.max_fit_residual / 2:
        # A busy scene (daylight, wind, traffic): try the light's colour alone, keep the better fit.
        colour, _ = channel_signal(clip.smalls, clip.valid, colour_only=True)
        fit2 = fit_loop(ts, colour, layout, s.max_drift)
        if fit2.residual < fit.residual:
            fit = fit2
    record_s = 2 * layout.period_ms / 1000 + 1
    if fit.residual > s.max_fit_residual:
        raise ClipError(_no_marker(path.name, clip, record_s))
    groups = frames_per_step(ts, fit, layout.steps, fps)
    if any(not g for g in groups):
        raise ClipError(f"{path.name} needs to cover a full loop. Record about {record_s:.0f} seconds.")
    images = average_frames(path, groups, s.max_width, len(ts), progress, clip.transforms)
    if clip.valid is not None:  # a steadied clip: its edges are filled-in border, not seen light
        h, w = images[0].shape[:2]
        seen = cv2.resize(clip.valid.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) > 0
        for img in images:
            img[~seen] = 0
    if progress:
        progress(0.85, "Reading LED codes")
    leds = decode_images(images, cb, s)
    h, w = images[0].shape[:2]
    all_on = np.clip(images[1] + images[2] + images[3] - 2 * images[0], 0, 255).astype(np.uint8)
    if progress:
        progress(1.0, f"Found {len(leds)} LEDs")
    return ClipResult(path.name, w, h, fps, fit.loops, fit.residual, leds, all_on)


def _no_marker(name: str, clip: SmallClip, record_s: float) -> str:
    """Why the scan's start marker wasn't found, most likely cause first, each with what to do."""
    seconds = (clip.ts[-1] - clip.ts[0]) / 1000 if len(clip.ts) > 1 else 0.0
    causes = []
    if seconds < record_s:
        causes.append(f"the clip is only {seconds:.0f} seconds long: record at least {record_s:.0f}")
    if clip.transforms is not None:
        moved = max(float(np.hypot(t[0, 2], t[1, 2])) for t in clip.transforms)
        if moved > 0.03:  # 3% of the picture width
            causes.append("the camera moved a lot: hold it still, or rest it on something")
    causes += [
        "the scan pattern wasn't playing: start it on the Pixelblaze (step 3) before filming",
        "other lights changed in the picture (car headlights, a flashlight): film again when it's quiet",
    ]
    return (
        f"Couldn't find the scan pattern's red-green-blue start marker in {name}. Most likely: "
        + "; or ".join(causes)
        + "."
    )
