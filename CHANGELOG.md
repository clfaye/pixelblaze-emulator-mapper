# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org/). Newest first; each version
lists what was **Added**, **Changed** and **Fixed**.

## 0.6.0 (2026-12-10)

Pixelblaze firmware 4: everything this app does with a Pixelblaze 3 now works with one on firmware 4, the emulator
speaks firmware 4's language too, and the whole app now looks and works like a firmware 4 Pixelblaze's own page. In
the upper left corner you pick which Pixelblaze you want to look at, and one of them is the emulator.

### Added

- **AI connector: `start_scan` and `stop_scan`:** start the Map from videos scan loop on the connected Pixelblaze
  (optionally with a pixel count) and go back to what played before, as the Start scan / Stop scan buttons do;
  no more pasting the scan pattern. Tried on the yard unit (firmware 4.0).
- **Open Stage Control session** (`examples/open-stage-control/`): four faders, two toggles and two triggers on
  firmware 4's OSC addresses, for a Pixelblaze or the emulator; tried with Open Stage Control 1.31.2.
- **Input emulator, round three:** the emulator's buttons, analog, touch and rotary inputs sit on pins with firmware
  4's fields and defaults (pin, pull-up / pull-down, invert, debounce; an analog input on a pin or a sensor-board
  channel; a rotary on two pins), and stay in step with them: pressing a button drives its pin. The Pins section
  says what the pattern does with each pin and shows only the control that fits. What the playing pattern doesn't
  read is dimmed (still usable). The mouse wheel works on the fader and the touch pad. The rotary test's dot turns
  clockwise from 12 o'clock with the knob. "Input test - Pins" only reads pins now; "Output test - Pin 25" blinks
  the output (unedited library copies of the older test patterns are updated).
- **Testing chip in the pattern lists:** a "Testing" chip after "Sound reactive", and a Testing badge on each test
  pattern: the Input and Sensor tests, the axis sweep, map coverage and alignment checks, the mapper's scan loop,
  test patterns, colour and white tests, the analog pin finder. A pattern joins by having "test" in its name.
- **Input emulator, round two:** eleven built-in test patterns ("Input test - Buttons / Analog / Touch / Rotary /
  All four / Pins / Controls", "Sensor test - Light / Bubble level / Analog inputs / Six-axis"), each drawing its
  inputs where they are on the map; drawn controls (a push-button, a fader, a touch pad, a knob with detents); a map
  panel where the placed inputs can be pressed, dragged and turned; a drawing of the WiZmote; an OSC virtual
  controller, "Test the listener" and an address card; DMX "Set all to 0".
- **Input emulator tab (the emulator; our addition; the last tab):** simulate everything a Pixelblaze can sense, so patterns and
  bindings can be tried without the hardware. The board (V3 Standard, Pico, Pico+); the sensor board connected while
  listening, always or never, with its light, accelerometer (in g) and analog inputs; a Pico+'s six-axis sensor
  (`sixAxis`: tilt in g, rotation in degrees per second, presets and Shake); the placed buttons, analog, touch and
  rotary inputs; the input pins (`digitalRead`, `analogRead`, `touchRead` read what's set; outputs show what the
  pattern writes); a WiZmote with firmware 4's default keys; OSC (send any address from the tab, or listen on a UDP
  port for a controller app); DMX (the 8- or 16-bit personality's channels as sliders, or listen for Art-Net or
  sACN). Remote keys, OSC, DMX and the placed inputs' bindings all run firmware 4's actions (power, brightness,
  speed, sequencer and playlist, palettes, the pattern's sliders, numbers, toggles, triggers and colours). The
  emulator gained power on/off, and `sequencerNext()` and the playlist functions now work the app's sequencer.
- **Palette preview on the Palettes tab** (our addition; firmware 4's page has none): the playing pattern on its
  map, recoloured with the palette under the mouse (click a built-in one to keep it shown). While a palette is
  edited the preview sits in the editor and follows its stops. Nothing changes until **Use it**, which sets the
  playing pattern's palette override on the emulator or the Pixelblaze (**Its own colours** turns it off). It says
  when a pattern doesn't colour through paint() or hsv(), or when firmware 4 is needed.
- **The green "what's playing" box on more tabs:** Playlist, Edit and Mapper now show the same statement as Patterns
  (what plays, where it came from, what the sequencer does next). It names the editor's pattern when the editor's
  code plays, on the emulator and on a Pixelblaze, and says "not saved" when it has unsaved changes; it is green
  whenever something plays.
- **Sound: firmware 4's beat functions follow the music, with Beat This! Live.** `tempo()`, `beatConfidence()`,
  `beat()` / `phasorBeat()` and `phasorBar()` come from [Beat This! Live](https://github.com/CPJKU/beat_this_live)
  (a neural beat and downbeat tracker from JKU Linz, MIT), run on the PC's sound: beats land on the music,
  including syncopated music, and `phasorBar()` finds 3- or 4-beat bars and starts on the downbeat. A simpler
  built-in tracker takes over if the model can't load. The beat follows the music, not Speed. Close to a real
  Pixelblaze, not the same (its own tracker is closed). It runs on ONNX Runtime (about 50 MB; an 8.9 MB model
  exported from the published weights, `tools/export_beat_onnx.py`), about a fifth of one CPU core. A test bench
  (`tools/sound_frames.py`, `tools/make_test_signals.py`, `web/scripts/soundBench.ts`) scores it; results in
  docs/AUDIO_TEST_PLAN.md.
- **Sound values:** under the emulator's sound bar, what a pattern on a Pixelblaze would read right now: tempo(),
  beatConfidence(), beat() and phasorBar() (with meters), agc(), energyAverage, maxFrequency,
  maxFrequencyMagnitude and spectralFlux.
- **Firmware 4 Pixelblazes:** connect, live preview, its patterns (play, edit and play as you type, save, copy,
  delete), playlist, controls, map, settings, backups and firmware checks. Patterns are compiled with the
  compiler in its own web page (native code) and saved in its own format; it was checked on a real 4.0 unit.
- **Power, speed and palette** for a Pixelblaze on firmware 4: a power button in the header (LEDs off without
  touching the brightness), and Speed (0.2x to 5x) and Palette (off, cycle, or one of its palettes) in the header's
  second row, kept per pattern as on its own page.
- **The emulator speaks firmware 4:** a *Firmware 3* / *Firmware 4* menu in the header. Firmware 4 mode uses 32-bit
  floats, with its maths checked against a real 4.0 unit, and has firmware 4's new functions (phasors, beat and
  tempo from the PC's sound, palettes, particles, placed inputs), Speed and the palette override. The menu follows a
  Pixelblaze when it connects; a mode you pick yourself stays.
- **Port to firmware 4…** (Patterns tab): for the patterns you tick, the lines likely to behave differently with
  floats, a run of each both ways on your map with how different it looks, and *Save as firmware 4 copy*, which can
  go straight to a firmware 4 Pixelblaze.
- **Restoring a firmware 3 backup onto firmware 4** (or the other way) compiles each pattern again with the
  connected Pixelblaze's own compiler, and lists any that don't compile and why.
- **Firmware 4 settings:** crash reports, palette cycle time and blend, the new LED types and the v4 Output
  Expander's faster speeds.
- **The upper-left menu** picks what every tab shows: the Emulator, or one of the Pixelblazes. It lists every
  Pixelblaze found on the network (and the one used last) with its firmware, what works with it and anything wrong,
  in plain words; one click switches the whole app to it, connecting first. *Find on this network* runs again when
  the menu opens (at most once a minute), and you can still type an address. Each tab says whose it shows, "on
  Emulator" or "on" the Pixelblaze's name.
- **New tabs, as on firmware 4's page:**
  - **Playlist:** the playlist as a timeline. Drag entries, drag an edge to change how long one plays, open an
    audio file to see its waveform, add markers and time changes to the music; import and export firmware 4's
    playlist file.
  - **Palettes:** the eleven built-in palettes (each can be switched off), your own with a gradient editor, SVG
    gradients imported from sites such as cpt-city, and the cycle and blend times.
  - **Controls:** a Pixelblaze's inputs, bindings, remotes, OSC and DMX, read from it. On the emulator, add buttons,
    analog inputs, touch pads and rotary encoders, place them on the map and press or turn them.
  - **WiFi:** a Pixelblaze's WiFi on its own tab, with a Mode menu, the networks in range and Show password.
- **Patterns tab:**
  - each pattern's preview runs on your own map, and the pictures are kept between sessions, so a long list shows
    them at once next time;
  - search by name or code;
  - send library patterns to the Pixelblaze: a send icon on each row, or *Select* several (or everything a search
    or filter shows) and *Send selected*, optionally adding them to its playlist, with a Stop button and a summary
    that names any pattern its firmware can't run, and why;
  - a library pattern already on the Pixelblaze is tagged "on Pixelblaze, same" or "different", with *Update it
    there*;
  - *Share* opens the online pattern library's share page with the pattern filled in; nothing is published until
    you press Share there.
- **Edit tab:** autosave history (what you type is kept as drafts, and an unsaved one is offered back: "Restore
  unsaved pattern … from 10 days ago?"), *Switch pattern* (Ctrl+K), the *Reference* panel (ElectroMage's Pixelblaze
  Language Reference, searchable), and *Preview settings* with firmware 4's *Unlit level* and the Spin X and Z
  periods. The same for a Pixelblaze's editor, with its drafts kept per Pixelblaze.
- **Mapper tab:** *Layout* (paste a grid of LED numbers) and *Coordinates* (paste rows of number, x, y and
  optionally z) next to *Default*, firmware 4's five example maps, a 3D preview with axes and the Pixel Mapper
  Reference.
- **A warning when the pixel count and the map differ** (on the Mapper and Edit tabs): "The map has 700 points but
  the emulator has 196 pixels: only the first 196 show", with a button to set the pixels to the map's.
- **AI connector:** `set_target` (work on the Emulator or a Pixelblaze, as the menu does), `set_emulator_firmware`,
  `set_speed_palette` and `list_palettes`; `show_tab` opens any of the new tabs, and the preview tools look at
  whatever is picked.

### Changed

- **Reference panel (Edit and Mapper tabs): read from electromage.com instead of copied into the app.** It shows
  ElectroMage's language reference (firmware 4 or firmware 3, the fitting one first) or intro to mapping, read
  when the pane opens and kept for a week for offline use, with the table-of-contents button and heading search;
  links open in the browser, as does the picked Pixelblaze's own page. ElectroMage's text is no longer bundled.
- **The layout is firmware 4's** (its header, tabs, sub-tabs and dark colours) instead of firmware 3's, and every
  tab shows the one picked in the upper-left menu instead of the emulator and the Pixelblaze side by side. *Send to
  Pixelblaze* and *Send to emulator* still move playlists, code and maps between them.
- **The Pixelblaze's live view runs only while it is picked.** With the emulator picked, the app only checks every
  15 seconds that it is there and what it plays, so it no longer warns about a slow WiFi you aren't looking at, and
  the device's own page connects more easily.
- **A firmware 2.29 Pixelblaze's playlist** works here (it has one; checked on a real unit).
- **Pause** holds the sequencer, as on firmware 4, and the pattern keeps running (on the Patterns and Playlist tabs
  alike).
- **Save and download** need a name, and *+ New Pattern* opens firmware 4's example and asks before throwing away
  unsaved changes, as firmware 4's editor does.
- **Saving a pattern's controls on firmware 4** sends all of them: firmware 4 replaces the stored set with what
  it's sent, so sending one would have dropped the rest.
- **A playlist on firmware 4** holds at most 64 entries, as on its own page.

### Fixed

- **Palettes preview:** stays square on a wide window (it stretched into a wide rectangle).
- **Sending a map:** the read-back check asks up to four times over 3 s before saying the Pixelblaze didn't keep the
  map, and when it never answers says the map couldn't be checked instead of calling it lost.
- **Reading a playlist on firmware 2.29:** a playlist that arrives late is no longer taken for "this firmware has no
  playlist" (only firmware before 2.29 has none); a timeout says it didn't come in time.
- **Input emulator, sensor board and six-axis:** light, the accelerometer, the analog inputs and the Pico+'s six-axis
  rows are shown like pins: a control only when the playing pattern reads them, otherwise "Not used by the playing
  pattern".
- **Input emulator, Playing now:** its heading follows a pattern change made while the tab is open.
- **Input emulator, touch pad:** a level set by dragging now stays when you let go, as it does with the mouse wheel,
  the fader and the map marker (it went back to 0).
- **Input emulator, OSC:** a trigger's 0 (a controller button's release) is ignored quietly, as firmware 4 does,
  instead of being logged as an unknown action.
- **AI connector:** check_pattern compiles in the emulator's firmware mode (or the Pixelblaze's), not always
  firmware 3, so firmware 4 code isn't refused before the Pixelblaze's own compiler sees it.
- **PC sound:** the automatic level no longer boosts sparse sounds (a click, a lone kick drum) until they clip,
  which made loud and soft hits look the same; `spectralFlux` reads alike for loud and quiet music.
- **Firmware 4 backup archives (.pbb):** download one and restore one as its own page does (restore replaces
  everything on the Pixelblaze), and drop one anywhere on the window to restore it. The app's own backup stays
  for moving patterns between firmware 3 and 4.
- **A Pixelblaze that follows a leader** shows as firmware 4 shows it: no Patterns, Playlist or Palettes, and
  Edit becomes View.
- **The emulator answers like a Pixelblaze:** firmware 4 mode refuses what firmware 4's compiler refuses (let,
  const, do-while, **, comma expressions, wrong argument counts) in its words; pins with a pull-up read high;
  sensor values at rest match the board's documentation; prngSeed, setPerlinWrap, transforms and particle
  proximity follow the language reference.
- **Smaller matches with firmware 4:** drop a pattern file anywhere to open it; the render mode in the header;
  click the Edit preview to take it again; Save Changes; 10 autosaves; Vars Watch; LED type names; playlist
  minimums; upgrade and restore notes; expander first pixel up to 65535 with a per-output warning.
- **The Controls tab edits a firmware 4 Pixelblaze, as its own page does:**
  - add, change and remove buttons, analog inputs, touch pads (with Calibrate) and rotary encoders, on any free
    pin;
  - give each input, remote key and OSC address bindings (power, brightness, speed, sequencer, palette, or the
    playing pattern's sliders, toggles, buttons and colours);
  - place inputs on the map by dragging pins;
  - add remotes heard nearby;
  - add custom OSC addresses.

  Every change saves half a second later, in exactly the bytes firmware 4's page writes (checked against it on a
  real unit), and live readings show as on its page.
- **One statement above Patterns Sequencer says what is going on** (playing or paused, which pattern, where it came
  from, what comes next and when), replacing three separate lines; the Patterns tab fills the window, with
  dividers to share it.
- **The Playlist tab** has no message line, as on firmware 4; results and errors show as a short note at the
  bottom right.
- **Settings > Pixels** keeps a typed count on an older Pixelblaze (it used to go back to the old number).
- **Picking and playing work as on firmware 4, for the emulator and every Pixelblaze** (checked button by button
  on a firmware 4.0 unit): clicking a saved pattern, or its Edit button, pauses a running playlist and leaves it on
  its entry; clicking a playlist entry plays it and keeps playing or paused as it was; Play goes back to the
  playlist's entry and gives it its full time again. The line under the buttons says why it's paused and what
  plays ("Paused: playing "…", picked from Saved Patterns. Play goes back to entry 5 of 16, "…"."). On the
  Playlist tab, clicking a clip plays that entry, and opening a song leaves the playhead where it was.
- **Firmware 4 look, last gaps:** the Patterns tab's three columns can be widened or narrowed by dragging their
  borders; the Playlist tab shows each pattern on the map (not as a strip); the Mapper's Current Pattern / Rainbow
  switch works for a Pixelblaze too; Settings' Time zone is a drop-down list; the header has firmware 4's
  brightness panel (click ☀: what decides the brightness, the limit and the output) and status menu (▾ at the
  right: firmware, memory, storage, expansion, group sync, other Pixelblazes, Support Pixelblaze).
- **WiFi on firmware 2.x:** the WiFi tab says how to change it (setup mode, from the unit's button), since the
  firmware has no WiFi page while it's on your network.
- **What a Pixelblaze plays shows at once:** the Patterns and Playlist tabs follow the pattern changes, pauses and
  playlist moves the Pixelblaze announces, instead of a check every 15 seconds. A "Playing" or "Paused" word sits
  next to the playback buttons, and the playing playlist entry has firmware 4's thin bar that runs down with its
  time. Pause and Play show as soon as they're clicked, and Play goes back to the playlist if a pattern outside it
  was picked meanwhile (on the emulator too). The emulator's Pause now holds the entry's time instead of starting
  it again.
- **Several quick playlist duration changes on a Pixelblaze** all stick (only the last one used to).
- **A firmware 2.29 Pixelblaze** is no longer said to have no playlist, and Map from videos asks for firmware 2.29
  or later, not 3.5.
- **A Pixelblaze that turns a connection away** (its few connections taken, for example by its own page in a
  browser) now says so in plain words.
- **A pattern that stops itself on older firmware** on purpose (such as "Music Sequencer - for V3 ONLY") is no
  longer said to use a function the firmware lacks.
- **The network search no longer lists this computer** as a Pixelblaze that "couldn't be reached" (with WiFi and
  Ethernet both connected), and a Pixelblaze that answers slowly once is asked again before it's called unreachable.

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
