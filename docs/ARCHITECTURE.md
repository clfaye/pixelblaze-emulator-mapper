# Architecture

Pixelblaze Emulator Mapper is a Python desktop app whose window shows a web UI.

```mermaid
flowchart LR
  subgraph Window["Window (pywebview, WebView2 on Windows)"]
    UI["web/src/app: emulator UI<br/>Patterns · Edit · Mapper · Settings<br/>· Map from videos"]
    ENG["web/src/engine<br/>Pixelblaze language + runtime"]
    UI --> ENG
  end
  subgraph Python["Python (src/pbmapper)"]
    BR["bridge.Api<br/>(window.pywebview.api)"]
    DEC["decode<br/>clip → LED pixels"]
    SOL["solver<br/>clips → 3D map"]
    CB["codebook + loop<br/>scan pattern"]
    DEV["device<br/>Pixelblaze on the network"]
    BR --> DEC & SOL & CB & DEV
  end
  UI <-- "JSON calls / progress" --> BR
```

The UI is TypeScript bundled by esbuild into one HTML file (`src/pbmapper/ui/index.html`). That file is committed so a
Python-only checkout runs, and CI checks it matches the source. It also works on its own in a browser, without Map from
videos, which needs Python.

## The scan

`codebook.py` and `loop.py`. The Pixelblaze plays a loop forever:

| Step | Shows | Used for |
|---|---|---|
| 0 | all off | background |
| 1–3 | all red, green, blue | finding the loop in video; each pixel's color calibration |
| 4… | each LED its own color | the LED's number |

The color code, decoding pixels before locating LEDs, using the string to reject reflections, and bundle
adjustment follow the approach of dotfun's [led-mapping](https://github.com/Dot-Fun/led-mapping) (MIT); the code here
is written from scratch.

Each LED's colors across the code steps form a codeword of a ternary Hamming code: base-3 data digits plus parity
digits, built so that any two codewords differ in at least 3 steps. 700 LEDs need 9 steps. Codes that are (nearly) one
color throughout are skipped, and neighbors on the strip get far-apart codes, since distant shots blur them together.
The codes are baked into the pattern as base-3 numbers that fit Pixelblaze's 16.16 integers, so device and decoder
always agree. The emulator test runs the generated pattern and checks every pixel's color in every step.

**Limit:** a distance-3 code corrects one wrong step, or two unknown steps (too dim to read). Two wrong steps usually
read as a different LED, and decoding can't catch it (that needs longer codes, so a longer loop). The 3D stage does
catch it, because that LED's position then disagrees with the other clips.

## Decoding a clip

`decode/`:

0. **Steadying** (`stabilize.py`). Hand-held clips are steadied first: corners are tracked from frame to frame
   (optical flow) and a similarity transform per frame (RANSAC) undoes the camera's drift. Clips filmed from a
   tripod are left untouched.
1. **Timing** (`timing.py`). Every frame is read at 160 px wide. The red, green and blue light of the pixels that
   change is matched against the loop's step pattern. A coarse-then-fine search finds the loop start and the real loop
   length, since the controller's clock may run up to 3% fast or slow. In busy scenes (daylight, wind, passing cars)
   the fit falls back to the lights' colour alone.
2. **Averaging** (`video.py`). Frames are re-read at full size (up to 1920 wide). Each step is averaged over only the
   frames safely inside it, a frame plus a margin away from changes, across every loop. That removes noise, rolling
   shutter and compression artifacts.
3. **Per-pixel decoding** (`pixels.py`). Each lit pixel has its own 3×3 calibration: what it sees when all LEDs are
   red, green, then blue. A least-squares fit says which color mix explains each code step, giving color
   probabilities. Decoding pixels rather than blobs separates LEDs whose glows touch. Steps where the pixel is unsure
   don't count as errors.
4. **Candidates.** Pixels with the same LED number are grouped into connected patches. Each patch's light-weighted
   centroid is a candidate position (up to 8 per LED, down to single pixels: LEDs behind leaves glow in several
   spots). The brightest is usually the LED and others are reflections, which the solver sorts out.
5. **Errors** say what to do: a file that won't open, a video format the app can't play (named), a clip that's too
   short, or a missing start marker with its likely causes (too short, the camera moved a lot, the scan wasn't
   playing, other lights changing).

## Solving the map

`solver/`, with all tuning in `SolverSettings`:

1. **Start** (`reconstruct.py`). Every pair of clips is tried: essential matrix with RANSAC, then relative pose. A
   pair is rejected if a homography explains the matches as well, because then the camera only turned and there is no
   depth. Pairs are scored by inliers × rotation-compensated parallax.
2. **Grow.** Each further clip is located by PnP against LEDs already placed, best-connected first. LEDs are
   triangulated once two located clips see them, and kept only if they reproject within a few pixels everywhere.
3. **Refine** (`bundle.py`). Bundle adjustment of every pose and LED position, plus the shared focal length and lens
   distortion k1. It uses a Huber loss and sparse Jacobian (scipy `least_squares`). Each LED then takes the candidate
   nearest its reprojection, which fixes reflections taken first, and the loop repeats.
4. **Along the wire** (`wire.py`). Every pair of candidates from two located clips triangulates a hypothesis for
   its LED. A longest-path search along the LED numbers keeps the hypotheses the string allows (neighbours at most
   `wire_slack` times the local spacing apart), so reflections and misreads that make an impossible string drop
   out. LEDs only one clip saw are placed on that clip's sight line between their placed neighbours ("one view").
   Clips that couldn't be located get another try against the fuller map.
5. **Clean up** (`strip.py`). Every LED string's neighbors are close together, so an LED far from the midpoint of its
   close-together neighbors is an outlier. Short gaps are interpolated along the strip, and longer ones are marked as
   guesses.
6. **Orient and scale.** "Down" is the cameras' average down, since phones are held upright. Output is the
   Pixelblaze's own 3D convention, x right, y up, z toward the front (where the cameras were), matching its 3D
   preview, in millimeters from the LED spacing. Checked on a real 700-LED string with a sweep along each axis
   (`patterns/axis-sweep-test.js`).
7. **Weak spots** (`weakspots.py`). LEDs only one clip measured, filled in, or guessed are grouped into clumps; for
   each, the clip that sees most of them is drawn with the weak LEDs circled and numbered, to show where to film next.

One usable clip, or clips with no real angle between them, give a 2D map in image coordinates.

**Limit:** a clip is located from LEDs seen from two other spots too. With LEDs that face outward, clips 90° apart only
overlap with their neighbors, so the guidance is 45–60°. Clips left out are reported with that advice. Chaining
two-view overlaps, with scale from the LED spacing, would remove this limit (see the roadmap in the changelog).

## Talking to the Pixelblaze

`device/` (protocol details in `protocol.py`, network in `client.py`), driven from the Mapper's *Connect* section
(`web/src/app/devicePanel.ts`):

- **Finding it**: a UDP broadcast probe on port 1889, which every Pixelblaze answers, plus listening for their own
  beacons. Then a websocket on port 81 for settings (`getConfig`), the pattern list and commands. Each operation
  uses its own short connection; holding one open for long upset the device in testing.
- **Playing the scan pattern**: a Pixelblaze runs *bytecode*, made by the compiler inside its own web page. The app
  downloads that page (`/index.html.gz`), pulls out the compiler and runs it **in a sandboxed iframe**
  (`deviceCompiler.ts`: scripts only, no access to the app, its storage or the Python bridge). The bytecode is
  sent as `setCode` + `putByteCode` frames and runs without being saved, so the device's saved patterns are
  untouched and *Stop scan* simply switches back. Needs firmware 3.5+ (the page layout the extraction expects).
- **Saved patterns**: listed with `listPrograms`; each is a "PBP" file at `/p/<id>` (`device/pbp.py`): a 36-byte
  header, then name, preview JPEG, bytecode, and the source as `{"main": ...}` compressed with LZString (our own
  implementation, byte-identical with the JavaScript library and with what the device stores). Saving sends
  `id + PBP` as type-1 frames; deleting is `{"deleteProgram": id}`. A library pattern remembers its program id per
  device (by chip id), so saving again replaces it in place.
- **Sending the map**: `pixelmap.txt` (the source the device's Mapper tab shows) and `pixelmap.dat` (16-bit
  normalized coordinates, Fill or Contain exactly as the emulator measured the device doing it) via HTTP, then the
  live map as `putPixelMap` frames and `savePixelMap`, and `mapperFit` (0 Fill, 1 Contain) so the device's Mapper
  agrees. The app reads the map back to confirm it.
- **Settings** (`device/settings.py`, UI in `deviceSettings.ts`): written as `{key: value, save: true}`, like the
  device's Settings page. Only an allow-list of keys can be written, each checked first. `ledType` always goes with a
  `dataSpeed`; setting `sequencerMode` starts the sequencer on firmware 3.70, so `runSequencer` is sent again
  afterwards to keep it as it was.
- **Pattern controls**: `{"getControls": id}` answers `{"controls": {id: {name: value}}}` (a slider's number, a
  picker's `[a, b, c]`, rounded to 4 decimals; empty when never changed). The device keeps them in `/p/<id>.c`;
  writing that file via `/edit` sets them (checked on firmware 3.70: `getControls` returns the new values).
- **Playlist sync** (`playlistSync.ts`, comparisons in `playlistSyncPlan.ts`): *Send to Pixelblaze* and *Send to
  emulator* first list what differs (code against the device patterns' copies kept on disk, controls read from the
  device), wait for OK, then change patterns one at a time, write the playlist and read it back.
- **Backups** (`device/backup.py`): one JSON file with the writable settings, the map (text, stored data, Fill or
  Contain) and each saved pattern's PBP file, so restoring needs no compiling. Restoring verifies every pattern
  arrived and never deletes.
- **Live view** (`device/live.py`): `{"sendUpdates": true}` makes the device send binary type-5 frames (R, G, B per
  preview pixel, wiring order; every pixel at 372 on firmware 3.70) until told `false`, as its web page's
  preview strip uses. On firmware 3.70 it sends a frame for every other one it draws (a steady 23.4 fps while
  drawing 46.9: 2,101-byte frames at 700 pixels, about 48 KB/s). `RateControl` climbs a fixed ladder (`LEVELS`): one
  frame at a time at 1, 2, 4 and 8 fps (a second each while healthy), then the stream (updates left on, as the
  device's own page does). Streaming, it learns what the device actually sends in the first 3 s (again when the
  device's fps changes by more than 20%, a new pattern, but never lower for the same pattern) and judges against
  that (over 4 s; bursts over two whole cycles). Trouble is websocket pings at several times the best for 4 s
  (2 s if frames also slow), or other requests connecting slowly (`connlog.last_trouble`). Fewer frames alone (a
  stall, or under 70% of that rate) count only when pings or requests also look bad, or no frame comes for 6 s:
  with a healthy link a dip is the Pixelblaze itself (a pattern switch), and the live view stays put. Then it steps
  down: bursts of 1 s on and 1 s off, 1 s on and 3 s off, then one at a time at 4 and 1 fps. A lone stall (a
  pattern switch) steps down only briefly; a level that fails twice in 60 s is held off for 60 s, doubling to 5
  minutes. The page warns that the WiFi is slow 5 s after the first real step down, until the stream has run cleanly
  for 10 s. At 1 fps and still struggling for 15 s, or after 3 dropped connections in a minute, it pauses: it tries
  again on its own every 3 minutes (`PAUSED_RETRY`), from the bottom, and the Resume button tries at once. While any other request runs (`client.busy()`) it asks for nothing. One websocket stays open only while a preview
  shows the device. The preview draws those
  colours on the device's own map (its Mapper source, or the stored map if there is none; normalized with its Fill /
  Contain exactly as the emulator does the app's map), re-read after a map is sent, or as a strip with no map.
- **One request at a time** (`client._turn`): every websocket and HTTP request to a device waits for the one
  before (a Pixelblaze has a small web server and a few websocket slots; several conversations at once knocked one
  off a weak WiFi link for 10-18 s). After connecting, the page loads the pattern previews (kept on disk per device
  under `device-patterns/`; a kept copy is used while the pattern keeps its name, Refresh downloads all again), then the map, then starts the live view (`web/src/app/deviceStartup.ts`, which also
  drives the status line under the top bar).
- **Connection log** (`device/connlog.py`): every websocket and HTTP request to a device gets a numbered log line
  when it ends: what it was for, time to connect, how long it lasted, how it ended, and how many other
  connections to the same device were open. A Pixelblaze has only a few websocket slots; this shows who used them.
- **WiFi**: `GET /wifistatus` and `POST /wifisave` (form: `mode` CLIENT, AP or SETUP, `ssid`, `passphrase`,
  `discover`), as the device's WiFi page sends them; `GET /wifiscan` lists the networks it sees (`{"scanning": true}`
  until done). The password is never logged; a remembered one lives in Windows Credential Manager
  (`credentials.py`), read only by Python. Switching is only tested against the fake device so far.
- **The rest of its Settings page** (checked against firmware 3.70): sync and sensor-source settings are plain
  settings (`settings.py`); the Output Expander's table is a binary frame of type 9, sent with `getConfig` and
  written back the same way (`device/expander.py`); `{"getPeers": 1}` lists other Pixelblazes; the firmware updater
  is `{"upgradeVersion": "check" | "update", "getUpgradeState": true}` (`upgradeState.code`: 1 checking, 2/7
  updating, 3 failed, 4 up to date, 5 update available, 6 done); status messages carry `fps`, `mem`, `exp`
  (expansion boards), `uptime` and storage, which the live view passes on.
- **Firmware levels** (`DeviceInfo.level`): *full* for 3.5+; *basic* for 2.x (checked on 2.23). On 2.x the page
  holds its compiler too, laid out differently (constants written plainly, no `hardwareVariant`: it is always an
  ESP8266; `protocol.compiler_env` handles both); saved patterns are the same PBP format, live code the same
  `setCode` + bytecode frames; maps are format 1 (`encode_map_v1`: one byte per coordinate, each axis stretched,
  no Contain), sent as a type-8 frame and kept with `savePixelMap` (the device writes `/pixelmap.dat` itself). It
  has no playlist (only `sequencerEnable`, shuffling all) and no `/wifistatus`, so those parts say they need 3.5.
  Older units have very few websocket slots: the live view and one request at a time fit, a third connection
  doesn't.

The protocol was learned from [pixelblaze-client](https://github.com/zranger1/pixelblaze-client) and
[PXLBLZ-IDE](https://github.com/jon-whiteroomsoftware/PXLBLZ-IDE), and checked on a Pixelblaze 3 (firmware 3.70).
`tests/test_device.py` runs the client against a fake device; `--ui-test-device ADDRESS` drives a real one through the
app window.

## The emulator

`web/src/engine` compiles Pixelblaze pattern source into a JavaScript closure:

- `lexer.ts` turns source into tokens, `parser.ts` builds a syntax tree, and `codegen.ts` generates the JavaScript.
- Arithmetic runs on 16.16 fixed-point integers with the device's exact rules (`fixed.ts`): wrapping, floor
  multiplication, truncating division and `x/0 = 0`.
- `emulator.ts` provides the built-ins, maps and controls. The behavior was measured on a real Pixelblaze 3 (firmware
  3.70), and `tests/fixtures/device-map-probes.json` records those measurements.
- **Firmware 4 mode** (`numberMode: 'fw4'`, chosen per compile): numbers are 32-bit floats (`Math.fround` after every
  operation; `& | ^ ~` on the integer part; `<<`/`>>` multiply or divide by powers of two), and firmware 4's new
  built-ins exist: phasors (one accumulated phase per call site), beat/bar and `agc`/`tempo`/`beatConfidence`/
  `spectralFlux` from the PC's sound (`soundAnalysis.ts`), the device's 11 built-in palettes (`palettes.ts`),
  particles with a spatial grid (`particles.ts`) and placed inputs (none placed). Global speed and the palette
  override are kept per pattern like the device's reserved `__speed` / `__palette` controls (`app/fw4Controls.ts`).
  Firmware 3 mode is the default and bit-identical to before (`tests/fw3-regression.test.ts` hashes every built-in,
  stock and example pattern's output). The top bar's Firmware 3 / 4 switch follows a connecting Pixelblaze
  (`app/emuFirmware.ts`, `app/firmwareFollow.ts`); *Port to firmware 4…* on the Patterns tab (`app/portPanel.ts`,
  `app/portCheck.ts`) checks library patterns statically and by running them both ways.

`web/src/app` is the UI. The desktop-only parts talk to Python through `bridge.ts`; the connected device is
`connection.ts` (shown by `deviceBar.ts`, used by `devicePatterns.ts`, `deviceMaps.ts` and `devicePanel.ts`). There is one module per tab, `runtime.ts` holds the shared emulator and session state
(`rt`), `state.ts` holds what is saved (localStorage), and `desktop.ts` is the Map from videos tab. Patterns, Edit
and Mapper show the emulator and the connected Pixelblaze side by side: `devicePreviews.ts` draws the Pixelblaze
preview above each emulator preview (from `liveView.ts`, which streams whenever a Pixelblaze is connected and one of
those tabs is open), `pbEditor.ts` is the Pixelblaze editor and `deviceMaps.ts` the Pixelblaze pixel mapper. The Mapper
preview (`mapPreview.ts`) reimplements the device's own preview renderer and camera.

## The AI connector

`src/pbmapper/mcp.py` is a small MCP server (JSON-RPC over HTTP, the plain-JSON form of MCP's Streamable HTTP
transport) on `127.0.0.1`, started from `bridge.py` when switched on in Settings (`mcp.json` in the data folder holds
on/off, port and token). It checks the Host header, refuses browser Origins and requires the bearer token.
`mcp_tools.py` lists the tools and holds the Pixelblaze guide given to the AI.

The tools run in the page, where the library, emulator and device connection live: `bridge.py` calls
`window.pbMcp.call(id, name, args)` and waits for `mcp_result(id, json)`. `web/src/app/mcpTools.ts` implements them,
including the in-window question before anything changes the Pixelblaze, the undo for its map changes, and the
Settings card. `tests/test_mcp.py` checks the protocol, the HTTP gatekeeping and that every listed tool
has a handler.

## Testing

| Layer | Where | What |
|---|---|---|
| Unit and property | `tests/test_*.py` (fast) | codebook (Hypothesis), strip cleanup, camera geometry, loop timing, per-pixel decoding on synthetic images, solver on synthetic observations, bridge |
| End to end | `tests/test_video_end_to_end.py` (`-m slow`) | renders phone-like video of a 3D LED tree (`simulate.py`), decodes it, solves, compares with the truth |
| App window | same file, `PBMAPPER_UI_TESTS=1` | drives the real window through import → build → trim → coverage (`uitest.py`, also `--ui-test` on the exe) |
| Emulator | `web/tests` | fixed-point semantics, built-ins and maps against device measurements, the scan pattern |
