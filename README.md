# Pixelblaze Emulator Mapper

A desktop app for your own computer that works alongside the [Pixelblaze](https://electromage.com/pixelblaze) LED
controller. It does three things:

- **Emulates a Pixelblaze.** Write and run patterns on your PC, with or without a Pixelblaze on the desk: the same
  language, the same maths (firmware 2.x/3.x fixed point or firmware 4 floats), the same controls. Your PC's sound
  stands in for a sensor board, beat tracking included, and the *Input emulator* tab stands in for buttons, knobs,
  sensors, pins, a remote, OSC and DMX.
- **Puts the emulator and your Pixelblazes in one window.** In the upper left corner you pick which Pixelblaze you
  want to look at, and one of them is the emulator. Every tab then shows that one, with a live preview on your own
  map, in 3D. *Send to Pixelblaze* and *Send to emulator* move playlists, patterns and maps between them.
- **Maps your LEDs in 3D from a few phone videos.** Play a scan pattern, walk around any jumble of LEDs (a tree,
  bushes, a sculpture) filming short clips, and get a 3D map you can send straight to the Pixelblaze. No measuring,
  no lighting one LED at a time.

It's laid out like a firmware 4 Pixelblaze's own web page: the same header and the same Patterns, Playlist,
Palettes, Edit, Mapper, Controls, Settings and WiFi tabs, plus *Map from videos* and *Input emulator*. If you use
that page, you'll know your way around.

Everything runs and stays on your machine: your library, maps and clips. An AI assistant can also work the app for
you (see *AI connector* below).

![The Patterns tab on the emulator: the green "Playing" box, the Patterns Sequencer, your library with previews on your map, the playlist, and the playing pattern on the right with the sound bar and its sound values](docs/images/patterns.jpg)

> **Status: alpha (0.6).** Works with Pixelblazes on [firmware 4.0](https://electromage.com/docs/whats-new-v4),
> 3.5 and later, and the basics on 2.x (see *Older Pixelblazes*). Mapping is tested end to end on synthetic video
> and on a real 700-LED string filmed hand-held at night (682 of 700 LEDs measured from 20 clips).
> **Windows first:** the packaged app is built and tested on Windows 10/11. Running from source may work on macOS and
> Linux (pywebview supports them) but is untested.

## Quick start

1. **Install:** download `PixelblazeEmulatorMapper-windows.zip` from [Releases](../../releases), unzip, run
   `PixelblazeEmulatorMapper.exe`. Nothing else needs installing.
2. **Try the emulator:** it's picked when the app starts. Click a pattern under *Saved Patterns* and it plays on the
   right; *Edit* opens it in the editor.
3. **Pick your Pixelblaze:** click *Emulator* at the upper left and pick your Pixelblaze from the list (the app
   searches the network), or type its address. Pick *Emulator* in the same menu to go back.
4. **Map your LEDs:** in *Map from videos*, set the pixel count and press *Play scan pattern on the Pixelblaze*. Film
   about 10 seconds from each of 5 to 10 spots around the lights, then *Import videos…*, *Build map* and *Send map to
   the Pixelblaze*.

## Finding your way around

**The upper-left menu picks what you're looking at.** Click the name next to *Pixelblaze* in the header: the menu
lists **Emulator** first, then every Pixelblaze the app knows (the one connected now, the ones a network search
found, the one used last), each with its firmware and, in plain words, anything wrong ("couldn't reach it: timed
out"). One click switches the whole app to it. *Find on this network* searches again, and the address box is for a
Pixelblaze the search doesn't find. The app works on one Pixelblaze at a time.

![The upper-left menu: the Emulator, then each Pixelblaze found on the network with its firmware](docs/images/menu.jpg)

Every tab follows that pick, the way a Pixelblaze's own page shows its own device:

- **The header**, as on firmware 4's page: the playing pattern's name over its LEDs as a strip, the frame rate and
  brightness, and a second row with *Speed* and *Palette*. On a firmware 4 Pixelblaze there's a power button too;
  on the emulator, the *Firmware 3* / *Firmware 4* menu.
- **Patterns:** a green box at the top says what's playing and what the sequencer does next ("Playlist entry 7 of
  11 · next "Christmas RG Fade" in 1:27"), amber when paused. Below it, the Patterns Sequencer (Off / Shuffle All /
  Playlist), *Saved Patterns* with search, the 1D / 2D / 3D / Sound reactive / Testing filters and each pattern's
  preview animated on your map, and the playlist beside them. On the right, the playing pattern on your map, with
  its controls.
- **Playlist:** the playlist as a timeline, as on firmware 4's page. Drag entries to move them or an edge to change
  how long one plays, open an audio file to see its waveform, add markers and time changes to the music. Imports and
  exports firmware 4's playlist file.
- **Palettes:** firmware 4's eleven built-in palettes, your own palettes with a gradient editor, SVG gradients from
  sites such as cpt-city, and the cycle and blend times. A preview (this app's addition) shows the playing pattern
  recoloured with the palette you point at, without changing anything until you press *Use it*.
- **Edit:** the editor, compiled as you type and playing at once, with drafts kept so unsaved work can be restored.
  Beside it, *Preview* (the map preview, controls and *Vars Watch*) and *Reference* (ElectroMage's language reference,
  read from electromage.com when you open it).
- **Mapper:** *Default* (a map as JSON or a mapper function, with examples), *Layout* (a grid of LED numbers) and
  *Coordinates* (rows of LED number, x, y and optionally z), with a 3D preview and *Fill* or *Contain*.
- **Controls:** firmware 4's Hardware, Placement, Remotes, OSC and DMX. On a Pixelblaze it's that unit's own setup,
  read from it and editable. On the emulator, the inputs the *Input emulator* drives.
- **Settings:** firmware 4's sub-tabs (Controller, LEDs, Group sync, Backup and so on), plus *App* for this app's own
  settings and the AI connector.
- **WiFi:** a Pixelblaze's WiFi (see *WiFi and standalone use*). The emulator has none.
- **Map from videos** and **Input emulator:** this app's own tabs, below.

![The Patterns tab with a firmware 4 Pixelblaze picked: its own patterns with previews on its map, its playlist playing, and its live LEDs on the right](docs/images/pixelblaze-patterns.jpg)

![The Playlist tab: the playlist as a timeline, the patterns to add below and the preview on the right](docs/images/playlist.jpg)

![The Palettes tab: the built-in palettes, each with a switch, and the preview showing "Rainbow sweep" recoloured with Galaxy](docs/images/palettes.jpg)

![The Edit tab: the editor with its toolbar, and the preview on the map](docs/images/edit.jpg)

![The Mapper: Default, Layout and Coordinates, a 700-point 3D map, and its preview with axes](docs/images/mapper.jpg)

![The Settings tab with a Pixelblaze picked: its own settings in firmware 4's sub-tabs](docs/images/settings.jpg)

## The emulator

The emulator runs Pixelblaze patterns on your PC the way a Pixelblaze does: the same pattern language, the same
`render`, `render2D` and `render3D` functions, sliders, colour pickers and other controls, and the same map. Use it to
write and debug patterns without hardware, to try a pattern on your map before it goes to the device, or to browse a
big library quickly. Its library is your pattern library on this computer.

- **Firmware 3 or 4.** The menu in the header sets how it does maths. *Firmware 3* uses 16.16 fixed-point numbers, so
  overflow and rounding behave as on a Pixelblaze 2.x or 3.x. *Firmware 4* uses 32-bit floats, matching a real 4.0
  unit, and adds firmware 4's new functions (phasors, beat and tempo, palettes, particles, placed inputs) plus Speed
  and the palette override. When a Pixelblaze connects, the emulator switches to match its firmware.
- **Port to firmware 4.** In the Patterns tab's *…* menu: for the patterns you tick, the lines likely to behave
  differently with floats, a run of each both ways on your map, and *Save as firmware 4 copy*.
- **Pattern previews** run each pattern on your own map, as firmware 4's page does, and are kept between sessions.
- **Moving patterns to and from a Pixelblaze.** With a Pixelblaze connected, each library row has a send icon, and
  *Select* sends several at once. A pattern already there is tagged "on Pixelblaze, same" or "different". With the
  Pixelblaze picked, its patterns can be copied into the library. Patterns also come in and go out as `.js` or `.epe`
  files and from the [online pattern library](https://patterns.electromage.com/) (*More Patterns*).
- **Playlists, code and maps:** *Send to Pixelblaze* and *Send to emulator* (on the playlist, in the Edit tab and in
  the Mapper) copy the playlist, editor code or map across. For a playlist they first show what will change.

### Sound

Sound-reactive patterns hear whatever the PC is playing. The app gives patterns the same `frequencyData`,
`energyAverage`, `maxFrequency` and `maxFrequencyMagnitude` a sensor board would, worked out the way the board's
firmware does, and in firmware 4 mode `tempo()`, `beatConfidence()`, `beat()`, `phasorBar()` and `agc()` follow the
music. The beat comes from [Beat This! Live](https://github.com/CPJKU/beat_this_live), a neural beat and downbeat
tracker from JKU Linz (MIT licence), run on ONNX Runtime; a simpler built-in tracker takes over if it can't load.

Under the preview, a bar shows the 32 bands the app hears, with an on/off switch and a sensitivity slider, and
**Sound values** lists every sound value a pattern can read, live. Nothing is recorded or sent anywhere.

![The preview with a sound-reactive pattern: the 32-band sound bar, and Sound values listing tempo, beatConfidence, beat, phasorBar, agc, energyAverage, maxFrequency, maxFrequencyMagnitude and spectralFlux, live](docs/images/sound.jpg)

This is close to a real Pixelblaze, not the same: a real one hears a microphone or line-in through its sensor
board, and its own beat tracker is part of its closed firmware. Results on test music are in
[docs/AUDIO_TEST_PLAN.md](docs/AUDIO_TEST_PLAN.md).

### Input emulator

The last tab (the emulator only) stands in for the hardware a pattern can read, with the playing pattern beside it
so you see each change at once. A line at the top says what the pattern reads; everything it doesn't read says
"Not used by the playing pattern".

- **Board:** Pixelblaze V3 Standard, Pico or Pico+, which sets the pins there are and whether a six-axis sensor is
  built in.
- **Buttons, analog, touch and rotary:** the inputs set up on the Controls tab, drawn as a button, a fader, a touch
  pad and a knob (drag them, or use the mouse wheel), and placed on a picture of your LEDs. Each is wired to a pin,
  as on firmware 4, with pull-up, invert and debounce for buttons.
- **Sensor board:** light, the accelerometer and analog inputs A0–A4.
- **Six-axis (Pico+):** acceleration and rotation, with *Flat*, *On its side*, *Upside down* and *Shake*.
- **Pins:** each pin the pattern uses, with what it does with it and the one control that fits (hold a pin to
  ground, set an analog level, watch an output).
- **Remote (WiZmote):** its nine keys with firmware 4's default bindings, each changeable.
- **OSC:** a virtual controller (sliders, toggles, triggers, colours, next/previous), any address, and a listener so
  a controller app on your phone or PC can drive the emulator over the network. A ready-made
  [Open Stage Control](https://openstagecontrol.ammd.net/) session is in
  [examples/open-stage-control](examples/open-stage-control/), and works with a real Pixelblaze too.
- **DMX:** firmware 4's 8- and 16-bit personalities as faders, or a listener for Art-Net or sACN from a lighting
  console.

![The Input emulator: the board, the drawn button, fader, touch pad and knob with the pins they're wired to, and the placed inputs on a picture of the LEDs, beside the playing "Input test - All four"](docs/images/inputs.jpg)

![The Input emulator's WiZmote remote with its key bindings, and the OSC virtual controller and network listener, beside "Input test - Controls"](docs/images/inputs-remote.jpg)

The library's *Testing* filter has a test pattern for each: *Input test - Buttons*, *Analog*, *Touch*, *Rotary*,
*All four*, *Pins* and *Controls (OSC, DMX, remote)*, *Output test - Pin 25*, and *Sensor test - Light*, *Bubble
level*, *Analog inputs* and *Six-axis*. Each also compiles with a firmware 4 Pixelblaze's own compiler.

## Mapping from videos

- **Pixel count.** Use the exact number if you know it, otherwise a number you're sure is more than you have: the
  scan finds how many there really are. When the app and the Pixelblaze disagree, *Use N for both* makes them match.
- **The scan pattern** plays by itself, forever: dark, red, green, blue, then the colour-code steps, 300 ms each (a
  700-pixel loop takes about 4 s). Every LED blinks its own code, so one clip identifies every LED it sees. It isn't
  saved on the device; *Stop scan* goes back to what was playing. On firmware 2.x it needs 2.29 or later.
- **Filming.** About 10 seconds from each of 5 to 10 spots around the lights, 45 to 60 degrees apart, so every LED
  is seen from at least three, with as many LEDs in frame as you can. Hand-held is fine: the app steadies the clips.
  On iPhone, *Most Compatible* (Settings > Camera > Formats) avoids HEVC clips.
- **After the build.** The report says how many LEDs were found and how sure each is, in four colours that the
  *Built map preview* (*Show coverage*) and the weak-spot pictures use too: **green** found by two or more clips,
  **blue** by one clip only, **yellow** filled in between found neighbours, **red** never seen. *Weak spots* shows the
  clip that sees each weak place best, with the LEDs circled and numbered, so you know where to film again. Maps use
  the Pixelblaze's 3D axes: x right, y up, z toward the front.

![Map from videos: the steps, the report after building a map from 17 clips, and the Built map preview showing coverage](docs/images/map-from-videos.jpg)

*(From version 0.5, before the firmware 4 look; the tab's steps and report are the same. The clips and weak-spot
pictures are left out: they show the yard they were filmed in.)*

## Your Pixelblaze

Pick a Pixelblaze in the upper-left menu; *Disconnect* is next to the connected one. The app only talks to the
device when you ask, and while it's picked shows its LEDs live. While the emulator is picked, it only checks every 15
seconds that the Pixelblaze is there and what it plays, which leaves the device and its WiFi alone.

- **Its patterns, playlist, palettes, map, controls and settings** are on the same tabs as the emulator's. Edits in
  the Edit tab play on it as you type, like its own editor, and *Save* keeps them there.
- **Device settings:** name, LED type and data speed, colour order, brightness, auto-off timer, the Output Expander,
  group sync, the remote server and firmware updates, in firmware 4's sub-tabs. Changes save straight away; the ones
  that need a restart say so, and the ones that take control away from this app ask first.
- **Backup and restore.** *Back up this Pixelblaze* saves one file with its settings, map and every saved pattern
  (never WiFi details). *Restore from a backup* lets you pick settings, map and/or patterns; it adds or replaces
  patterns but never deletes any. Dropping a backup or pattern file on the window opens it.
- **WiFi and standalone use.** The WiFi tab joins a network, makes the Pixelblaze run its own (for use away from
  home) or restarts it in setup mode. Nothing is sent until you press *Save* and confirm.
- **Firmware 4** works fully, with its own compiler (native code), its own pattern format, palettes, Controls and new
  settings. Restoring a firmware 3 backup onto firmware 4 compiles each pattern again and lists any that don't.
- **Older Pixelblazes.** Firmware 2.x gets the basics: preview, editing and saving its patterns, its map, controls,
  settings, sequencer and firmware updates, and its playlist on 2.29. Changing its WiFi and whole-device backups need
  3.5.

**Your library.** It starts with 89 stock patterns from
[PXLBLZ-IDE](https://github.com/jon-whiteroomsoftware/PXLBLZ-IDE) (ISC licence), the app's own patterns (in
`patterns/builtin/`) and, on first start, the 30 most popular patterns from the
[online library](https://patterns.electromage.com/), downloaded then (the app ships none of them). Each set is added
once, so deleted patterns stay deleted. The Mapper's examples include PXLBLZ-IDE's surfaces, shells and volumes.
If you want shows that combine and remix patterns on a timeline, have a look at
[PXLBLZ-IDE](https://pxlblz-ide.whiteroomsoftware.com/) by White Room Software.

## AI connector (MCP)

AI tools that speak the Model Context Protocol (Claude Code, Cursor, VS Code, Claude Desktop…) can work the app
directly: read and change the pattern library, check code (in the emulator and with a connected Pixelblaze's own
compiler), try patterns, look at the preview, set the map, start and stop the mapping scan, and play or save patterns
on the Pixelblaze.

- **Off until you switch it on:** *Settings > App > AI connector*. It listens on this computer only
  (`http://127.0.0.1:48651/mcp`) and needs the token shown there.
- **You stay in charge of the Pixelblaze:** playing or saving a pattern on it, starting a scan or replacing its map
  asks you in the window first (*Allow* / *Don't allow*; you can turn the question off). Changing its settings,
  switching its WiFi or updating its firmware asks every time, and for WiFi you type the password in the window: the
  AI never sees it.
- **It works on what you're looking at:** its tools follow the upper-left menu's pick, and `set_target` switches it.
- **Setting up a tool:** *Copy Claude Code command* gives a `claude mcp add …` line to run once. *Copy JSON settings*
  gives an `mcpServers` entry for tools configured with JSON, such as Cursor. Claude Desktop reaches it through
  `mcp-remote` (`npx mcp-remote http://127.0.0.1:48651/mcp --header "Authorization: Bearer <token>"`).
- The app gives the AI a short guide to writing Pixelblaze code, so it avoids JavaScript habits that break on a
  Pixelblaze.

## Install

Download `PixelblazeEmulatorMapper-windows.zip` from the [releases](../../releases), unzip it anywhere and run
`PixelblazeEmulatorMapper.exe` (Windows 10/11 include the WebView2 runtime the window uses). Saved patterns, maps and
logs live in `%LOCALAPPDATA%\PixelblazeEmulatorMapper`; the library is `library.json` there, with `library.bak.json`
as the copy from before the current run.

## How it works

Every LED blinks its own sequence of red, green and blue, so one short clip identifies every visible LED at once.
Each clip is decoded on its own, then the clips are combined by structure from motion, with the LEDs themselves as
the matched features. The details and known limits are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

The method follows [led-mapping](https://github.com/Dot-Fun/led-mapping) by [dotfun](https://www.dotfun.co) (MIT), a
3D mapping studio for WLED, in its main ideas:

- **A ternary error-correcting code.** Each LED shows pure red, green or blue in every step, forming a code with
  distance 3, so one misread step is corrected.
- **Decode first, locate second.** Each pixel is decoded against a colour calibration before LED positions are worked
  out, which separates LEDs whose glows overlap.
- **The string as a constraint.** Neighbouring LEDs can only be so far apart, which rejects reflections and misreads.
- **Bundle adjustment** refines every view and every LED together.

What's different here: video clips from one phone instead of several live cameras, a scan pattern that loops on the
Pixelblaze, and maps sent to the Pixelblaze rather than WLED. The code is written from scratch.

## Develop

Requires Python 3.11+ with [uv](https://docs.astral.sh/uv/), and Node 24+ for the UI.

```powershell
uv sync --extra dev                 # Python environment from uv.lock
uv run pixelblaze-emulator-mapper   # run the app (add --debug for dev tools and verbose logs)
uv run pytest -m "not slow"         # unit and property tests
uv run pytest -m slow               # end-to-end on rendered video (~1 min)
uv run ruff check; uv run mypy      # lint and strict types
```

```powershell
cd web; npm ci
npm run check                       # typecheck, ESLint, Prettier, emulator tests
npm run build                       # writes src/pbmapper/ui/index.html (committed, so Python-only checkouts run)
```

Build the Windows app with `uv run python packaging/build_exe.py` (writes `dist/PixelblazeEmulatorMapper-windows.zip`).
Pushing a `v*` tag builds and publishes it from CI. See [CONTRIBUTING.md](CONTRIBUTING.md), and
[AGENTS.md](AGENTS.md) if you work with an AI coding assistant.

## License

MIT, see [LICENSE](LICENSE). Bundled third-party components and acknowledgements are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Pixelblaze is a trademark of ElectroMage; this project is independent
and not affiliated with or endorsed by ElectroMage.
