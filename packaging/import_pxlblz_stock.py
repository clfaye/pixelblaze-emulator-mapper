"""Refresh the patterns and sample map shapes bundled from PXLBLZ-IDE (ISC license).

    uv run python packaging/import_pxlblz_stock.py

Writes web/src/app/stockPatterns.json (patterns) and web/src/app/stockMaps.json (the surface, shell and
volume map shapes, which are plain Pixelblaze Mapper sources: a ``function (pixelCount)`` returning points).

Needs the GitHub CLI (``gh``). Patterns that only work through PXLBLZ-IDE's own transpiler (they call its
SDF / Shader / Noise helper libraries, which a Pixelblaze doesn't have) are left out: each one was checked
against a Pixelblaze 3's own compiler (firmware 3.70) and these did not compile.
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
from pathlib import Path

REPO = "jon-whiteroomsoftware/PXLBLZ-IDE"
APP = Path(__file__).resolve().parents[1] / "web" / "src" / "app"
OUT = APP / "stockPatterns.json"
MAPS_OUT = APP / "stockMaps.json"
# The map shapes to bring over: (group, source file, name). PXLBLZ-IDE's path and custom maps are left out.
MAPS = [
    ("Surfaces", "plane", "Square"),
    ("Surfaces", "wide", "Wide 2:1"),
    ("Surfaces", "panel-winding", "2D panel winding"),
    ("Surfaces", "cylinder-surface", "Cylinder surface (2D)"),
    ("Surfaces", "cylinder-spatial", "Cylinder (3D)"),
    ("Shells", "cube-shell", "Cube shell"),
    ("Shells", "sphere", "Sphere shell"),
    ("Shells", "star-shell", "Star shell"),
    ("Shells", "tetra-shell", "Tetra shell"),
    ("Volumes", "cube", "Cube volume"),
    ("Volumes", "sphere-volume", "Sphere volume"),
    ("Volumes", "star-volume", "Star volume"),
    ("Volumes", "tetra-volume", "Tetra volume"),
]
# Don't compile on a Pixelblaze (need PXLBLZ-IDE's transpiler).
EXCLUDE = {
    "Caustics",
    "EasedSweep",
    "IQPalettes",
    "KaleidoBloom",
    "KineticSculpture",
    "Kishimisu",
    "MagneticFilaments",
    "MoireCathedral",
    "NebulaSphere",
    "NeonSquircles",
    "PhantomStar",
    "PlasmaNebula",
    "SceneSplice",
    "ShaderShowcase",
    "ShapeShifter",
    "TopographicBloom",
    "ZippyZaps",
}


def gh(path: str) -> str:
    return subprocess.run(["gh", "api", path], capture_output=True, text=True, check=True, encoding="utf-8").stdout


def display_name(file_id: str, source: str) -> str:
    m = re.search(r"^//\s*Pattern:\s*(.+)$", source, re.MULTILINE)
    if m:
        return m.group(1).strip()
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", file_id)
    return spaced.replace("_", " ").strip()


def main() -> None:
    sha = json.loads(gh(f"repos/{REPO}/commits/HEAD"))["sha"]
    tree = json.loads(gh(f"repos/{REPO}/git/trees/{sha}?recursive=1"))["tree"]
    prefix = "src/pixelblaze/stock/patterns/"
    patterns = []
    for t in sorted(tree, key=lambda t: t["path"].lower()):
        path = t["path"]
        if t["type"] != "blob" or not path.startswith(prefix) or not path.endswith(".js"):
            continue
        file_id = path[len(prefix) : -3]
        if file_id in EXCLUDE:
            continue
        source = base64.b64decode(json.loads(gh(f"repos/{REPO}/git/blobs/{t['sha']}"))["content"]).decode("utf-8")
        patterns.append({"id": file_id, "name": display_name(file_id, source), "source": source})
    OUT.write_text(
        json.dumps({"from": f"https://github.com/{REPO}", "commit": sha, "patterns": patterns}, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"wrote {len(patterns)} patterns from {REPO}@{sha[:10]} to {OUT}")

    blobs = {t["path"]: t["sha"] for t in tree if t["type"] == "blob"}
    maps = []
    for group, file_id, name in MAPS:
        sha_ = blobs[f"src/pixelblaze/stock/maps/sources/{file_id}.js"]
        source = base64.b64decode(json.loads(gh(f"repos/{REPO}/git/blobs/{sha_}"))["content"]).decode("utf-8")
        maps.append({"id": file_id, "group": group, "name": name, "source": source})
    MAPS_OUT.write_text(
        json.dumps({"from": f"https://github.com/{REPO}", "commit": sha, "maps": maps}, indent=1) + "\n",
        encoding="utf-8",
    )
    print(f"wrote {len(maps)} map shapes to {MAPS_OUT}")


if __name__ == "__main__":
    main()
