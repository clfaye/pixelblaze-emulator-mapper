# Notes for AI coding agents

This file is for AI assistants working on this repository (Claude Code, Codex, Cursor, Copilot and others). People
should start with [README.md](README.md); the design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the rules
for changes in [CONTRIBUTING.md](CONTRIBUTING.md). Read those too before larger changes; this file is the short
version plus the traps.

## What this is

A Windows desktop app (Python 3.11+ with pywebview; TypeScript UI) that:

- maps the LEDs of a [Pixelblaze](https://electromage.com/pixelblaze) LED controller in 3D from a few phone videos
  of a scan pattern (decode each clip, then structure from motion with the LEDs as features);
- emulates the Pixelblaze's pattern language and web UI (Patterns, Edit, Mapper, Settings tabs);
- talks to a real Pixelblaze on the network (play and save patterns, send maps, live view, settings, backups);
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
| `src/pbmapper/device/` | Pixelblaze network protocol, live view, settings, backups |
| `src/pbmapper/mcp.py`, `mcp_tools.py` | The AI connector's server and its tool list (the tools run in the page: `web/src/app/mcpTools.ts`) |
| `web/src/engine/` | The Pixelblaze language: lexer, parser, code generator, 16.16 fixed-point runtime |
| `web/src/app/` | The UI, one module per area (`patternsTab.ts`, `editTab.ts`, `mapperTab.ts`, `desktop.ts` for Map from videos, …) |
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
- **Map axes** are the Pixelblaze's own: x right, y up, z toward the front (toward the cameras). Checked on real LEDs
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
- **Device safety:** code that changes a Pixelblaze over the network must not touch its WiFi settings unless the user
  asked for that exact change. The AI connector's settings, WiFi and firmware tools ask in the window every time
  (`askUser(..., { always: true })` in `mcpTools.ts`), and no tool takes a WiFi password: the user types it there.

## Driving the running app (MCP)

If the app is running with *Settings > AI connector* switched on, an MCP client can connect to
`http://127.0.0.1:48651/mcp` with the token shown there. Start with `get_status`, and read `pixelblaze_guide` once
before writing pattern code. A good loop for a pattern: `check_pattern` → `try_pattern` → `capture_preview` →
`save_pattern`. Tools that change the Pixelblaze may ask the user in the window first; if they decline, don't retry
unasked.
