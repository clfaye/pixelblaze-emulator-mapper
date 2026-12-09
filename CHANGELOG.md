# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org/). Newest first; each version
lists what was **Added**, **Changed** and **Fixed**.

## Unreleased

Pixelblaze firmware 4: everything this app does with a Pixelblaze 3 now works with one on firmware 4, and the
emulator speaks firmware 4's language too.

### Added

- **Firmware 4 Pixelblazes:** connect, live preview, its patterns (play, edit and play as you type, save, copy,
  delete), playlist, controls, map, settings, backups and firmware checks. Patterns are compiled with the
  compiler in its own web page (native code) and saved in its own format; it was checked on a real 4.0 unit.
- **Power, speed and palette** for a Pixelblaze on firmware 4: a power button in its strip (LEDs off without
  touching the brightness), and Speed (0.2x to 5x) and Palette (off, cycle, or one of its 11 built-in palettes)
  at the top of its controls, kept per pattern as on its own page.
- **Restoring a firmware 3 backup onto firmware 4** (or the other way) compiles each pattern again with the
  connected Pixelblaze's own compiler, and lists any that don't compile and why.
- **Firmware 4 settings:** crash reports, palette cycle time and blend, the new LED types and the v4 Output
  Expander's faster speeds.

### Changed

- **Saving a pattern's controls on firmware 4** sends all of them: firmware 4 replaces the stored set with what
  it's sent, so sending one would have dropped the rest.
- **A playlist on firmware 4** holds at most 64 entries, as on its own page.

## 0.5.1 (2026-12-08)

Pixelblaze firmware 4 came out today. It compiles patterns to native code and keeps them in a new form, and this app
hasn't been tested with it yet, so it now leaves a Pixelblaze on firmware 4 alone instead of treating it as a
firmware 3.

### Changed

- **A Pixelblaze on firmware 4** is listed and can be picked, but says it's newer than this app knows and points to
  its own page: no preview, patterns, map, settings or backups here, and the AI connector's Pixelblaze tools refuse
  it. Firmware 3.5 to 3.71 and 2.x work as before.

## 0.5.0 (2026-12-08)

Everything a Pixelblaze's own page can set can now be set here, older Pixelblazes (firmware 2.x) work too, and the
Pixelblaze's own updater can be run from the app.

### Added

- **The rest of the Pixelblaze's settings:** the Output Expander's board and output table, two-output pixel counts,
  crossfade between patterns, group sync (node ID, following a leader, adding and removing followers, whose sensor
  board readings to use), the remote server, and on an XL the file system image backup. Following a leader and a
  remote server ask first, since they take control away from this app.
- **Firmware updates** with the Pixelblaze's own updater: *Check for an update*, then *Update now*; the app waits
  for it to restart and reconnects.
- **WiFi network list:** *Look for networks* shows what the Pixelblaze can see (2.4 GHz), strongest first.
- **Remembered WiFi passwords**, optional, in Windows Credential Manager (never in the app's files, logs or backups;
  the page never sees a saved one).
- **Pixelblaze controls:** trigger buttons, number inputs, and live number and gauge readouts, as on its own page.
- **Status:** the Pixelblaze's frames a second, pattern memory and plugged-in expansion boards at the right of its
  row (the emulator's frames a second on its own), its free storage under its patterns, and the library's size
  under the emulator's.
- **Emulator crossfade** between patterns, next to the shuffle time, like the Pixelblaze's.
- **AI connector:** read and change the Pixelblaze's settings, switch its WiFi, and check or install firmware. Each
  change asks in the window every time (even with the questions turned off for other tools); for WiFi you type the
  password there, and the AI never sees it.
- **Older Pixelblazes (firmware 2.x):** connect, live preview, its patterns (play, edit and play as you type, save
  from the library or the editor, copy, delete), its map (in its older format: 0-255 per axis, always Fill),
  controls, variables, settings, its shuffle sequencer and firmware updates, using its own compiler from its own
  page. A pattern using something 2.x doesn't have says so in plain words ("uses perlin, which firmware 2.23
  doesn't have"). A playlist (2.x has none), changing its WiFi and whole-device backups say they need firmware 3.5.

### Changed

- **The sequencer line reads the same for both:** "Playing its playlist: entry 3 of 11, "Aurora bands"." (the
  emulator's said only how many patterns its playlist has).
- **Jumping to a Pixelblaze playlist entry** no longer leaves a green "Playing entry 2." behind: the line above
  says what plays.
- **The emulator editor works like the Pixelblaze editor:** a yellow notice above it says when the preview isn't
  playing the editor's code (the sequencer moved on after a save, another pattern was picked, or the code has an
  error and the last version that compiled plays), with a button to play the editor's code.
- **WiFi changes** ask once, in plain words, instead of a tick box and a red button.
- **Shuffle time and crossfade** sit on their own line under each sequencer's buttons.
- **Messages to a Pixelblaze go in pieces of 1024 bytes** (were 1280), the size the older ones' own pages use.
- **Find** says what works with each Pixelblaze it lists: everything, the basics (firmware 2.x, and what that
  leaves out), or nothing; one that got no address from its router (169.254.x.x) says to restart it, and one that
  can't be reached is listed with why.

### Fixed

- **Previews stay square** when the window is resized (since 0.4.0 they could stretch into a tall oblong).
- **The emulator's playlist** highlights the entry its sequencer line names after a restart.

## 0.4.0 (2026-12-07)

The emulator and your Pixelblaze side by side on every tab: each has its own sequencer and playlist, editor, pixel
mapper and live preview, and *Send to Pixelblaze* / *Send to emulator* move playlists, code and maps between them.
Map from videos gets its own tab, with a preview and a clearer, colour-coded report. The live view is steadier on weak
WiFi and recovers from drop-outs by itself.

### Added

- **The Pixelblaze editor** (Edit tab) holds what you load into it: *Edit* on a Pixelblaze pattern (Patterns tab,
  which also plays it there) or *Open what it plays*. It plays your edits on the Pixelblaze as you type (compiled
  with its own compiler, not saved), and *Save* keeps them there.
- **Pixelblaze controls and Vars Watch:** under the Pixelblaze preview, the sliders, colour pickers and toggles of the
  pattern it plays; moving one changes it live on the Pixelblaze and letting go saves it there. On the Edit tab, its
  exported variables update live (*Pixelblaze Vars Watch*). Both go over the live view's own connection, so the
  preview keeps streaming.
- **A yellow notice on the Edit tab's Pixelblaze preview** when it plays something other than what you have open in
  the Pixelblaze editor (say, its sequencer moved on), with *Play* and *Pause sequencer*.
- **The Pixelblaze pixel mapper** (Mapper tab): the Pixelblaze's map in its own editor, checked as you type, with
  Fill / Contain and *Save to Pixelblaze*.
- **Send to Pixelblaze** on the emulator's playlist makes the Pixelblaze's playlist the same: the same patterns in
  the same order with the same times, each with the same code and control settings. It sends patterns that are
  missing or whose code differs, sets controls that differ, then the list, and reads it back to check. It shows
  what it will do first and changes nothing until you click Send. Code is compared with the copy of each
  Pixelblaze pattern kept on this computer (quick; click Refresh first if a pattern was edited on the
  Pixelblaze's own page).
- **Send to emulator** on the Pixelblaze's playlist does the reverse: it brings its patterns, code and controls into
  your library and makes the emulator's playlist the same, also after showing what it will change.
- **The Pixelblaze's sequencer next to its playlist,** the same as the emulator's: Off / Shuffle All / Playlist,
  Restart / Previous / Pause / Next, and the shuffle time. It replaces the *Play it* tick box.

### Changed

- **The emulator and the Pixelblaze side by side on every tab, with clear labels.** Patterns: *Emulator sequencer* /
  *Pixelblaze sequencer*, their playlists and patterns. Edit: an *Emulator editor* next to a new *Pixelblaze
  editor*. Mapper: an *Emulator pixel mapper* next to a new *Pixelblaze pixel mapper*. Settings: *Emulator settings* /
  *Pixelblaze settings*. *Send to Pixelblaze* and *Send to emulator* move playlists, code and maps either way.
- **Two previews instead of a switch.** Patterns, Edit and Mapper show a *Pixelblaze preview* (its live LEDs) above
  an *Emulator preview*; the *Emulator | Pixelblaze* switch is gone (and with it the case where switching quickly
  could leave the live view stopped).
- **Edit on a Pixelblaze pattern also plays it there,** as Edit on a library pattern plays it in the emulator, so
  the Pixelblaze preview shows what you are editing. (Like *Play*, this stops its sequencer on the pattern.)
- **The Emulator preview lost its Edit / Play on Pixelblaze / Update on Pixelblaze buttons:** each library pattern
  has *Edit* and the same Pixelblaze actions.
- **The top bar shows the Pixelblaze too:** its LEDs as a 1D strip and the pattern it plays (with the same 1D / 2D /
  3D / Sound tags as the library, worked out from its code), above the emulator's,
  with its own brightness slider. That slider changes the Pixelblaze live and doesn't save (no flash write while
  the live view streams), so after a power cut it comes back at its saved brightness. The live view now runs on
  every tab while a Pixelblaze is connected. The emulator's row shows its pattern's tags in the same place, and the
  *1D* button that hid the strip is gone (the strips always show, as on the Pixelblaze's own page).
- **Fill / Contain sits under each pixel mapper's editor,** next to its Save button, for the emulator and the
  Pixelblaze alike.
- **The sound line under the previews** puts the changing peak reading on a line of its own, so the line above it
  no longer jumps around.
- **A clearer report after building a map,** in four colours used everywhere (the report, the Coverage view and
  the weak-spot pictures): found by two or more clips (green), found by one clip only (blue, was a shade of green
  hard to tell apart), filled in (yellow, with which LEDs) and never seen (red, with where: the start, the end or a
  long gap, and how each was placed). The weak-spot cards and pictures use the same words: "Between LEDs 120 and
  180: 14 weak (9 found by one clip only (blue), 5 filled in (yellow))", with the circles in those colours.
- **Map from videos has its own tab** (after Settings), with its own *Built map preview*: the map you build shows
  there on its own (Rainbow for the wiring order, or Coverage), so you can look it over before sending it.
  *Show coverage* colours that preview instead of playing a pattern in the emulator, and a built map is no longer
  put into the emulator by itself: *Send map to the emulator* and *Send map to the Pixelblaze* are separate choices.
- **Each column of the Patterns tab has its own sequencer.** The emulator's sequencer used to run across the top of
  both columns though it only drives the emulator; it now sits above the emulator's playlist.
- **The emulator's playlist looks and works like the Pixelblaze's:** a moving preview and "1. name" on each entry
  (click either to play it), its seconds, ↑ ↓ ✕, *Clear*, and the total time. Library patterns have a *+ Playlist*
  button, as the Pixelblaze's patterns do, and a new entry plays for 60 seconds on both.

- **The live view streams like the Pixelblaze's own page once the link is healthy.** It still starts gently (1, 2, 4,
  then 8 frames a second, one at a time) and then leaves the Pixelblaze's updates on instead of asking for frames
  one by one. A Pixelblaze sends a frame for every other one it draws (about 23 a second while drawing 47), so the
  live view now judges the link against what it actually sends: it often shows twice as many frames as before on
  the same WiFi. When the link struggles it steps down to long bursts (a second on, one or three off), then one
  frame at a time. It only steps down when pings or other requests show the WiFi struggling (or frames stop for
  6 seconds): a dip in frames on a healthy link, like the second or two a pattern switch takes, is the Pixelblaze,
  and the live view stays put. A level that fails twice in a minute is held off for a minute. The "WiFi is slow" warning appears only after
  stepping down for a while; otherwise the line says "Healthy WiFi: showing 23 fps here (full-speed preview), the
  Pixelblaze is playing at 47 fps".
- **A paused live view tries again on its own every 3 minutes.** Before, it stayed paused until someone clicked
  Resume, so a drop-out at night left the preview dark all day. The message now says why it paused, when it will
  try next, and that Resume tries now.

### Fixed

- In *Pixelblaze* mode, the Patterns tab's preview heading named the library pattern instead of what the
  Pixelblaze plays. It now names both: the Pixelblaze's pattern, and the library pattern the buttons below act on.

## 0.3.0 (2026-12-04)

### Added

- **The Pixelblaze's playlist on the Patterns tab:** add patterns, set how long each plays, reorder, jump to an
  entry, and *Play it*. Changes are saved on the device, so they survive a power cycle. The AI connector can read
  and change it (it asks first).
- **A status line under the top bar, on every tab.** It says what the app is loading from the Pixelblaze, and turns
  yellow when the WiFi is slow, with how many frames a second the preview shows and how many the Pixelblaze plays.
- **A log line for every connection to a Pixelblaze** in the app's log file, for tracking down connection trouble.

### Changed

- **Much gentler on a weak WiFi link.** The app talks to the Pixelblaze one request at a time, and after connecting
  loads in order: the pattern previews (kept on disk, so only new ones download), then the map, then the live
  view. Several requests at once could knock a Pixelblaze on a weak link off the network for 10 to 18 seconds.
- **The live view finds the best rate the link can carry.** It starts slow and climbs to every frame the Pixelblaze
  plays (about 9 seconds on a good link). If the link struggles, it drops to what gets through and stays under the
  rates that failed instead of climbing back into them. If even 1 frame a second is too much, it pauses with a
  *Resume* button.
- **Reconnecting when the app starts keeps trying** instead of giving up after one missed attempt.

### Fixed

- Bursts of connections could use up the Pixelblaze's few connection slots until it was restarted.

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

- **Pixelblaze firmware 4:** its new pattern form, playlist timeline, speed and palette overrides, and the new
  `phasor…()` and particle functions, in the emulator too.
- **LEDs with a dead color:** decode LEDs whose red, green or blue no longer lights, and list the suspects.
- **Faster map builds:** 20 clips take about 2 minutes today.
- **Start the scan from the AI connector** with one tool call.
- **Clips with only two-way overlaps:** chain them, with scale from the LED spacing, to relax the 45–60° spacing.
- **A real clip in the tests.**
