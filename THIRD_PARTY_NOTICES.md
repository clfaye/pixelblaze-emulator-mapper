# Third-party notices

Pixelblaze Emulator Mapper is MIT-licensed (see [LICENSE](LICENSE)). The Windows release bundles the components below, each
under its own license. Full license texts ship inside the release folder next to each package (PyInstaller copies the
`*.dist-info` license files), and are available from each project.

| Component | Used for | License |
|---|---|---|
| [Ace](https://ace.c9.io/) (`ace-builds`) | Code and map editors in the UI (bundled into `ui/index.html`) | BSD-3-Clause, Copyright (c) 2010 Ajax.org B.V. |
| [NumPy](https://numpy.org/) | Arrays and linear algebra | BSD-3-Clause (plus bundled 0BSD, MIT, Zlib, CC0 parts) |
| [OpenCV](https://opencv.org/) (`opencv-python-headless`) | Video reading, pose estimation | Apache-2.0 |
| [SciPy](https://scipy.org/) | Bundle adjustment (least squares) | BSD-3-Clause |
| [pywebview](https://pywebview.flowrl.com/) | Desktop window | BSD-3-Clause |
| [SoundCard](https://github.com/bastibe/SoundCard) (`soundcard`) | Hearing what the PC plays, for sound-reactive patterns | BSD-3-Clause |
| [Beat This! Live](https://github.com/CPJKU/beat_this_live) (CPJKU, JKU Linz) | The emulator's beat tracker: its weights, exported to ONNX (`src/pbmapper/beats/beat_this_live.onnx`, from `beat_this_live.ckpt`); its model code is used only to export it (`tools/beat_this_model/`) | MIT, Copyright (c) 2026 Institute of Computational Perception, JKU Linz; text in `src/pbmapper/beats/LICENSE-beat_this.txt`. Its authors note that some of the training audio is copyrighted |
| [ONNX Runtime](https://onnxruntime.ai/) (`onnxruntime`) | Runs the beat model | MIT (plus bundled third-party parts listed in its notices file) |
| [FlatBuffers](https://flatbuffers.dev/), [protobuf](https://protobuf.dev/) | ONNX Runtime dependencies | Apache-2.0; BSD-3-Clause |
| [python-soxr](https://github.com/dofuuz/python-soxr) (`soxr`) | Resampling the PC's sound for the beat model | LGPL-2.1-or-later; shipped as a separate library file in the app folder, so it can be replaced |
| [Python.NET](https://pythonnet.github.io/) (`pythonnet`, `clr_loader`) | WebView2 access on Windows | MIT |
| [bottle](https://bottlepy.org/), proxy_tools | pywebview dependencies | MIT |
| [cffi](https://cffi.readthedocs.io/) | pythonnet dependency | MIT-0 |
| [typing_extensions](https://github.com/python/typing_extensions) | Dependency of the above | PSF-2.0 |
| [Python](https://www.python.org/) runtime | Bundled interpreter | PSF-2.0 |
| [PyInstaller](https://pyinstaller.org/) bootloader | Starts the bundled app | GPL-2.0-or-later with the bootloader exception, which allows distributing bundled apps under any license |
| Microsoft Edge WebView2 runtime | Renders the window (part of Windows, not bundled) | Microsoft software license |

## Bundled patterns and map shapes

The library starts with the stock patterns of [PXLBLZ-IDE](https://github.com/jon-whiteroomsoftware/PXLBLZ-IDE)
(the ones that run on a Pixelblaze itself; `web/src/app/stockPatterns.json`), and the Mapper's example picker offers
its surface, shell and volume map shapes (`web/src/app/stockMaps.json`). Both are unchanged, with their authors'
comments kept, and are used under PXLBLZ-IDE's license:

```
ISC License

Copyright (c) 2026 Jon Chester

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE, INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```

The three built-in *3D audio (Lawson)* patterns
([Spectrum](patterns/builtin/lawsonSpectrum.js), [Scroll](patterns/builtin/lawsonScroll.js),
[Energy](patterns/builtin/lawsonEnergy.js)) are ports of the visualizations in
[audio-reactive-led-strip](https://github.com/scottlawsonbc/audio-reactive-led-strip) by
[Scott Lawson](https://github.com/scottlawsonbc), used under its MIT license:

```
MIT License

Copyright (c) 2016 Scott Lawson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Patterns from the Pixelblaze pattern site (patterns.electromage.com) are not bundled: the desktop app downloads
the most popular ones into the user's own library when it first starts, and others on request.

## Acknowledgements

- The mapping method builds on [led-mapping](https://github.com/Dot-Fun/led-mapping) by
  [dotfun](https://www.dotfun.co), a 3D LED mapping studio for WLED (MIT): identifying every LED at once by blinking
  a red, green and blue code (a ternary error-correcting code) rather than lighting one LED at a time, decoding
  pixels against a color calibration before locating LEDs, using the string's neighbor spacing to reject
  reflections, and bundle adjustment. Pixelblaze Emulator Mapper's code, codebook, decoder and solver are written
  from scratch.
- How to talk to a Pixelblaze over the network (message types, framing, the save-and-run sequence, the map format,
  finding the compiler in the device's web page) was learned from
  [pixelblaze-client](https://github.com/zranger1/pixelblaze-client) by ZRanger1 (MIT) and
  [PXLBLZ-IDE](https://github.com/jon-whiteroomsoftware/PXLBLZ-IDE) by White Room Software (ISC). No program code from either
  is included (the stock patterns and map shapes above are content, not app code).
- When connected, the app runs the pattern compiler that ships inside your Pixelblaze's own web page (ElectroMage's
  code), downloaded from the device at that moment and run in a sandbox. It is not included in this project.
- The Edit and Mapper tabs' Reference panels show ElectroMage's documentation, read from electromage.com when the
  pane opens (as a browser would; a copy is kept in the user's data folder for offline use); none of it ships
  with the app. The Mapper offers its five example maps and
  its Layout example as a Pixelblaze running firmware 4.0 ships them in its web page (`mapperTab.ts`,
  `mapTables.ts`): ElectroMage's examples, kept as they are.
- Pixelblaze is a trademark of ElectroMage. This project is independent and not affiliated with or endorsed by
  ElectroMage. The emulator recreates the Pixelblaze language and web interface from public documentation and
  measurements of a real device, to help people preview patterns.
