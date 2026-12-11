# Notes for AI coding agents

This file is for AI assistants working on this repository (Claude Code, Codex, Cursor, Copilot and others). People
should start with [README.md](README.md); the design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the rules
for changes in [CONTRIBUTING.md](CONTRIBUTING.md). Read those too before larger changes; this file is the short
version plus the traps.

## What this is

A Windows desktop app (Python 3.11+ with pywebview; TypeScript UI) that:

- maps the LEDs of a [Pixelblaze](https://electromage.com/pixelblaze) LED controller in 3D from a few phone videos
  of a scan pattern (decode each clip, then structure from motion with the LEDs as features);
- emulates the Pixelblaze's pattern language (firmware 2.x/3.x fixed point and firmware 4 floats) and its firmware 4
  web page (Patterns, Playlist, Palettes, Edit, Mapper, Controls, Settings and WiFi tabs);
- talks to real Pixelblazes on the network (firmware 2.x, 3.5+ and 4.0: play and save patterns, playlists, palettes,
  send maps, live view, settings, backups). The header's upper-left menu picks what every tab shows: the emulator or
  one Pixelblaze (the "target", `web/src/app/target.ts`);
- offers an MCP server (the "AI connector") so AI tools can drive the running app.

## Where things are

| Path | What |
|---|---|
| `src/pbmapper/app.py` | Entry point (`pixelblaze-emulator-mapper`), window, command-line flags (`--debug`, `--data-dir`, `--ui-test…`) |
| `src/pbmapper/bridge.py` | `Api`: every method the page calls as `window.pywebview.api.<name>()`; also pushes progress to the page |
| `src/pbmapper/codebook.py`, `loop.py` | The scan's per-LED colour codes and the scan pattern's source |
| `src/pbmapper/decode/` | One clip → LED pixel candidates: `stabilize.py`, `timing.py`, `video.py`, `pixels.py`; tuning in `settings.py` |
| `src/pbmapper/solver/` | Clips → map: `reconstruct.py`, `bundle.py`, `wire.py`, `strip.py`, `camera.py`; tuning in `settings.py` |
| `src/pbmapper/weakspots.py` | Pictures of the least certain parts of a map |
| `src/pbmapper/device/` | Pixelblaze network protocol, live view, settings, backups, firmware 4 palettes (`palettes.py`) and Controls (`inputs.py`) |
| `src/pbmapper/audio.py`, `src/pbmapper/beats/` | The PC's sound as a sensor board; Beat This! Live on ONNX Runtime for firmware 4's beat functions (`beat_this_live.onnx`, made by `tools/make_beat_model.py` then `tools/export_beat_onnx.py`, which need PyTorch; the app doesn't). Scored with `tools/sound_frames.py` and `web/scripts/soundBench.ts` (docs/AUDIO_TEST_PLAN.md) |
| `src/pbmapper/docs.py` | ElectroMage's documentation for the Reference pane, read from electromage.com and cleaned (nothing of it ships) |
| `src/pbmapper/mcp.py`, `mcp_tools.py` | The AI connector's server and its tool list (the tools run in the page: `web/src/app/mcpTools.ts`) |
| `web/src/engine/` | The Pixelblaze language: lexer, parser, code generator, 16.16 fixed-point and firmware 4 float runtimes |
| `web/src/app/` | The UI, laid out like firmware 4's page, one module per area (the list below; the full map is in docs/ARCHITECTURE.md, *The UI*) |
| `web/src/app/target.ts` | The target: `'emulator'` or `'pixelblaze'`; every tab follows it (`onTargetChange`) |
| `web/src/app/header.ts`, `deviceBar.ts`, `deviceList.ts` | The header and its upper-left menu: Emulator plus each Pixelblaze found, search, connect by address |
| `web/src/app/tabs.ts` | Tab switching |
| `web/src/app/patternsTab.ts`, `devicePatterns.ts`, `devicePlaylist.ts`, `librarySend.ts` | Patterns tab: emulator side, Pixelblaze side, sending library patterns |
| `web/src/app/patternPreviews.ts`, `previewStore.ts`, `patternShare.ts` | Pattern previews on the map (kept in IndexedDB), Share to the online library |
| `web/src/app/playlistTab.ts`, `playlistModel.ts` | Playlist tab: the timeline, song and markers |
| `web/src/app/palettesTab.ts`, `paletteList.ts` | Palettes tab |
| `web/src/app/editTab.ts`, `pbEditor.ts`, `editV4.ts`, `editHistory.ts`, `reference.ts`, `previewSettings.ts` | Edit tab: the emulator's and the Pixelblaze's editors, layout, autosave drafts, Reference panel, preview settings |
| `web/src/app/mapperTab.ts`, `mapperViews.ts`, `mapTables.ts`, `deviceMaps.ts`, `pixelWarning.ts` | Mapper tab: Default / Layout / Coordinates, the Pixelblaze's map, pixels-versus-map warning |
| `web/src/app/inputsTab.ts`, `emuHardware.ts`, `emuActions.ts`, `src/pbmapper/inputs.py` | Input emulator tab (the emulator only, the last tab; the running pattern beside the inputs): simulated sensor board, six-axis, pins, remote, OSC and DMX (network listeners in `inputs.py`); `emuActions.ts` runs firmware 4's actions for bindings, remote, OSC and DMX |
| `web/src/app/controlsTab.ts`, `settingsTab.ts`, `deviceSettings.ts`, `wifiTab.ts`, `v4sections.ts` | Controls, Settings and WiFi tabs; `v4sections.ts` is firmware 4's sub-tab bar and field layout |
| `web/src/app/emuFirmware.ts`, `firmwareFollow.ts`, `fw4Controls.ts`, `portPanel.ts`, `portCheck.ts` | Firmware 4: the emulator's mode, Speed and palette override, Port to firmware 4 |
| `web/src/app/desktop.ts` | Map from videos |
| `patterns/builtin/` | The app's built-in patterns (bundled into `web/src/app/builtinPatterns.json`) |
| `packaging/` | Bundling scripts and the Windows build (`build_exe.py`) |
| `tests/`, `web/tests/` | Python (pytest, hypothesis) and UI/emulator (node:test) tests |

## Commands

Python with [uv](https://docs.astral.sh/uv/), Node 24+ for the UI. On Windows, `uv` and `node` may not be on the PATH
of a fresh shell: refresh it from the machine and user PATH first.

```powershell
uv sync --extra dev
uv run pixelblaze-emulator-mapper --debug         # run the app from source
uv run ruff format src tests packaging; uv run ruff check src tests packaging; uv run mypy
uv run pytest -m "not slow"                  # quick; `uv run pytest` runs everything (~75 s)
cd web; npm ci; npm run check                # tsc, ESLint, Prettier, tests
npm run build                                # writes src/pbmapper/ui/index.html
```

All of these must pass before a change is done.

## Traps

- **The built UI is committed.** After any change under `web/src`, run `npm run build` and commit
  `src/pbmapper/ui/index.html` with it; CI fails if it doesn't match the source. Never edit that file by hand.
- **Built-in patterns are bundled.** After editing `patterns/builtin/*.js`, run
  `uv run python packaging/bundle_builtin_patterns.py`; a test fails if the bundle and the files differ.
- **Firmware 4 is different on the wire in a few places** (see `device/client.py`): patterns live under `/x/` as
  native code (same file layout as 3.x, version 3), go in 6144-byte acknowledged pieces, and saving controls
  replaces the pattern's whole stored set (send them all). Its compiler is `<script id="compiler">` in its page.
- **Pixelblaze code is 16.16 fixed point on firmware 2.x/3.x** (32-bit floats on firmware 4), not JavaScript numbers: values wrap above 32767, small fractions round
  to 1/65536, and per-pixel loops over arrays are slow on the device (unroll into plain variables). The emulator
  reproduces the device's arithmetic; keep it that way and back changes with measurements from a real device.
- **Map axes** are the Pixelblaze's own: x right, y up, z toward the front (toward the cameras) in the 3D views. (2D map
  previews draw y growing downward, as ElectroMage's mapping guide does.) Checked on real LEDs
  with `patterns/axis-sweep-test.js`; don't flip axes in the solver or previews.
- **The codebook and scan pattern are a contract.** Changing them makes clips filmed with the old scan undecodable;
  note it in CHANGELOG.md.
- **Text files are UTF-8 with LF line endings.** Windows PowerShell 5.1 `Get-Content`/`Set-Content` round trips
  garble non-ASCII characters; edit files with an editor or Python, not those cmdlets.
- **`library.json`** (in `%LOCALAPPDATA%\PixelblazeEmulatorMapper`) is the library's source of truth when the app starts;
  edit it only while the app is closed.
- **The scan, decoding and solving are slow on real footage:** decoding a 10 s clip takes a while and solving
  20 clips about 2 minutes; run such jobs in the background.

## Conventions

- **Messages people see** (clip errors, solver rejections, UI text) say what went wrong and what to do next, in plain
  words.
- **Tuning numbers** go in `DecodeSettings` or `SolverSettings`, with a sentence on the trade-off.
- **New behaviour gets a test.** Mapping changes are checked on the synthetic end-to-end clips in the tests; real
  footage is welcome but too large to commit.
- **The UI looks and works like a Pixelblaze firmware 4 page.** A new part of a tab follows the target
  (`target.ts`): it shows the emulator's version or the picked Pixelblaze's, never both side by side.
- **Device safety:** code that changes a Pixelblaze over the network must not touch its WiFi settings unless the user
  asked for that exact change. The AI connector's settings, WiFi and firmware tools ask in the window every time
  (`askUser(..., { always: true })` in `mcpTools.ts`), and no tool takes a WiFi password: the user types it there.

## Driving the running app (MCP)

If the app is running with *Settings > App > AI connector* switched on, an MCP client can connect to
`http://127.0.0.1:48651/mcp` with the token shown there. Start with `get_status`, and read `pixelblaze_guide` once
before writing pattern code. A good loop for a pattern: `check_pattern` → `try_pattern` → `capture_preview` →
`save_pattern`. The tools follow the app's target (the upper-left menu's pick); `set_target` switches it. Tools that
change the Pixelblaze may ask the user in the window first; if they decline, don't retry unasked.
