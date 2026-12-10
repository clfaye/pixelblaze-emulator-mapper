# Pixelblaze firmware 4: what changed, and the plan to support it

Written 2026-12-09, from a real Pixelblaze 3 upgraded to firmware 4.0 ("v4.0c"), its new web page (each tab, and the
page's own code for what it sends), a read-only probe of its websocket, and ElectroMage's docs. Not committed yet.

## The short version

- **Patterns compile to native code**, in the browser, with a compiler that the device serves inline in its page
  (`<script id="compiler">`, about 575 KB, `window.compile(source)` returns the bytes). That's the same "borrow the
  device's compiler from its page" approach this app already uses for firmware 3, so it carries over.
- **Numbers are 32-bit floating point**, not 16.16 fixed point. The emulator needs a second number mode.
- **Patterns are stored differently**: `/x/<id>` files (a new "program file", version 3: name, preview JPEG, native
  binary, compressed sources) instead of `/p/<id>` + `/p/<id>.c`. They are saved with a new binary frame.
- **Almost everything else on the wire is the same as firmware 3**: the websocket on port 81, `getConfig` (a
  superset of 3.x's keys), playlists, the program list, previews, controls, vars, peers, firmware updates, the
  expander table, maps (`pixelmap.dat` is still format 2, uint16) and the HTTP file calls.
- **New device features** we can drive: power on/off, global speed (0.2x to 5x), palette override, and OSC over
  the websocket (binary frame `0x0F`), which is the documented way to reach speed, palettes and the sequencer.

## What each tab of the new page does (differences and improvements)

The header, on every tab: the pattern name and its live strip, a **power button** (separate from brightness), the
brightness slider, the frame rate, and a new second row with a **Speed** slider and a **Palette** override menu.
Tabs: Patterns, Playlist, **Palettes** (new), Edit, Mapper, **Controls** (new), Settings, WiFi.

| Tab | Firmware 3 | Firmware 4 |
|---|---|---|
| Patterns | List with static thumbnails; sequencer; playlist beside it | **Animated previews on your own map**; **search by name or code**; per-pattern add/edit/clone/download/share/delete icons; playlist up to **64** entries; a "Convert your patterns" step after upgrading |
| Playlist | (part of Patterns) | **Own tab: a timeline.** Drag clips, set durations, **open an audio file, add markers, time changes to the music**; import/export a playlist file (the song stays in the browser) |
| Palettes | none | **Gradient editor**, built-in themes (Fire, Ocean, Forest, Sunset, ...), import SVG gradients (cpt-city), enable/disable each, **cycle interval** (0.5 to 600 s) and **blend time** (0 to 5000 ms). The header's Palette menu overrides the colours of any pattern using `paint()` or `hsv()` |
| Edit | Editor, preview, vars watch | New layout; **searchable language Reference in a sidebar**; **autosave history** ("Restore unsaved pattern ... from 10 days ago?"); preview settings; vars watch |
| Mapper | One editor (JSON or JS function) | Three ways in: **Default** (as before, with examples: Ring, Matrix, Multiple Panel Matrix, Volumetric Cube, Walled Cube), **Layout** (paste a grid of LED indices, tab-separated) and **Coordinates** (paste index, x, y rows); a **3D preview with axes**; Fill / Contain |
| Controls | none | **Hardware inputs** (buttons, analog, touch, rotary encoders) **bound to actions** (power, brightness, speed, sequencer, playlist, palettes, the current pattern's sliders/toggles/triggers/colours); **Placement** of inputs on the map (patterns can read where they are); **Remotes** (WiZmote / ESP-NOW, WLED-compatible); **OSC** server (UDP port, default addresses, custom addresses); **DMX** (Art-Net or E1.31, 18- or 30-channel personalities) |
| Settings | One long page | Sub-tabs: Controller, LEDs, Group sync, Power saving, Update, Backup. New: **crash reports** (off by default), the name becomes the **hostname** (`name.local`), **new LED types** (NS108 HDR, WS2816 HDR, UCS5603 HDR, UCS7604, WS2812 alt driver, Output Expander v4 over SPI with speeds up to 20 MHz). Brand name and the simple/learning page modes are gone from the page (the device still reports them) |
| WiFi | Join / access point | Same, with a network scan list and a show-password button |

Speed: about 47 frames a second on the yard's 700 LEDs with the playlist's patterns (firmware 3.70 showed about 37
on the same unit), and ElectroMage measures 5x to 10x more pixels a second across their built-in patterns.

## The protocol, what we can rely on

Seen in the page's code and confirmed against the device (read only):

**Unchanged from firmware 3**

- Websocket `ws://<device>:81/`; `ping` / `ack`; the page opens with
  `{sendUpdates:false, getConfig:true, listPrograms:true, getPlaylist:"_defaultplaylist_", getPeers:1}`.
- `getConfig`: every 3.x settings key is still there, plus `power`, `brightnessOverride`, `paletteTimer`,
  `paletteBlendMs`, `dmx*` (protocol, universe, start channel, personality, timeout), `oscPort`, `crashReportEnable`.
- Status messages: `fps`, `mem`, `exp`, `renderType`, `uptime`, `storageSize`/`storageUsed`, plus `rebootCounter`,
  `rr0`/`rr1` and `vmerr`/`vmerrfn`/`vmerrlir` (pattern error details).
- Playlist: `{playlist:{position:n}}`, `{playlist:{id, items:[{id, ms}]}, save:true}` (items 100 ms to 2^32 ms).
- Program list: binary type 7, START/CONTINUE/END flags, lines of `id\tname`. Pattern IDs are still 17 characters.
- Preview frames: binary type 5. Thumbnails: `getPreviewImg` / type 4.
- `getControls` / `setControls` (`save:true` writes flash), `getVars` / `setVars`, `activeProgramId`, `brightness`,
  `getPeers`, `upgradeVersion` / `getUpgradeState`, `savePixelMap` with the type-8 map frame, the type-9 expander
  table (same layout), `/list`, `/edit` (upload), `/delete?path=`, `/wifiscan`, `/wifisave`, `/wifistatus`,
  `/backupFsImage`, `/reboot`, `pixelmap.txt` / `pixelmap.dat` (format 2).

**Changed**

- **Compiling:** `window.compile(source)` from the page's `<script id="compiler">` returns
  `{program:{bytes, exports, lines, exportLocations, phasorCount}}` or `{error:{message, line, column}}`.
- **Playing code live:** `{pause:true, setCode:{size, name, id}}`, then the bytes as type-3 (CODEDATA) frames, then
  `setControls`, then `{pause:false}`. Chunks of up to **6144** bytes (we send 1024 today).
- **Saving a pattern:** binary type **1** (SAVEPROGRAMSOURCEFILE, was "put source" in 3.x) carrying the 17-character
  ID followed by a **program file**: `uint32 version (3)`, then four `(offset, length)` pairs (36-byte header), then the
  sections: name (UTF-8), preview JPEG, native binary, sources. Sources are `lz-string`
  `compressToUint8Array(JSON.stringify({main: source}))`. Each chunk is acknowledged; the page waits for all acks.
- **Reading a pattern's code:** `{getSources:id}` returns type 6 (SOURCESDATA), the compressed sources above. The
  stored file is also readable at `/x/<id>`.
- **Old patterns** (`/p/<id>`, `/p/<id>.c`) are hidden until converted; conversion compiles the source from a
  backup, saves the new file, then deletes the old ones.

**New**

- Binary types 10 to 15: PALETTECONFIG, SENSORCONFIG, REMOTESCONFIG, ROUTESCONFIG (input bindings), INPUTSCONFIG,
  OSCPACKET. Their layouts aren't documented.
- `{power:0|1}` (documented), `getInputStatus`, `getRemoteStatus`, `getDmxStatus`.
- **OSC over the websocket**: binary `0x0F` + one OSC packet (documented). Addresses: `/power/on|off|toggle|set`,
  `/brightness/set|step`, `/speed/set|step` (0.5 = normal, 0 = 0.2x, 1 = 5x), `/seq/next|prev|step|pos|mode`,
  `/seq/run/set|toggle`, `/palette/off|cycle|next|set|step`, `/slider/N/set`, `/toggle/N/set`, `/trigger/N`,
  `/color/N/rgb|hsv`, `/number/N/set`.

## The language

- **32-bit floats.** Bitwise `| & ^ ~` use the integer part (exact to 24 bits); `<<` / `>>` multiply or divide by
  powers of two and keep the fraction (kept for old patterns). Patterns that lean on 16.16 wrap-around (values past
  32767, 1/65536 rounding) behave differently; ElectroMage says most patterns are unaffected.
- Arrow functions, array literals, array methods (`a.forEach`, `a.mutate`, `a.sum()`, ...), `let`/`const`.
- New built-ins our emulator lacks today:
  - time: `phasorHz`, `phasorBpm`, `phasorSec`, `phasorMin`, `phasorHr` (and `phasorBeat`/`beat`, `phasorBar` from
    the docs);
  - sound: `agc`, `tempo`, `beatConfidence`, plus the `spectralFlux` sensor array;
  - palettes: `setPaletteFrom`, `paletteCount`;
  - particles: `particlesCreate`, `particlesX/Y/Z`, `particlesRadius`, `particlesBuild`, `particlesQuery`,
    `particlesProximity`, `particlesDensity`;
  - placed inputs: `touch*`, `analog*`, `button*`, `rotary*` (count, value, x, y, events).
- Already in our emulator: perlin and its fractal forms, `mix`, `smoothstep`, beziers, `prng`, `mod`, `round`,
  `trunc`, `frac`, `hypot`/`hypot3`, `setPalette`/`paint`, transforms, `mapPixels`, `hsv24`, clocks, sequencer and
  playlist functions.
- The page's **global speed** scales `time()` and the phasors; the **palette override** recolours `paint()` and
  `hsv()` (hue becomes the palette position).

## What it means for this app

| Area | Files | Firmware 4 impact |
|---|---|---|
| Firmware levels | `device/client.py` (`DeviceInfo.level`), `connection.ts`, `deviceBar.ts`, `firmwareText.ts` | Replace "newer" with a real `"v4"` level once each part below works |
| Compiler | `device/protocol.py` (`compiler_env`), `client.py`, `deviceCompiler.ts` | Find `<script id="compiler">`, load it, call `compile()`; errors come back with line and column |
| Live code / play as you type | `client.py`, `pbEditor.ts` | Same messages, native bytes, 6144-byte chunks |
| Saving patterns | `device/pbp.py`, `client.py`, `bridge.py` | New program file and frame type 1; `lz-string` for sources (Python port, or do it in the page) |
| Reading patterns | `client.py`, `devicePatterns.ts`, `playlistSync.ts` | `getSources`, or `/x/<id>`; "same code?" compares decompressed `main` |
| Thumbnails | `devicePatterns.ts` | Inside the program file; `getPreviewImg` |
| Maps | `deviceMaps.ts`, `protocol.py` | Unchanged (format 2); confirm the send |
| Playlist | `client.py`, `devicePlaylist.ts`, `playlistSync.ts` | Same messages; cap at **64** entries; sync must convert patterns it copies |
| Settings | `device/settings.py`, `deviceSettings.ts` | Add power, crash reports, palette timing, new LED types and speeds; hide brand name and page modes; DMX / OSC port maybe read-only at first |
| Backups | `device/backup.py` | Back up `/x/` files as they are; a 3.x backup restored onto 4.x must convert (compile each source with the v4 compiler), and a 4.x backup must never go onto 3.x |
| Live view | `device/live.py` | Same frames; check the status fields and frame rate |
| Emulator | `web/src/engine/*` (`fixed.ts`, `codegen.ts`, `emulator.ts`) | A float32 mode beside 16.16, picked per target; the new built-ins; speed and palette override |
| AI connector | `mcpTools.ts`, `mcp_tools.py`, the pattern guide | Say which firmware a pattern is for; v4 numbers in the guide; new tools for power/speed/palette |
| Docs | README, CHANGELOG, AGENTS, ARCHITECTURE | Firmware support table; the 16.16 trap becomes "16.16 on 2.x/3.x, float on 4" |

## The plan

Each phase ends with tests passing, a check on the real v4 unit, and something releasable. Firmware 2.x and 3.x
keep working throughout.

**Phase 0: groundwork (small)**

- Record the v4 exchanges as test fixtures (config, program list, a program file, sources, preview frames), with no
  addresses or names in them.
- Teach the fake Pixelblaze in `tests/test_device.py` to act as firmware 4.
- Decide the `lz-string` route: a small Python port with tests against the page's output, or compress in the page.

**Phase 1: connect and look (small)** -> release 0.6.0

- A firmware-4 level: connect, Find, live preview, its patterns list, playlist (read and play), controls, vars,
  settings (read and write the existing keys), firmware check, peers.
- Show "firmware 4: preview, playlist and settings work; editing and saving patterns come next".

**Phase 2: patterns (medium)** -> 0.6.x

- Load the v4 compiler from the page; compile in the app's Pixelblaze column; show errors on the right line.
- Play as you type (setCode + 6144-byte chunks).
- Save: build the program file (name, preview JPEG from our own preview, binary, compressed sources); delete; copy;
  read back sources for the editor and for "same code?" checks.
- Send to Pixelblaze / Send to emulator for playlists, with patterns compiled for v4.

**Phase 3: maps and backups (small to medium)**

- Confirm maps send and read back unchanged.
- Backups of a v4 device (its `/x/` files and settings).
- Restore a **3.x backup onto a v4 device by converting its patterns** (compile each source with the v4 compiler),
  so people who skipped the page's conversion step can still bring patterns over. Never restore 4.x onto 3.x.

**Phase 4: the new device features (medium)**

- Header row: power button, speed slider, palette override menu, for both the emulator and the Pixelblaze.
- Settings: crash reports, palette cycle and blend, new LED types and data speeds, DMX and OSC port.
- Use OSC-over-websocket (`0x0F`) for speed, palettes and power where there is no plain message.
- Leave inputs, remotes and DMX patching to the Pixelblaze's own page (link to it), at least at first.

**Phase 5: the emulator speaks v4 (large)**

- A number mode per target: 16.16 (2.x/3.x) or float32 (`Math.fround` after every operation; integer-part bitwise to
  24 bits; shifts as multiply/divide). The connected device picks it; a menu picks it with no device.
- The new built-ins: phasors (with speed), `setPaletteFrom`/`paletteCount` with the built-in themes,
  `agc`/`tempo`/`beatConfidence` from the PC's sound (a simple beat tracker), `spectralFlux`, particles (a grid
  like theirs), placed inputs (stand-ins with sliders).
- Speed and palette override in the emulator, matching the device.
- "Works on": each library pattern says whether it compiles for 2.x, 3.x and 4 (the device's own compiler when
  connected, ours otherwise).
- Measure against the real unit, as we did for 16.16: the same pattern, the same frame, compare pixels.

**Phase 6: AI connector and docs (small)**

- The pattern guide covers both number modes; tools for power, speed and palette; `check_pattern` says which
  firmware it checked against.
- README firmware table, CHANGELOG, AGENTS traps, ARCHITECTURE.

A sensible first cut for users is phases 1 to 3: the app does what it does today on firmware 4, with patterns
compiled for it. Phase 4 adds the new controls; phase 5 is the big one and can follow.

## Open questions to check on the device

- The exact chunk/ack exchange for saving (type 1): ack per chunk, any reply when the file is complete, and errors.
- Whether the device needs the preview JPEG, or accepts an empty section.
- Where control values live in v4 (the old `.c` files are deleted after conversion).
- The layouts of the new binary types 10 to 14 (palettes, sensors, remotes, routes, inputs).
- Whether speed and palette override have plain JSON messages, or only OSC.
- How `getPreviewImg` thumbnails relate to the preview stored in the program file.
- The v4 3D preview's axes, against ours (x right, y up, z toward the front).
- Whether our live view's adaptive frame rate needs retuning at v4's higher frame rates.

## Risks

- Undocumented formats can change in a point release (4.0 to 4.1). Detect them (the program file has a version;
  the page names what it can read) and fall back to "use its own page" with a clear message.
- The compiler is ElectroMage's code, loaded from the user's own device at run time, as today; nothing of it goes
  into this repo.
- Float32 differences are subtle; emulator results need device measurements, not just reading the docs.
