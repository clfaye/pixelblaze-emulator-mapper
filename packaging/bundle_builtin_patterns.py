"""Bundle the app's own built-in patterns (patterns/builtin/*.js) into the UI.

    uv run python packaging/bundle_builtin_patterns.py

Writes web/src/app/builtinPatterns.json: the patterns below, their source exactly as in the .js files
(web/tests/builtin-patterns.test.ts fails if the two drift apart). The three audio strips are ports of
Scott Lawson's audio-reactive-led-strip (MIT; see THIRD_PARTY_NOTICES.md).
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "patterns" / "builtin"
OUT = ROOT / "web" / "src" / "app" / "builtinPatterns.json"

# (file name without .js, name in the library)
PATTERNS = [
    ("noisePlasmaFast", "Three-body noise plasma (fast)"),
    ("aurora", "Aurora bands"),
    ("sparkle", "Deep sparkle"),
    ("lawsonSpectrum", "3D audio (Lawson) - Spectrum"),
    ("lawsonScroll", "3D audio (Lawson) - Scroll"),
    ("lawsonEnergy", "3D audio (Lawson) - Energy"),
]


def main() -> None:
    patterns = [
        {"id": pid, "name": name, "source": (SRC / f"{pid}.js").read_bytes().decode("utf-8")} for pid, name in PATTERNS
    ]
    OUT.write_text(
        json.dumps({"patterns": patterns}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"{len(patterns)} patterns -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
