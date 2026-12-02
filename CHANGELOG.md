# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org/).

## 0.2.0 (unreleased)

### Added

- **Mapping real night clips:** tested on a real 700-LED string outdoors from 20 hand-held iPhone clips: 682 of 700 LEDs
  measured (631 by two or more clips), fit error 2.8 px.
  - **Steadying:** hand-held clips are steadied (corner tracking, RANSAC similarity per frame); busy scenes fall back
    to a colour-only timing signal.
  - **Wire-aware solving:** positions are kept only if they make a possible string; LEDs one clip saw are placed on
    its sight line between placed neighbours; clips that couldn't be located get a second try.
  - **y-up maps** (x right, y up, z toward the front), like the Pixelblaze's own 3D preview; checked on the real
    LEDs with an axis sweep pattern (`patterns/axis-sweep-test.js`).
- **Weak spots:** after a build, one picture per place the map is least sure of (the clip that sees it best, the weak
  LEDs circled and numbered), with *Save pictures*.
- **Build progress:** a progress bar with each stage of the build, and a *Build map* prompt when the last clip is read.
- **Clearer clip errors:** a file that won't open, a format the app can't play (named), a clip that's too short, or a
  missing start marker with its likely causes.
- **Pixel count note** in Map from videos: where the scan's count comes from, and *Use N for both* when the app and
  the Pixelblaze disagree.
- **Mapper labels:** LED 0, the last LED and every 10% are numbered in the preview.
- **Draggable dividers** between the panes of the Patterns, Edit, Mapper and Settings tabs, remembered between runs
  (double-click one to put it back).
- **Hover tips** on every control (Settings > Display > Hover tips), and frozen headers on the Patterns and Settings
  tabs.
- **AI connector:** *Ask me before…* switch for its Allow prompts on Pixelblaze changes.

- **AI connector (MCP):** AI tools such as Claude Code, Cursor or VS Code can work the app directly: library,
  pattern checks (emulator and the Pixelblaze's compiler), trying patterns, preview pictures, the map, and playing or
  saving on the Pixelblaze. Off by default (*Settings > AI connector*); this computer only, with a token. Changes to
  the Pixelblaze ask the user in the window; its map changes can be undone; no
  access to WiFi or device settings.
- **Built-in patterns:** *Three-body noise plasma (fast)* (25 fps on 700 LEDs on a Pixelblaze 3), *Aurora bands*,
  *Deep sparkle* and three *3D audio (Lawson)* patterns (Spectrum, Scroll, Energy, each with a Strip pixels
  slider; ported from Scott Lawson's audio-reactive-led-strip) in `patterns/builtin/`. A test keeps the bundled
  copies identical to the source files.
- **Live view of the Pixelblaze:** an *Emulator | Pixelblaze* switch on the Patterns and Edit previews shows the
  device's LEDs live (its ~30 fps preview feed) on the device's own map and pixel count, or as a strip when it has
  no map; emulator mode keeps the app's map.
- **PC audio for sound-reactive patterns:** the emulator acts as if a sensor board were connected, hearing the PC's
  output (WASAPI loopback) analysed like the board's firmware; an audio bar under the Patterns and Edit previews.
  The whole board is simulated (patterns that check `light != -1` see it), the level adjusts itself to the PC's
  volume, and the online library's sound-reactive patterns are added once.
- **Pinned top bar:** the tabs and the emulator strip stay in view while a page scrolls.
- **Sample map shapes** in the Mapper: 13 PXLBLZ-IDE surfaces, shells and volumes (ISC), under their own headings in
  the example picker.
- **Library file:** the desktop app keeps the library in `library.json` in its data folder (no web-storage size
  limit), with a backup of the previous copy each run. The existing library moves over on first start.
- **Starter patterns:** 89 PXLBLZ-IDE stock patterns bundled (ISC; refreshed with
  `packaging/import_pxlblz_stock.py`), plus the online library's 30 most popular downloaded on first start.
- **Patterns tab preview** with *Play on Pixelblaze* and *Save to Pixelblaze* under it.
- **Library categories:** filter by 1D, 2D, 3D or sound reactive (detected from the code).
- **Get from online library…:** the most popular patterns from patterns.electromage.com, top 30 ticked, copied
  into the library on request (none are bundled with the app).
- **Emulator compatibility** with more published patterns, each checked against the device's own compiler: trailing
  commas in calls, `null`, `export` inside a top-level `{ }` block, assigning to a declared function, a bare `return` at the end of a line, and the GPIO
  and sequencer constants (`OUTPUT`, `INPUT_PULLUP`, `SEQ_PLAYLIST`, …). 99 of the 100 most popular patterns now run;
  the other is deliberately left uncompilable by its author.
- **Settings rows line up:** each app setting sits next to the matching Pixelblaze setting.
- **Pixelblaze settings, backups and WiFi** on the Settings tab, next to the app's own settings: change the device's
  settings (saved straight away, with restart notes); back up a whole device (settings, map, every pattern) to one
  file and restore any part of it onto this or another Pixelblaze; switch it to its own WiFi network for standalone
  use, join a network, or restart in setup mode, each behind a confirmation. The WiFi switch is not yet tried on
  hardware.
- **Library and Pixelblaze side by side:** a connection chip in the top bar (connect, find, disconnect, what the
  device is playing); the device's saved patterns next to the library, with copy to library (one or all), play and
  delete on the device; *Play there* and *Save it there* (updating in place) for library patterns; export as `.js` or
  `.epe`; map files in and out, and maps to and from the device (Fill / Contain kept in step). Exports use a Save
  dialog in the desktop app.
- **Connect to the Pixelblaze** (firmware 3.5+): find it on the network, match pixel counts, play the scan pattern
  with one click (compiled by the device's own compiler, in a sandbox) and switch back afterwards, and send the
  finished map. Copying by hand still works for older firmware.
- **Import Pixelblaze exports (.epe)** on the Patterns tab and with *Open file* in the editor, alongside `.js`. That
  includes patterns and Shows exported from other tools such as PXLBLZ-IDE.
- **Map from videos:** a scan pattern, clip decoding, and 3D or 2D map building in the Mapper tab, with coverage
  colors and *Copy map for Pixelblaze*.
- **Real LED count:** detects how many LEDs the strip really has when the pixel count is set higher, and offers to
  trim to it.
- **Edit tab preview:** uses the Mapper's device-style 3D renderer and camera, at a larger size. The Mapper tab fills
  the window width.
- **Support:** Settings > Support > *Copy diagnostics*, plus a rotating log file.
- **UI test:** `--ui-test` drives the real window end to end, and works on the packaged exe too.

### Changed

- **Mapper preview:** dragging orbits the map like a turntable (sideways turns it about its vertical axis, up and
  down tips it toward you) instead of the device's tumbling X/Z rotation.

- **Filming guidance:** spots about 45–60° apart rather than a quarter turn. Clips 90° apart can't all be located.
- **Decoding:** steps where a pixel is unsure no longer count as errors.
- **3D:** clip pairs filmed from nearly the same spot are recognized as having no depth (homography check).

## Roadmap

- **A real clip in the tests:** the night clips are too large to commit; a short trimmed one would do.
- **Chain clips with only two-view overlaps,** with scale from the LED spacing, to lift the 45–60° limit.
