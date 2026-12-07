"""Weak-spot pictures: where the map is least sure, shown on the clip that sees it best.

After a map is built, LEDs found by one clip only (blue in the Coverage view), filled in between found
neighbours (yellow) or never seen (red) are "weak"; LEDs found by two or more clips (green) are not. Nearby weak LEDs are grouped into clumps; for each clump the clip that
sees most of them is picked, and its all-LEDs-on picture is drawn with the clump's area bright, the
weak LEDs circled and numbered, and a short caption. The user takes these outside to see where to
film next.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
from numpy.typing import NDArray

from pbmapper.decode import ClipResult
from pbmapper.solver.result import MapResult, Placement

# The Coverage view's colours (BGR), so a circle on a picture matches the LED's colour in the app.
BLUE = (255, 140, 40)  # found by one clip only
YELLOW = (0, 230, 255)  # filled in
RED = (40, 40, 255)  # never seen
MERGE_GAP = 12  # weak runs this close (in LED numbers) and best seen by the same clip become one clump
MIN_CLUMP = 5  # fewer weak LEDs than this aren't worth a picture
HINT = "Film these from another spot, 45-90 degrees around, with them well in frame and not blocked by leaves."


@dataclass
class WeakSpot:
    first: int
    last: int
    leds: list[int]  # the weak LEDs in first..last
    clip: str  # the clip that sees most of them
    visible: int  # how many of them that clip shows
    one_view: int
    filled_in: int
    guessed: int
    image: NDArray[np.uint8] | None = None  # BGR picture
    kind_of: dict[int, int] | None = None  # LED -> 1 one clip, 2 filled in, 3 never seen (circle colours)

    @property
    def summary(self) -> str:
        """In the build report's words: not every LED between first and last is weak, only the ones counted."""
        return f"Between LEDs {self.first} and {self.last}: {len(self.leds)} weak ({', '.join(self.kinds)})"

    @property
    def kinds(self) -> list[str]:
        kinds = []
        if self.one_view:
            kinds.append(f"{self.one_view} found by one clip only (blue)")
        if self.filled_in:
            kinds.append(f"{self.filled_in} filled in (yellow)")
        if self.guessed:
            kinds.append(f"{self.guessed} never seen (red)")
        return kinds

    @property
    def file_name(self) -> str:
        return f"LEDs_{self.first:03d}-{self.last:03d}_{self.clip.rsplit('.', 1)[0]}.jpg"


def weak_mask(m: MapResult) -> NDArray[np.bool_]:
    weak = (m.status != Placement.MEASURED) | (m.views < 2)
    weak[m.last_seen + 1 :] = False  # past the last LED any clip saw: most likely not there at all
    return np.asarray(weak, dtype=bool)


def _runs(weak: NDArray[np.bool_]) -> list[tuple[int, int]]:
    runs: list[tuple[int, int]] = []
    start = None
    for i, w in enumerate([*weak.tolist(), False]):
        if w and start is None:
            start = i
        elif not w and start is not None:
            runs.append((start, i - 1))
            start = None
    return runs


def find_weak_spots(clips: list[ClipResult], m: MapResult) -> list[WeakSpot]:
    """The clumps of weak LEDs, each with its best clip (no pictures yet; see :func:`draw`)."""
    usable = [c for c in clips if c.preview is not None and c.name in m.clips_used] or [
        c for c in clips if c.preview is not None
    ]
    if not usable:
        return []
    weak = weak_mask(m)

    def best(a: int, b: int) -> ClipResult:
        return max(usable, key=lambda c: sum(1 for i in range(a, b + 1) if weak[i] and i in c.leds))

    clumps: list[list[int]] = []
    for a, b in _runs(weak):
        if clumps and a - clumps[-1][1] <= MERGE_GAP and best(*clumps[-1]).name == best(a, b).name:
            clumps[-1][1] = b
        else:
            clumps.append([a, b])

    spots = []
    for a, b in clumps:
        ids = [i for i in range(a, b + 1) if weak[i]]
        if len(ids) < MIN_CLUMP:
            continue
        c = best(a, b)
        st = m.status[ids]
        spots.append(
            WeakSpot(
                first=a,
                last=b,
                leds=ids,
                clip=c.name,
                visible=sum(1 for i in ids if i in c.leds),
                one_view=int(((st == Placement.MEASURED) & (m.views[ids] == 1)).sum()),
                filled_in=int((st == Placement.INTERPOLATED).sum()),
                guessed=int((st == Placement.GUESSED).sum()),
                kind_of={
                    i: 1 if m.status[i] == Placement.MEASURED else 2 if m.status[i] == Placement.INTERPOLATED else 3
                    for i in ids
                },
            )
        )
    return spots


def _text(img: NDArray[np.uint8], s: str, org: tuple[int, int], scale: float, color: tuple[int, int, int]) -> None:
    th = max(1, round(2 * scale))
    cv2.putText(img, s, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), th + 4, cv2.LINE_AA)
    cv2.putText(img, s, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, th, cv2.LINE_AA)


def _shown(c: ClipResult, ids: list[int]) -> list[int]:
    """The clump's LEDs the clip shows, leaving out stray misreads far from every other one."""
    shown = [i for i in ids if i in c.leds]
    if len(shown) < 4:
        return shown
    p = np.array([[c.leds[i][0].x, c.leds[i][0].y] for i in shown])
    d = np.linalg.norm(p[:, None] - p[None], axis=2)
    np.fill_diagonal(d, np.inf)
    nn = d.min(axis=1)
    return [i for i, v in zip(shown, nn, strict=True) if v <= 5 * np.median(nn) + 20]


def draw(spot: WeakSpot, c: ClipResult) -> NDArray[np.uint8]:
    """The clip's all-on picture with the spot's area bright and its weak LEDs circled and numbered."""
    assert c.preview is not None
    img = np.clip(c.preview.astype(np.float32) * 1.6, 0, 255).astype(np.uint8)
    h, w = img.shape[:2]
    k = w / 1920  # sizes below are for a 1920-wide frame
    shown = _shown(c, spot.leds)
    if shown:
        pts = np.array([[c.leds[i][0].x, c.leds[i][0].y] for i in shown])
        pad = 60 * k
        x0, y0 = (max(0, int(v)) for v in pts.min(axis=0) - pad)
        x1, y1 = pts.max(axis=0) + pad
        x1, y1 = min(w, int(x1)), min(h, int(y1))
        dim = (img * 0.45).astype(np.uint8)
        dim[y0:y1, x0:x1] = img[y0:y1, x0:x1]
        img = dim
        cv2.rectangle(img, (x0, y0), (x1, y1), (0, 200, 255), max(1, round(2 * k)), cv2.LINE_AA)
    colors = {1: BLUE, 2: YELLOW, 3: RED}
    for n, i in enumerate(shown):
        p = (round(c.leds[i][0].x), round(c.leds[i][0].y))
        color = colors[(spot.kind_of or {}).get(i, 1)]
        cv2.circle(img, p, max(4, round(14 * k)), color, max(1, round(2 * k)), cv2.LINE_AA)
        if i in (shown[0], shown[-1]) or n % 3 == 0:  # the ends and every third: numbers stay readable
            _text(img, str(i), (p[0] + round(14 * k), p[1] - round(10 * k)), 0.7 * k, color)
    _text(
        img,
        f"Between LEDs {spot.first} and {spot.last}: {len(spot.leds)} weak",
        (round(30 * k), round(50 * k)),
        1.0 * k,
        (255, 255, 255),
    )
    _text(img, ", ".join(spot.kinds), (round(30 * k), round(90 * k)), 0.8 * k, (255, 255, 255))
    _text(
        img,
        f"Best view: {spot.clip} ({len(shown)} of them visible here).",
        (round(30 * k), round(130 * k)),
        0.8 * k,
        (255, 255, 255),
    )
    _text(img, HINT, (round(30 * k), round(170 * k)), 0.75 * k, (180, 255, 255))
    return np.asarray(img, dtype=np.uint8)


def weak_spots(clips: list[ClipResult], m: MapResult) -> list[WeakSpot]:
    """:func:`find_weak_spots` with every picture drawn."""
    by_name = {c.name: c for c in clips}
    spots = find_weak_spots(clips, m)
    for s in spots:
        s.image = draw(s, by_name[s.clip])
    return spots
