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
# The Input emulator's test patterns (their own set, so libraries that already have the patterns above get them).
INPUT_TESTS = [
    ("inputButtons", "Input test - Buttons"),
    ("inputAnalog", "Input test - Analog"),
    ("inputTouch", "Input test - Touch"),
    ("inputRotary", "Input test - Rotary"),
    ("inputAll", "Input test - All four"),
    ("inputPins", "Input test - Pins"),
    ("outputPin25", "Output test - Pin 25"),
    ("inputControls", "Input test - Controls (OSC, DMX, remote)"),
    ("sensorLight", "Sensor test - Light"),
    ("sensorBubble", "Sensor test - Bubble level (accelerometer)"),
    ("sensorAnalog", "Sensor test - Analog inputs"),
    ("sensorSixAxis", "Sensor test - Six-axis (Pico+)"),
]


def main() -> None:
    patterns = [
        {"id": pid, "name": name, "source": (SRC / f"{pid}.js").read_bytes().decode("utf-8")} for pid, name in PATTERNS
    ] + [
        {"id": pid, "name": name, "source": (SRC / f"{pid}.js").read_bytes().decode("utf-8"), "set": "inputs"}
        for pid, name in INPUT_TESTS
    ]
    OUT.write_text(
        json.dumps({"patterns": patterns}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"{len(patterns)} patterns -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
