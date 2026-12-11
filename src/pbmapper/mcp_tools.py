"""What the AI connector offers: its tools (names, descriptions, input schemas) and the guide it hands to
the AI about writing Pixelblaze patterns. The tools run in the page (web/src/app/mcpTools.ts)."""

from __future__ import annotations

from typing import Any

INSTRUCTIONS = """\
You are connected to Pixelblaze Emulator Mapper, a desktop app with a Pixelblaze LED-controller emulator, a pattern
library, a 3D map editor and (optionally) connected Pixelblazes. The user is watching the same window.

Start with get_status. Before writing pattern code, read pixelblaze_guide once: Pixelblaze code looks like
JavaScript but runs in 16.16 fixed point on firmware 2.x/3.x (32-bit floats on firmware 4), which breaks common
JavaScript tricks. get_status says which firmware the connected Pixelblaze runs and which the emulator runs as.

The window is laid out like a firmware 4 Pixelblaze's own page. The menu in the upper left picks the target, the
Emulator or a Pixelblaze, and every tab shows that one. get_status says which is picked and lists the Pixelblazes
the app knows; set_target picks one (connecting if needed), as clicking its row in that menu does. The previews
capture_preview and get_pixel_colors look at, list_palettes and set_speed_palette follow the target. Library
patterns play in the emulator, so try_pattern, play_pattern and save_pattern switch the app to the Emulator.

A good loop for a new or changed pattern: check_pattern (compiles it in the emulator, and with the
Pixelblaze's own compiler when one is connected) -> try_pattern (plays it in the Edit tab, not saved) ->
capture_preview (look at it) -> save_pattern.

Tools that change the Pixelblaze itself (play_on_device, start_scan, save_to_device, set_device_playlist,
send_map_to_device, set_speed_palette on a Pixelblaze) ask the user to allow them in the app window first, unless
the user turned that off; if the user declines, the tool says so: don't retry it unasked. Its settings, WiFi and
firmware (set_device_settings, set_device_wifi, device_firmware update) always ask, every time. For WiFi the user
types the password in the app's window: never ask them for it in the chat."""

GUIDE = """\
# Writing Pixelblaze patterns (for this app and a real Pixelblaze)

## Which firmware
- Firmware 2.x and 3.x use 16.16 fixed-point numbers (below). Firmware 4 uses 32-bit floats: no wrap-around past
  32767, finer steps; bitwise operators use the integer part (exact to 24 bits) and << / >> multiply or divide.
  A pattern written for fixed point (the rules below) runs on both; firmware 4 adds built-ins (end of this guide)
  that 2.x/3.x reject.
- get_status gives the connected Pixelblaze's firmware and the emulator's mode. The emulator runs as Firmware 3
  (fixed point, also right for 2.x) or Firmware 4 (floats and firmware 4's functions): set_emulator_firmware
  switches it, as the menu in the top bar does; it follows a connected Pixelblaze's firmware by itself. The
  Pixelblaze's own compiler (check_pattern, when one is connected) is the final word on what compiles there.

## Numbers on firmware 2.x/3.x: 16.16 fixed point
- Every number is fixed point: range -32768 .. +32767.99998, steps of 1/65536 (about 0.000015).
- Overflow wraps silently. Common JavaScript tricks break: `fract(sin(n) * 43758.5)` overflows, so use
  prng()/prngSeed() or perlin() for randomness. Keep big products under 32767.
- Very small steps lose precision. A velocity of 0.0001 changed by 0.000001 per frame does nothing; scale
  such state up (keep thousandths) or step it less often.
- Keep running clocks bounded: `t = (t + delta / 1000) % 3600` (seconds), or use time(interval).

## Shape of a pattern
- `export function beforeRender(delta)`: once per frame; delta is milliseconds since the last frame. Work out
  everything that is the same for all pixels here (per-frame colours, emitter positions…).
- Then one per pixel, the most specific the map allows:
  - `export function render(index)` (1D),
  - `export function render2D(index, x, y)`,
  - `export function render3D(index, x, y, z)`.
  x, y, z are 0..1 across the map: Fill stretches each axis, Contain keeps proportions. With a 3D map and only
  render() exported, render() is used.
- Set the pixel colour with `hsv(h, s, v)` (h wraps, 0..1) or `rgb(r, g, b)` (0..1).
- Globals: `pixelCount`; variables are `var`; arrays are `array(n)` or literals like `[1, 2, 3]`. No objects,
  classes, template strings or string handling. Functions can be declared and passed around.

## Built-ins (most used)
- Waves (input wraps at 1): wave(v) sine 0..1, triangle(v), square(v, duty), time(interval) is a 0..1 sawtooth
  that loops every interval * 65.536 seconds.
- Maths: sin, cos, tan, atan2(y, x), hypot(x, y), hypot3(x, y, z), sqrt, pow, exp, log, floor, ceil, round,
  frac, abs, min, max, clamp(v, lo, hi), mix(a, b, w), smoothstep(lo, hi, v), PI, PI2.
- Random: random(max), prng(max) with prngSeed(seed) for repeatable values.
- Noise: perlin(x, y, z, seed) about -1..1; perlinFbm(x, y, z, lacunarity, gain, octaves), perlinRidge(…),
  perlinTurbulence(…). Native code: much faster than noise written out in pattern code.

## Controls (shown as sliders etc. in the app and on the device)
- `export function sliderSpeed(v)` (v 0..1), `hsvPickerColor(h, s, v)`, `rgbPickerColor(r, g, b)`,
  `toggleMirror(isOn)`. A control starts at 0 until the user moves it, so make 0 a usable setting or map it
  (e.g. speed = 0.2 + v * 2).

## Sound (sensor board, or this app's PC-audio stand-in)
- `export var frequencyData` (32 bands, about 0..1), `export var energyAverage`, `export var maxFrequency`,
  `export var maxFrequencyMagnitude`. Patterns detect a board with `export var light = -1` then `light != -1`.

## Speed on a real Pixelblaze
- render runs pixelCount times per frame: keep per-pixel work small, move shared work to beforeRender, prefer
  native built-ins (perlin*, hypot3) over loops. A few hundred pixels with a couple of perlinFbm calls each is
  fine; dozens of noise calls per pixel will drop the frame rate.

## Firmware 4 only
- Time: phasorHz(rate), phasorBpm(bpm), phasorSec(s), phasorMin(m), phasorHr(h): 0..1 sawtooths, each with
  optional (scale, phase); they follow the Speed control smoothly (better than time() for that).
- Speed: each pattern has a Speed, 0.2x to 5x (1x normal), kept with its controls; it scales time for phasors,
  time() and delta. set_speed_palette sets it for the playing pattern on the target.
- Palettes: setPalette([pos, r, g, b, ...]) then paint(v, brightness); setPaletteFrom(i) / paletteCount() for the
  enabled palettes. The device keeps a palette list: eleven built-ins (each can be switched off) and the user's own
  (ids 1000 and up); list_palettes shows the target's. The palette override (set_speed_palette palette: a palette,
  "cycle" or "off") recolours the playing pattern when it uses paint() or hsv().
- Particles: particlesCreate(maxCount, dims), particlesX/Y/Z(p) and particlesRadius(p) to write positions,
  particlesBuild(p) once a frame, then particlesProximity(p, x, y, z) or particlesQuery(p, fn, x, y, z) per pixel.
- Sound: agc(), tempo(), beatConfidence(), and `export var spectralFlux` (32 onset strengths).
- Placed inputs (the Controls tab): buttonCount(), buttonIsDown(i), rotary(i), touch(i), analog(i) and their X/Y
  positions on the map. In the emulator the user places them on the Controls tab; a Pixelblaze's are read-only
  there.

## In this app
- Tabs, as on a firmware 4 Pixelblaze: Patterns (the library, or the Pixelblaze's saved patterns; send icons
  save library patterns there), Playlist (a timeline of patterns and seconds), Palettes, Edit, Mapper, Controls
  (placed inputs; OSC/DMX on a Pixelblaze), Settings, WiFi; plus Map from videos (videos). show_tab opens one.
  Each shows the target picked in the upper-left menu (set_target).
- check_pattern runs the code in a scratch emulator on the current map and, when a Pixelblaze is connected,
  through that Pixelblaze's own compiler (the final word on what compiles).
- The emulator reproduces the device's maths (fixed point in Firmware 3 mode, floats in Firmware 4 mode), so
  capture_preview shows what the LEDs would show
  (screens and LEDs render brightness differently, so judge dim colours on the real LEDs when it matters).
"""


def _tool(
    name: str,
    title: str,
    description: str,
    props: dict[str, Any] | None = None,
    required: list[str] | None = None,
    *,
    read_only: bool = False,
    destructive: bool = False,
    device: bool = False,
) -> dict[str, Any]:
    schema: dict[str, Any] = {"type": "object", "properties": props or {}, "additionalProperties": False}
    if required:
        schema["required"] = required
    return {
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": schema,
        "annotations": {
            "title": title,
            "readOnlyHint": read_only,
            "destructiveHint": destructive,
            "idempotentHint": read_only,
            "openWorldHint": device,
        },
    }


# The window's tabs, as web/src/app/tabs.ts lists them (a test checks they match).
TABS = ("patterns", "playlist", "palettes", "edit", "mapper", "controls", "inputs", "settings", "wifi", "videos")

_ID = {"type": "string", "description": "The pattern's id (from list_patterns)."}
_SOURCE = {"type": "string", "description": "Pixelblaze pattern code."}

TOOLS: list[dict[str, Any]] = [
    _tool(
        "get_status",
        "App status",
        "What the app is doing: the target (Emulator or a Pixelblaze, picked in the upper-left menu), the playing"
        " pattern, pixel count, map, open tab, frame rate, any pattern error, the emulator's firmware mode, speed and"
        " palette, the connected Pixelblaze (name, address, firmware, pixel count, what it plays, speed and palette)"
        " and the Pixelblazes the app knows.",
        read_only=True,
    ),
    _tool(
        "pixelblaze_guide",
        "Pixelblaze pattern guide",
        "How to write Pixelblaze patterns that work: fixed-point numbers, render functions, built-ins, controls,"
        " sound, speed. Read it once before writing pattern code.",
        read_only=True,
    ),
    _tool(
        "list_patterns",
        "List library patterns",
        "The patterns in the library: id, name, kinds (1D/2D/3D/Sound), tags, and which one is playing.",
        {
            "filter": {
                "type": "string",
                "enum": ["all", "1D", "2D", "3D", "Sound"],
                "description": "Only patterns of this kind (1D, 2D, 3D or Sound).",
            },
            "search": {"type": "string", "description": "Only names containing this (any case)."},
        },
        read_only=True,
    ),
    _tool(
        "get_pattern", "Read a pattern", "A library pattern's name, code and tags.", {"id": _ID}, ["id"], read_only=True
    ),
    _tool(
        "get_map",
        "Read the map",
        "The app's pixel map: its source (JSON points or a mapper function), point count, 2D/3D, Fill or Contain,"
        " and the pixel count.",
        read_only=True,
    ),
    _tool(
        "list_sample_maps",
        "List sample maps",
        "The sample map shapes set_map can load by key (ring, matrix, cube, sphere shells and volumes…).",
        read_only=True,
    ),
    _tool(
        "capture_preview",
        "Look at the preview",
        "A PNG picture of the target's preview as it is now: the pattern on the map (2D/3D) or as a strip. The"
        " Emulator preview, or the Pixelblaze preview (its live LEDs) when a Pixelblaze is the target (set_target)."
        " Switches to the Patterns tab first when the open tab has no preview.",
        read_only=True,
    ),
    _tool(
        "get_pixel_colors",
        "Read pixel colours",
        "The colour of each pixel in the current frame, as [r, g, b] 0..255, in pixel order: the emulator's, or"
        " the Pixelblaze's live LEDs when it is the target.",
        {"limit": {"type": "integer", "minimum": 1, "maximum": 10000, "description": "Only the first N pixels."}},
        read_only=True,
    ),
    _tool(
        "check_pattern",
        "Check pattern code",
        "Compile code and run it for a while in a scratch emulator on the current map (doesn't change what plays)."
        " Reports errors with line numbers, kinds, controls, and how bright and how lit the result is. With a"
        " Pixelblaze connected, also compiles it with that Pixelblaze's own compiler.",
        {"source": _SOURCE, "seconds": {"type": "number", "minimum": 0.1, "maximum": 60, "description": "Default 3."}},
        ["source"],
        read_only=True,
    ),
    _tool(
        "try_pattern",
        "Try code in the emulator",
        "Put code in the emulator's Edit tab and play it (not saved), so capture_preview shows it; switches the"
        " app to the Emulator. Refuses when the user has unsaved edits in the editor.",
        {"source": _SOURCE, "name": {"type": "string", "description": "A name to show while it plays."}},
        ["source"],
    ),
    _tool(
        "play_pattern",
        "Play a library pattern",
        "Play a saved pattern in the emulator (switches the app to the Emulator).",
        {"id": _ID},
        ["id"],
    ),
    _tool(
        "save_pattern",
        "Save a pattern",
        "Save code to the library: a new pattern, or, with id, replace that pattern's code and/or name."
        " Plays it in the emulator afterwards.",
        {
            "name": {"type": "string", "description": "The pattern's name."},
            "source": _SOURCE,
            "id": {"type": "string", "description": "Replace this pattern instead of adding a new one."},
        },
        ["source"],
    ),
    _tool(
        "delete_pattern",
        "Delete a pattern",
        "Delete a library pattern. Patterns the AI added go straight away; any other pattern asks the user first.",
        {"id": _ID},
        ["id"],
        destructive=True,
    ),
    _tool(
        "set_control",
        "Set a pattern control",
        "Move a control (slider, picker, toggle) of the pattern playing in the emulator. get_status lists them.",
        {
            "name": {"type": "string", "description": "The control's function name, e.g. sliderSpeed."},
            "values": {
                "type": "array",
                "items": {"type": "number"},
                "description": "Its arguments: [v] for a slider/toggle, [h, s, v] or [r, g, b] for a picker.",
            },
        },
        ["name", "values"],
    ),
    _tool(
        "set_map",
        "Set the map",
        "Replace the app's map with a source (JSON points like [[x,y,z],…] or `function (pixelCount) {…}`) or a"
        " sample from list_sample_maps, and save it. The Mapper tab offers the user an undo.",
        {
            "source": {"type": "string", "description": "Map source."},
            "sample": {"type": "string", "description": "A sample key from list_sample_maps (instead of source)."},
            "fit": {"type": "string", "enum": ["fill", "contain"], "description": "How it is scaled to 0..1."},
        },
    ),
    _tool(
        "set_pixel_count",
        "Set the pixel count",
        "The number of pixels the emulator runs.",
        {"count": {"type": "integer", "minimum": 1, "maximum": 10000}},
        ["count"],
    ),
    _tool(
        "set_preview_source",
        "Look at the emulator or the Pixelblaze",
        "Which preview capture_preview and get_pixel_colors look at: the Emulator preview, or the Pixelblaze"
        " preview (the connected Pixelblaze's live LEDs on its own map). The previews follow the target, so this"
        " also switches the app to that one, like set_target without connecting.",
        {"source": {"type": "string", "enum": ["emulator", "pixelblaze"]}},
        ["source"],
    ),
    _tool(
        "show_tab",
        "Open a tab",
        "Switch the window to a tab so the user sees it (videos is Map from videos). Each tab shows the target.",
        {"tab": {"type": "string", "enum": list(TABS)}},
        ["tab"],
    ),
    _tool(
        "set_target",
        "Work on the emulator or a Pixelblaze",
        "Pick what the app works on, as clicking a row in the upper-left menu does: the Emulator, or a Pixelblaze"
        " (connected first if needed, which disconnects another; reads it, changes nothing on it). Every tab, the"
        " header's speed and palette, and the previews the tools look at follow it. Without an address, pixelblaze"
        " means the connected one, or else the one used last.",
        {
            "target": {"type": "string", "enum": ["emulator", "pixelblaze"]},
            "address": {
                "type": "string",
                "description": "The Pixelblaze's IP address (get_status lists the ones the app knows).",
            },
        },
        ["target"],
        device=True,
    ),
    _tool(
        "connect_device",
        "Connect a Pixelblaze",
        "Connect the app to a Pixelblaze on the network by IP address (reads it; changes nothing on it) and"
        " make it the target.",
        {"address": {"type": "string", "description": "e.g. 192.168.1.50"}},
        ["address"],
        device=True,
    ),
    _tool(
        "list_device_patterns",
        "List the Pixelblaze's patterns",
        "The patterns saved on the connected Pixelblaze: id and name.",
        read_only=True,
        device=True,
    ),
    _tool(
        "play_on_device",
        "Play on the Pixelblaze",
        "Play on the connected Pixelblaze: a library pattern (id; compiled and run there, not saved) or one of its"
        " own patterns (device_pattern_id). Asks the user in the window first.",
        {
            "id": {"type": "string", "description": "A library pattern id."},
            "device_pattern_id": {"type": "string", "description": "A pattern id from list_device_patterns."},
        },
        device=True,
    ),
    _tool(
        "start_scan",
        "Start the mapping scan",
        "Play the Map from videos scan loop on the connected Pixelblaze (compiled there, not saved), as the Start"
        " scan button does, so its LEDs can be filmed; remembers what was playing for stop_scan. pixels sets the scan's"
        " pixel count first (default: the app's Map from videos count). Asks the user in the window first.",
        {"pixels": {"type": "integer", "description": "How many pixels to scan (match the Pixelblaze's count)."}},
        device=True,
    ),
    _tool(
        "stop_scan",
        "Stop the mapping scan",
        "Stop the scan loop started with start_scan (or the Start scan button): the Pixelblaze plays again what it"
        " played before.",
        {},
        device=True,
    ),
    _tool(
        "save_to_device",
        "Save to the Pixelblaze",
        "Save a library pattern among the connected Pixelblaze's patterns (updates its earlier copy), as the"
        " Patterns tab's send icon does. Asks the user in the window first.",
        {"id": _ID},
        ["id"],
        device=True,
    ),
    _tool(
        "get_device_playlist",
        "Read the Pixelblaze's playlist",
        "The connected Pixelblaze's playlist, in order: device_pattern_id, name and seconds for each entry; which"
        " entry is current; and whether its sequencer is playing the playlist.",
        read_only=True,
        device=True,
    ),
    _tool(
        "set_device_playlist",
        "Set the Pixelblaze's playlist",
        "Replace the connected Pixelblaze's playlist with these patterns (ids from list_device_patterns; save"
        " library patterns there first with save_to_device). With play true, also switch its sequencer to the"
        " playlist and start it; with play false, stop the sequencer. Asks the user in the window first.",
        {
            "entries": {
                "type": "array",
                "maxItems": 500,
                "items": {
                    "type": "object",
                    "properties": {
                        "device_pattern_id": {"type": "string"},
                        "seconds": {"type": "number", "minimum": 1, "maximum": 86400},
                    },
                    "required": ["device_pattern_id", "seconds"],
                    "additionalProperties": False,
                },
                "description": "The playlist, in order. An empty list clears it.",
            },
            "play": {"type": "boolean", "description": "Start (true) or stop (false) playing it; omit to leave as is."},
        },
        ["entries"],
        destructive=True,
        device=True,
    ),
    _tool(
        "send_map_to_device",
        "Send the map to the Pixelblaze",
        "Replace the connected Pixelblaze's map with the app's map. If the point count differs from its pixel"
        " count, set_pixel_count true also sets that. Asks the user in the window first.",
        {"set_pixel_count": {"type": "boolean", "description": "Also set the Pixelblaze's pixel count to match."}},
        destructive=True,
        device=True,
    ),
    _tool(
        "set_emulator_firmware",
        "Emulator firmware mode",
        "Run the emulator as Firmware 3 (fw3: 16.16 fixed point, as Pixelblaze 2.x and 3.x) or Firmware 4 (fw4:"
        " 32-bit floats, firmware 4's functions, Speed and Palette), as the top bar's menu does. Saved; what plays"
        " starts again in the new mode.",
        {"mode": {"type": "string", "enum": ["fw3", "fw4"]}},
        ["mode"],
    ),
    _tool(
        "set_speed_palette",
        "Set speed and palette",
        "Firmware 4's Speed and palette override for the pattern playing on the target, as the header's Speed and"
        " Palette do (kept with that pattern's controls). The emulator needs Firmware 4 mode; a Pixelblaze needs"
        " firmware 4 and asks the user in the window first.",
        {
            "speed": {"type": "number", "minimum": 0.2, "maximum": 5, "description": "0.2 to 5; 1 is normal."},
            "palette": {
                "type": ["string", "integer"],
                "description": 'A palette id or name from list_palettes, "cycle" (through the enabled ones) or "off"'
                " (the pattern's own colours).",
            },
        },
        device=True,
    ),
    _tool(
        "list_palettes",
        "List palettes",
        "The target's palettes (the Palettes tab): firmware 4's eleven built-ins and the user's own (ids 1000 and"
        " up), whether each is enabled (only enabled ones are offered and cycled), and the playing pattern's speed and"
        " palette.",
        read_only=True,
        device=True,
    ),
    _tool(
        "get_device_settings",
        "Read the Pixelblaze's settings",
        "All settings the connected Pixelblaze reports (name, LEDs, sequencer, sync, auto-off…), which of them can be"
        " changed, and which need a restart.",
        read_only=True,
        device=True,
    ),
    _tool(
        "set_device_settings",
        "Change the Pixelblaze's settings",
        "Change settings on the connected Pixelblaze, saved on it (keys as get_device_settings lists them). Always"
        " asks the user in the window first.",
        {"values": {"type": "object", "description": 'Settings to change, e.g. {"brightness": 0.5}.'}},
        ["values"],
        destructive=True,
        device=True,
    ),
    _tool(
        "set_device_wifi",
        "Switch the Pixelblaze's WiFi",
        "Make the Pixelblaze join a network (CLIENT), run its own (AP), or forget its WiFi (SETUP). It leaves this"
        " network at once. Always asks the user, who types the password in the window (never pass one).",
        {
            "mode": {"type": "string", "enum": ["CLIENT", "AP", "SETUP"]},
            "ssid": {"type": "string", "description": "The network to join or create (not for SETUP)."},
        },
        ["mode"],
        destructive=True,
        device=True,
    ),
    _tool(
        "device_firmware",
        "Check or update the Pixelblaze's firmware",
        "check: ask the Pixelblaze's own updater whether new firmware exists. update: install it (it downloads it"
        " itself and restarts; always asks the user first).",
        {"action": {"type": "string", "enum": ["check", "update"]}},
        ["action"],
        destructive=True,
        device=True,
    ),
]

_DEVICE_WRITES = {
    "play_on_device",
    "start_scan",
    "stop_scan",
    "save_to_device",
    "send_map_to_device",
    "set_speed_palette",
    "set_device_playlist",
    "delete_pattern",
    "set_device_settings",
    "set_device_wifi",
    "device_firmware",
}


def timeout_for(name: str) -> float:
    """Seconds to wait for the page: long for tools that wait for the user's OK or a device."""
    if name in _DEVICE_WRITES:
        return 300.0
    if name in (
        "check_pattern",
        "connect_device",
        "set_target",
        "list_device_patterns",
        "get_device_playlist",
        "list_palettes",
    ):
        return 90.0
    return 30.0
