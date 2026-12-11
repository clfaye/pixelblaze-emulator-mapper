# Open Stage Control: a controller for a pattern's sliders, toggles and triggers

`pixelblaze-controls.json` is an [Open Stage Control](https://openstagecontrol.ammd.net/) session: four faders,
two toggles and two trigger buttons that send Pixelblaze firmware 4's OSC addresses:

| Control | Address | Sends |
|---|---|---|
| Slider 1 to 4 | `/slider/0/set` to `/slider/3/set` | a float 0 to 1 |
| Toggle 1, 2 | `/toggle/0/set`, `/toggle/1/set` | 1 on, 0 off |
| Trigger 1, 2 | `/trigger/0`, `/trigger/1` | 1 on press (0 on release, which firmware 4 ignores) |

The pattern's controls count from 0 in the order it exports them. The built-in pattern
"Input test - Controls (OSC, DMX, remote)" has all eight, so every widget shows on the LEDs.

## Use it

1. Start Open Stage Control. In its launcher set **send** to where the messages go, as `address:port`:
   - the emulator on this PC: `127.0.0.1:8000`, with *Listen for OSC from other devices* ticked on the Input
     emulator tab's OSC section (port 8000 there);
   - a firmware 4 Pixelblaze: its IP address and the OSC port set on its Controls tab, OSC section.
2. Start the server, then **Load** this session (the menu at the top left of its window).
3. To use a phone or tablet, open the address Open Stage Control shows (http://<this PC>:8080) in its browser.
   If port 8080 is taken on this PC (its log says "Could not setup http server"), set another in the launcher's
   **port**, or start it as `open-stage-control --send 127.0.0.1:8000 --load pixelblaze-controls.json --port 8091`.

Tried with Open Stage Control 1.31.2 on Windows against the emulator (2026-12-10): every fader, toggle and trigger
arrived and moved "Input test - Controls (OSC, DMX, remote)".

Each message shows in the Input emulator's log as "OSC (network)".
