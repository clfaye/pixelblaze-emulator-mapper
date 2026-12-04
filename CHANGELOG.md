# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org/). Newest first; each version
lists what was **Added**, **Changed** and **Fixed**.

## Unreleased

### Added

- **The Pixelblaze's playlist** on the Patterns tab: add its patterns (*+ Playlist*), set how long each plays,
  reorder, remove, clear, jump to an entry, and *Play it* to switch its sequencer to the playlist. Library patterns
  can be saved there and added in one step. Changes are saved on the device, so the list survives a power cycle.
  Editing the list doesn't change what the LEDs show unless the playlist
  is playing. The AI connector gets `get_device_playlist` and `set_device_playlist` (asks first).
- **A warning on a slow WiFi link.** The line above the preview shows how many frames a second the live view shows
  and how many the Pixelblaze plays, and turns yellow ("Your WiFi connection is slow: showing 4 fps here, the
  Pixelblaze is playing at 47 fps") once the WiFi is known to be slow: the live view had to slow down (it stays
  yellow until the live view shows every frame again) or pattern previews download unexpectedly slowly.
  The Pixelblaze's pattern list says so too when it loads pattern previews slowly for the same reason.
- **A log line for every connection to a Pixelblaze** (in the app's log file): what it was for, how long it took,
  how it ended and how many others were open, plus a live-view summary every 30 seconds.

### Changed

- **One conversation with the Pixelblaze at a time.** Every request waits its turn and the live view pauses its
  frames while one runs; several at once (start-up read patterns, previews, map and live view together) could knock
  a Pixelblaze on a weak WiFi link off the network for 10-18 seconds. Downloads time out after 6 seconds and are
  retried later, and the 15-second status check skips its turn while another request shows the device is there.
- **After connecting, the app loads in order:** the pattern previews (kept on disk from earlier runs, so only new or
  renamed ones download; *Refresh* downloads them all again), then the device's map (tried again until it loads), then the live
  view. A status line under the top bar says what is loading on every tab, and turns yellow on a slow link.
- **The live view adapts to the connection.** It starts at 1 frame a second and climbs while the link keeps up
  (doubling every second or two up to every frame the Pixelblaze plays, about 9 seconds on a good link; after a
  rate has failed, 1.5 times every few seconds). It measures every frame,
  a websocket ping each second and the app's other requests: when frames stop or fall behind, pings take several
  times longer than usual, or other requests get slow, it cuts at once to what gets through. Every rate that
  failed is remembered: it stays under the lowest one for a minute, then tries it once (waiting twice as long after
  each failed try), so it doesn't keep climbing back into rates the link can't carry. If even 1 a
  second is too much, or the connection keeps dropping, it pauses with a *Resume* button. Reconnects wait longer
  each time.
- Reconnecting to the last Pixelblaze when the app starts keeps trying (5, 10, 20, then every 30 seconds) instead of
  giving up after one missed try.
- Pattern previews from the Pixelblaze load one at a time, with pauses between them that grow when downloads (or
  the live view) look slow. Previews that fail to load are tried again after 10, 30 and 60 seconds.

### Fixed

- The app talks to a Pixelblaze one request at a time and closes its live view properly on exit: bursts of
  connections could use up the device's few websocket slots until it was restarted.

## 0.2.0: first public release (2026-12-02)

A Windows desktop app that works alongside the Pixelblaze's own web page.

### Emulator

- Runs Pixelblaze patterns on your PC the way the device does: the same language, 16.16 fixed-point math,
  `render` / `render2D` / `render3D`, sliders, pickers and other controls. 99 of the 100 most popular patterns
  from the online library run (the other is left uncompilable by its author on purpose).
- Sound-reactive patterns hear what the PC is playing, analysed the way a Pixelblaze sensor board does it, with a
  32-band audio bar and a sensitivity slider.
- Patterns, Edit, Mapper and Settings tabs laid out like the Pixelblaze's web page; a sequencer with shuffle and
  playlist; a code editor with live errors; import and export of `.js` and `.epe` files.

### Previews

- Patterns shown on your own map in 1D, 2D or 3D, with an orbit drag, axis views, and LED numbers every 10%.
- An *Emulator | Pixelblaze* switch on the previews shows either the emulator or the connected Pixelblaze's LEDs
  live, on the device's own map.

### Map from videos

- Play a scan pattern on the Pixelblaze, film 5 to 10 short clips from around the lights, and get a 3D map (or a
  2D map from one clip), with the real LED count detected when the pixel count is set higher.
- Hand-held clips are steadied; reflections and misreads are sorted out by checking that the LED positions make a
  possible string.
- A progress bar during the build, coverage colors, and *Weak spots*: a picture for each place the map is least
  sure of, with those LEDs circled and numbered, to show where to film again.
- Clip errors say what went wrong and what to do.
- Maps use the Pixelblaze's own 3D axes (x right, y up, z toward the front) and go to the device with one click.
- Tested on synthetic video and on a real 700-LED string from 20 hand-held iPhone clips (682 LEDs measured).

### Your Pixelblaze and your library

- Find and connect to a Pixelblaze (firmware 3.5 or later); a top-bar chip shows what it's playing.
- The library on your PC next to the patterns on the device: copy them either way, play, save, update, delete.
- Device settings, whole-device backups and restore, and switching it to its own WiFi network, each behind a
  confirmation.
- Starter patterns: stock patterns from PXLBLZ-IDE, the 30 most popular from the online pattern library, and six
  built-in ones (*Three-body noise plasma (fast)*, *Aurora bands*, *Deep sparkle*, and three *3D audio (Lawson)*
  patterns ported from Scott Lawson's audio-reactive-led-strip). Example map shapes from PXLBLZ-IDE.
- Draggable dividers between panes, hover tips on every control, and *Copy diagnostics* for bug reports.

### AI connector

- AI tools on your computer (Claude Code, Cursor, VS Code…) can work the app over MCP: the library, checking and
  trying patterns, preview pictures, the map, and playing or saving on the Pixelblaze. Off until you switch it on;
  this computer only, with a token; asks you before changing the Pixelblaze unless you turn that off; no access to
  WiFi or device settings.

## Roadmap

- **LEDs with a dead color:** decode LEDs whose red, green or blue no longer lights, and list the suspects.
- **Faster map builds:** 20 clips take about 2 minutes today.
- **Start the scan from the AI connector** with one tool call.
- **Clips with only two-way overlaps:** chain them, with scale from the LED spacing, to relax the 45–60° spacing.
- **A real clip in the tests.**
