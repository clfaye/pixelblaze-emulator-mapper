# Pixelblaze Emulator Mapper

A desktop app for your own computer that works alongside the [Pixelblaze](https://electromage.com/pixelblaze)'s web
page, for three things we always wanted from it:

- **An emulator.** Write and run patterns on your PC, with or without a Pixelblaze on the desk. Same language, same
  fixed-point math, same sliders, and your PC's sound standing in for a sensor board.
- **The emulator and your Pixelblaze side by side.** Every tab shows both: the emulator's sequencer, playlist,
  editor and map next to the Pixelblaze's, and on the right a live preview of each on your own map, in 3D. *Send to
  Pixelblaze* and *Send to emulator* move playlists, patterns and maps between them.
- **A 3D map from a few phone videos.** Play a scan pattern, walk around any jumble of LEDs (a tree, bushes, a
  sculpture) filming short clips, and get a 3D map you can send straight to the Pixelblaze. No measuring, no
  lighting one LED at a time.

Everything runs and stays on your machine: your library, maps and clips. It also lets an AI assistant work the app
for you (see *AI connector* below).

The mapping method builds on [led-mapping](https://github.com/Dot-Fun/led-mapping) by
[dotfun](https://www.dotfun.co) (MIT), a 3D mapping studio for WLED: blinking every LED's own red, green and blue
code at once, decoded with an error-correcting code, then solved in 3D from several views. This app brings that idea
to the Pixelblaze and to video clips from one phone; see *How it works*.

It's laid out like the Pixelblaze's firmware 3 web page (the same Patterns, Edit, Mapper and Settings tabs, plus
*Map from videos*), so it should feel familiar if you already use that; each tab has an emulator column and a
Pixelblaze column, labelled as such. Firmware 4's own page, redesigned, now has its own playlist timeline timed to
music and pattern previews on your map. If you want a more advanced IDE, with **shows** that combine and remix
patterns on a timeline, plus extras like brightness, knobs and power limits added to any pattern, have a look at
[PXLBLZ-IDE](https://pxlblz-ide.whiteroomsoftware.com/) by White Room Software. It does that beautifully, and we
didn't try to copy it; this app's library borrows some of its stock patterns and example shapes.

## Quick start

1. **Install:** download `PixelblazeEmulatorMapper-windows.zip` from [Releases](../../releases), unzip, run
   `PixelblazeEmulatorMapper.exe`.
2. **Connect:** click *No Pixelblaze* in the top bar and pick your Pixelblaze, or type its address. Firmware
   3.5 to 3.71 does everything; older 2.x Pixelblazes get the basics (see *Older Pixelblazes* below). Firmware 4 is
   too new for this version: the app leaves it alone until it's been tested.
3. **Scan:** in the *Map from videos* tab, set the pixel count and click *Play scan pattern on the
   Pixelblaze*.
4. **Film:** about 10 seconds from each of 5 to 10 spots around the lights, 45 to 60 degrees apart. Hand-held is fine.
5. **Build:** *Import videos…*, then *Build map*. Read the report and look the map over in the *Built map preview*
   (*Show coverage* colours it by how sure each LED is), check *Weak spots* for places to film again, then *Send map
   to the Pixelblaze* (and/or *to the emulator*).

**AI connector:** switch on *Settings > AI connector* and an AI assistant on your computer (Claude Code, Cursor,
VS Code…) can work the app for you over MCP: write and check patterns, try them in the emulator, look at the
preview, set the map, and play or save patterns on your Pixelblaze, asking you first if you want it to.
See [AI connector](#ai-connector-mcp) below.

> **Status: alpha.** Mapping is tested end to end on synthetic video (rendered with lens distortion, glow,
> reflections, rolling shutter, noise and compression) and on one real 700-LED string filmed at night with a
> hand-held iPhone (682 of 700 LEDs measured from 20 clips).
> **Which Pixelblazes:** firmware 3.5 to 3.71 does everything; firmware 2.x gets the basics (see *Older
> Pixelblazes*). [Firmware 4](https://electromage.com/docs/whats-new-v4), out December 2026, keeps patterns in a new
> form and adds new language features; until this app is tested with it, it leaves a Pixelblaze on firmware 4 alone,
> and the emulator speaks firmware 3's language. Support is on the [roadmap](CHANGELOG.md#roadmap).
> **Windows first:** the packaged app is built and tested on Windows 10/11. Running from source may work on macOS and
> Linux (pywebview supports them) but is untested.

## The emulator

The emulator runs Pixelblaze patterns on your PC the way a Pixelblaze does: the same pattern language, 16.16
fixed-point numbers (so overflow and rounding behave as on the device), the same `render`, `render2D` and `render3D`
functions, sliders, color pickers and other controls, and the same map. Use it to write and debug patterns without
hardware, to try a pattern on your map before it goes to the device, or to browse a big library quickly.

- **Where it shows:** two strips under the top bar, the Pixelblaze's above the emulator's, each with the pattern it
  plays, its 1D / 2D / 3D / Sound tags and its own brightness; and the previews on the Patterns, Edit and Mapper tabs
  (1D, 2D or 3D, following the map). Sound-reactive patterns hear what the PC is playing.
- **Emulator and Pixelblaze side by side.** Patterns, Edit and Mapper each have an emulator column and a
  Pixelblaze column (sequencer and playlist, editor, pixel mapper), labelled as such, and on the right a
  **Pixelblaze preview** (the connected device's own LEDs live, on its map and pixel count, with a line naming the
  pattern it plays) above an **Emulator preview** (the pattern running here, on this app's map). *Send to
  Pixelblaze* and *Send to emulator* move playlists, code and maps between the two. The top-bar chip always shows
  which Pixelblaze is connected and what it's playing.
- **Moving patterns back and forth:** the Patterns tab shows **Emulator patterns** (your library on this computer)
  next to **Pixelblaze patterns**. From the device: *Edit* (opens it in the Pixelblaze editor and plays it),
  *Copy to library* (or *Update library copy* when they differ).
  From the library: *Play on Pixelblaze* tries a pattern there without saving it, and *Save to Pixelblaze* adds it
  to the device's patterns (saving again updates that copy). Patterns also come in and go out as `.js` or `.epe`
  files, and from the [online pattern library](https://patterns.electromage.com/).
- **Playlists on both sides:** each column has its own sequencer (Off / Shuffle All / Playlist) and playlist, the
  emulator's on the left and the Pixelblaze's in the middle. *Send to Pixelblaze* makes the Pixelblaze's playlist
  the same as the emulator's (patterns, code, control settings and times), and *Send to emulator* does the
  reverse; both show what they will change and wait for OK.

![The Patterns tab: the emulator's sequencer and playlist next to the Pixelblaze's, and both previews](docs/images/patterns.jpg)

![The Edit tab: the Emulator editor next to the Pixelblaze editor, with the Pixelblaze's Vars Watch under its preview](docs/images/edit.jpg)

![The Mapper: the emulator's and the Pixelblaze's pixel maps side by side, each previewed in 3D](docs/images/mapper.jpg)

![The Settings tab: this app's settings next to the Pixelblaze's own, row by row](docs/images/settings.jpg)

## Mapping from videos

The Quick start covers the steps; the details:

- **Pixel count.** If you know exactly how many LEDs you have, use that number. If you don't, use a number you're
  sure is more than you have: the scan finds how many there really are. Don't go under; LEDs past the count aren't
  scanned. When the app and the Pixelblaze disagree, *Use N for both* makes them match.
- **The scan pattern** plays by itself, forever: dark, red, green, blue, then the color-code steps, 300 ms each.
  The number of code steps grows with the pixel count, using the fewest that still give every LED its own code
  with one misread step corrected: 6 steps for 9 to 26 pixels, 8 for 100 to 242, 9 for 243 to about 720, 10 up to
  a few thousand, 12 for 10,000. A 700-pixel loop takes about 4 s. Every LED blinks its own code, so one clip
  identifies every LED it sees. It isn't saved on the device; *Stop scan* switches back to what was playing. On
  firmware 2.x the scan needs 2.29 or later (2.23 can't read the list of codes in the scan pattern).
- **Filming.** About 10 seconds from each of 5 to 10 spots around the lights, about 45 to 60 degrees apart, so every
  LED is seen from at least three of them, with as many LEDs in frame as you can. Hand-held is fine: the app steadies
  the clips. One clip on its own gives a flat 2D map. On iPhone, *Most Compatible* (Settings > Camera > Formats)
  avoids HEVC clips.
- **After the build.** The report says how many LEDs were found and how sure each is, in four colours that the
  *Built map preview* (*Show coverage*) and the weak-spot pictures use too: **green** found by two or more clips
  (solid), **blue** found by one clip only (placed on its sight line using the wire), **yellow** filled in between
  found neighbours, **red** never seen (it says where: the start, the end or a long gap in the middle, and how it
  was placed). Blue, yellow and red are "weak". *Weak spots* shows a picture for each place weak LEDs cluster: the
  clip that sees them best, with them circled in their colour and numbered, so you know where to film again. Maps
  use the Pixelblaze's 3D axes: x right, y up, z toward the front.

![Map from videos: the steps, the report after building a map from 17 clips, and the Built map preview showing coverage](docs/images/map-from-videos.jpg)

*(The list of imported clips and the weak-spot pictures are left out of this picture: they show the yard they were
filmed in.)*

## Your Pixelblaze and your library

Connect from the Pixelblaze chip at the top right (*Find on this network*, or type its address); it shows which
device you're connected to and what it's playing, and *Disconnect* is one click. The app only talks to the device when
you ask (plus a quick check of what's playing every 15 seconds), and reconnects to it next time.

- **Library and device side by side** (see *The emulator* above for moving patterns between them). You can also
  copy all of the device's patterns into the library at once, or delete patterns from the device (it asks first).
- **Categories.** The library can be filtered to 1D, 2D, 3D or sound-reactive patterns, worked out from each
  pattern's code (which render functions it exports, and whether it reads the sound sensor).
- **Starter patterns.** The library comes with 89 stock patterns from
  [PXLBLZ-IDE](https://github.com/jon-whiteroomsoftware/PXLBLZ-IDE) (ISC license; the ones that compile on a real
  Pixelblaze), and on first start the desktop app adds the 30 most popular patterns from the [online library](https://patterns.electromage.com/). Each set
  is added once, so deleted patterns stay deleted.
- **Sound-reactive patterns hear the PC.** The desktop app listens to whatever the PC is playing (the default
  speaker) and gives patterns the same `frequencyData`, `energyAverage`, `maxFrequency` and `maxFrequencyMagnitude`
  a Pixelblaze sensor board would, worked out the way the board's firmware does. A bar under the Patterns and Edit
  previews shows the 32 bands it hears, with an on/off switch and a sensitivity slider; the level adjusts itself to
  how loud the PC plays. Nothing is recorded or sent anywhere.
- **Built-in patterns.** The app adds its own patterns to the library once: *Three-body noise plasma (fast)*,
  *Aurora bands* and *Deep sparkle* (3D), and three sound-reactive *3D audio (Lawson)* patterns (Spectrum, Scroll,
  Energy) ported from Scott Lawson's audio-reactive-led-strip. The sources are in `patterns/builtin/`;
  `packaging/bundle_builtin_patterns.py` bundles them into the app.
- **Sample shapes.** The Mapper's example picker has, besides the Pixelblaze's own five examples, PXLBLZ-IDE's
  surfaces (square, wide, panel winding, cylinder), shells (cube, sphere, star, tetra) and volumes (cube, sphere,
  star, tetra). Each is a mapper function, so it fits whatever pixel count is set.
- **Online library.** *Get from online library…* lists the most popular patterns from the Pixelblaze pattern site
  ([patterns.electromage.com](https://patterns.electromage.com/)), with the top 30 ticked, and copies the ones you pick into your library. The app ships
  none of them: their authors licensed them for use with Pixelblaze, so they are downloaded only when you ask.
- **Files.** Import `.js` or `.epe` (Pixelblaze exports, from its web page or other tools); export either.
- **Maps.** In the Mapper, the *Emulator pixel mapper* (open or save a map file, examples, *Send to Pixelblaze*, which
  also sets the device's Fill / Contain to match and offers to fix the pixel count if the two differ) sits next to the
  *Pixelblaze pixel mapper*: the device's own map in its own editor, *Save to Pixelblaze*, *Send to emulator*.
- **Editing on the Pixelblaze.** The Edit tab's *Pixelblaze editor* holds the pattern you load into it (*Edit* on a
  Pixelblaze pattern, which also plays it, or *Open what it plays*), plays your edits on it as you type, like its own
  web editor, and *Save* keeps them there.
- **What you're looking at.** The bar under the tabs is the emulator (labelled *Emulator*); the chip at the top right
  is the device. Settings > *Download backup* saves the whole library.
- **Device settings.** The Settings tab shows this app's settings next to the connected Pixelblaze's own, each on
  the same row as its counterpart: name, LED
  type and data speed, color order, brightness, sequencer and crossfade, auto-off timer, CPU speed, the web-page
  modes, the Output Expander's table, group sync (following a leader, followers, sensor board sources), the remote
  server and firmware updates: everything firmware 3's Settings page has. Changes save to the device straight away; the
  ones that need a restart say so, and the ones that take control away from this app ask first.
- **Device backup.** *Back up this Pixelblaze* saves one file with its settings, map and every saved pattern (never
  WiFi details). *Restore from a backup* shows what's in it and lets you pick settings, map and/or patterns; it adds
  or replaces patterns but never deletes any, and keeps the target's own name when restoring onto another controller.
- **WiFi and standalone use.** *Switch to its own network (access point)* makes the Pixelblaze run its own WiFi
  network, for using it away from home; *Join a network* (with a list of the networks it can see) and *Restart in
  setup mode* bring it back. Each asks you to confirm first, because the device leaves the network at once. The
  password goes to the device only, or, if you tick it, into Windows Credential Manager for next time.
- **Older Pixelblazes.** Firmware 2.x works too: preview, editing and saving its patterns (with its own compiler;
  a pattern using something newer says so), its map (its older format, always Fill), controls, settings, its
  shuffle sequencer and firmware updates. A playlist, changing its WiFi and whole-device backups need 3.5.

## AI connector (MCP)

AI tools that speak the Model Context Protocol (Claude Code, Cursor, VS Code, Claude Desktop…) can work the app
directly instead of through screenshots: read and change the pattern library, check code (in the emulator and with a
connected Pixelblaze's own compiler), try patterns, look at the preview, set the map, and play or save patterns on
the Pixelblaze.

- **Off until you switch it on:** *Settings > AI connector*. It listens on this computer only
  (`http://127.0.0.1:48651/mcp`) and needs the token shown there. *New token* locks out earlier setups.
- **You stay in charge of the Pixelblaze:** playing or saving a pattern on it, or replacing its map, asks you in the
  window first (*Allow* / *Don't allow*, optionally for the rest of the session; you can turn the question off in
  *Settings > AI connector*). Changing its settings, switching its WiFi or updating its firmware asks every time,
  and for WiFi you type the password in the window: the AI never sees it. Deleting a library pattern the AI didn't
  add asks too.
- **A map it sets can be undone** from the Mapper.
- **Setting up a tool:** *Copy Claude Code command* gives a `claude mcp add …` line to run once in a terminal.
  *Copy JSON settings* gives an `mcpServers` entry (URL plus `Authorization` header) for tools configured with JSON,
  such as Cursor. Claude Desktop reaches a local server through `mcp-remote`
  (`npx mcp-remote http://127.0.0.1:48651/mcp --header "Authorization: Bearer <token>"`). ChatGPT's connectors
  expect a server on the internet, so they can't reach this one.
- The app gives the AI a short guide to writing Pixelblaze code (fixed-point numbers, built-ins, speed on the
  device), so it avoids the usual JavaScript habits that break on a Pixelblaze.

## Install

Download `PixelblazeEmulatorMapper-windows.zip` from the [releases](../../releases), unzip it anywhere and run
`PixelblazeEmulatorMapper.exe`. Nothing else needs installing (Windows 10/11 include the WebView2 runtime the window uses).
Saved patterns, maps and logs live in `%LOCALAPPDATA%\PixelblazeEmulatorMapper`: the library is `library.json` there (with
`library.bak.json`, the copy from before the current run), so its size isn't limited by the window's web storage.

## How it works

Every LED blinks its own sequence of red, green and blue, so one short clip identifies every visible LED at once.
Each clip is decoded on its own (when the loop starts, which LED each lit pixel belongs to), then the clips are
combined by structure from motion, with the LEDs themselves as the matched features. The details, and the known
limits, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

The method follows dotfun's [led-mapping](https://github.com/Dot-Fun/led-mapping) (MIT) in its main ideas:

- **A ternary error-correcting code.** Each LED shows pure red, green or blue in every step, forming a code over three
  colors with distance 3, so one misread step is corrected; codes that barely change color are left out.
- **Decode first, locate second.** Each pixel is decoded against a 3×3 color calibration (what it sees when all LEDs
  show red, green, blue) before LED positions are worked out, which separates LEDs whose glows overlap.
- **The string as a constraint.** Neighboring LEDs can only be so far apart, which rejects reflections and misreads
  (dotfun uses a Viterbi pass along the strip; this app a longest-path search).
- **Bundle adjustment** refines every view and every LED together.

What's different here: video clips from one phone instead of several live cameras, a scan pattern that loops on the
Pixelblaze, and maps sent to the Pixelblaze rather than WLED. The code is written from scratch.

## Develop

Requires Python 3.11+ with [uv](https://docs.astral.sh/uv/), and Node 24+ for the UI.

```powershell
uv sync --extra dev                 # Python environment from uv.lock
uv run pixelblaze-emulator-mapper   # run the app (add --debug for dev tools and verbose logs)
uv run pytest -m "not slow"         # unit and property tests (~15 s)
uv run pytest -m slow               # end-to-end on rendered video (~1 min)
uv run ruff check; uv run mypy      # lint and strict types
```

```powershell
cd web; npm ci
npm run check                       # typecheck, ESLint, Prettier, emulator tests
npm run build                       # writes src/pbmapper/ui/index.html (committed, so Python-only checkouts run)
```

Build the Windows app with `uv run python packaging/build_exe.py` (writes `dist/PixelblazeEmulatorMapper-windows.zip`).
Pushing a `v*` tag builds and publishes it from CI. See [CONTRIBUTING.md](CONTRIBUTING.md).
Working with an AI coding assistant? [AGENTS.md](AGENTS.md) has the layout, commands and traps for it.

## License

MIT, see [LICENSE](LICENSE). Bundled third-party components and acknowledgements are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Pixelblaze is a trademark of ElectroMage; this project is independent
and not affiliated with or endorsed by ElectroMage.
