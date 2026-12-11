"""Build the Windows app folder: dist/PixelblazeEmulatorMapper/PixelblazeEmulatorMapper.exe (zip that folder to share).

    .venv\\Scripts\\python.exe packaging\\build_exe.py

Rebuilds the UI first if Node is available (otherwise uses the committed src/pbmapper/ui/index.html).
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    npm = shutil.which("npm") or shutil.which("npm.cmd")
    if npm and (ROOT / "web" / "node_modules").exists():
        subprocess.run([npm, "run", "build"], cwd=ROOT / "web", check=True)
    ui = ROOT / "src" / "pbmapper" / "ui" / "index.html"
    if not ui.exists():
        sys.exit("UI not built: run `npm install && npm run build` in web/ first.")

    import PyInstaller.__main__

    sep = ";" if sys.platform == "win32" else ":"
    beats = ROOT / "src" / "pbmapper" / "beats"

    PyInstaller.__main__.run(
        [
            str(ROOT / "packaging" / "launch.py"),
            "--name",
            "PixelblazeEmulatorMapper",
            "--windowed",
            "--noconfirm",
            "--clean",
            "--paths",
            str(ROOT / "src"),
            "--add-data",
            f"{ui}{sep}ui",
            # Beat This! Live: the ONNX model, its spectrogram filter and its licence, next to pbmapper/beats/live.py.
            "--add-data",
            f"{beats / 'beat_this_live.onnx'}{sep}pbmapper/beats",
            "--add-data",
            f"{beats / 'beat_this_live_mel.npz'}{sep}pbmapper/beats",
            "--add-data",
            f"{beats / 'LICENSE-beat_this.txt'}{sep}pbmapper/beats",
            "--collect-all",
            "webview",
            "--collect-all",
            "soundcard",  # its Windows backend reads a C header file at runtime
            "--hidden-import",
            "clr",
            "--exclude-module",
            "tkinter",
            "--exclude-module",
            "matplotlib",
            "--exclude-module",
            "pytest",
            "--distpath",
            str(ROOT / "dist"),
            "--workpath",
            str(ROOT / "build"),
            "--specpath",
            str(ROOT / "build"),
        ]
    )
    out = ROOT / "dist" / "PixelblazeEmulatorMapper"
    for doc in ("LICENSE", "THIRD_PARTY_NOTICES.md", "README.md"):
        shutil.copy2(ROOT / doc, out / doc)
    archive = shutil.make_archive(str(ROOT / "dist" / "PixelblazeEmulatorMapper-windows"), "zip", out.parent, out.name)
    print("built", out / "PixelblazeEmulatorMapper.exe")
    print("zip  ", archive)


if __name__ == "__main__":
    main()
