"""What the solver produces."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from enum import IntEnum
from typing import Literal

import numpy as np
from numpy.typing import NDArray


class Placement(IntEnum):
    """How an LED's position was obtained. The values are part of the UI contract (coverage colors)."""

    MISSING = 0  # internal only: never in a finished map
    MEASURED = 1  # seen and located
    INTERPOLATED = 2  # filled in along the strip between measured neighbors
    GUESSED = 3  # never seen; placed next to the nearest measured LED


@dataclass(frozen=True)
class CameraPose:
    name: str
    position: tuple[float, float, float]  # in the map's frame and units
    forward: tuple[float, float, float]  # viewing direction, unit length


@dataclass
class MapResult:
    n: int
    mode: Literal["2d", "3d"]
    points: NDArray[np.float64]  # (n, 2 or 3), every row filled; see status
    status: NDArray[np.int_]  # (n,) Placement values
    views: NDArray[np.int_]  # (n,) how many clips saw each LED (after cleanup)
    clips_used: list[str] = field(default_factory=list)
    clips_rejected: dict[str, str] = field(default_factory=dict)  # clip name -> reason, for the user
    rms_px: float = 0.0  # reprojection error of the 3D fit
    focal_px: float = 0.0  # fitted focal length for a 1920-wide frame
    k1: float = 0.0  # fitted radial lens distortion
    cameras: list[CameraPose] = field(default_factory=list)
    last_seen: int = -1  # highest LED number any clip found (the strip may be shorter than n)

    def counts(self) -> dict[str, int]:
        # LEDs past the last one seen are most likely not there at all (pixel count set high on
        # purpose), so they're reported separately rather than as never-seen LEDs.
        tail = np.arange(self.n) > self.last_seen
        return {
            "measured": int((self.status == Placement.MEASURED).sum()),
            # of those, placed from one clip's sight line between placed neighbours (see solver/wire.py)
            "one_view": int(((self.status == Placement.MEASURED) & (self.views == 1)).sum()),
            "interpolated": int((self.status == Placement.INTERPOLATED).sum()),
            "guessed": int(((self.status == Placement.GUESSED) & ~tail).sum()),
            "beyond_last_seen": int(tail.sum()),
        }

    def trimmed(self, count: int) -> MapResult:
        """The same map for only the first ``count`` LEDs."""
        k = max(1, min(count, self.n))
        return replace(
            self,
            n=k,
            points=self.points[:k].copy(),
            status=self.status[:k].copy(),
            views=self.views[:k].copy(),
            last_seen=min(self.last_seen, k - 1),
        )

    def pixelblaze_map(self, decimals: int = 1) -> list[list[float]]:
        """The map as the Pixelblaze Mapper's JSON array (one [x, y] or [x, y, z] per LED)."""
        return [[round(float(v), decimals) for v in p] for p in self.points]
