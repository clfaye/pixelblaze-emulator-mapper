"""End-to-end UI test of the real window (also works on the packaged exe).

Drives the page through JavaScript: set the pixel count, import every clip from a folder, build the
map, accept the "Use N pixels" suggestion if offered, show coverage. Each step is checked; the
result is a JSON report and an exit code (0 = all passed), then the window closes.

    pixelblaze-emulator-mapper --ui-test CLIPS_DIR --ui-test-pixels 700 --ui-test-report report.json --data-dir TMP

With ``--ui-test-device ADDRESS`` it also drives a real Pixelblaze: connect, play the scan pattern
(compiled by the device's own compiler in the app's sandbox), switch back, set the trimmed pixel count,
send the map, and checks each step on the device itself. Afterwards the device's pixel count is put back.

Use a throwaway ``--data-dir`` so the test doesn't change your saved patterns and map.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

log = logging.getLogger(__name__)


class _Window(Protocol):
    def evaluate_js(self, script: str) -> Any: ...
    def destroy(self) -> None: ...


def _wait(cond: Callable[[], Any], timeout: float, step: float = 0.25) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(step)
    return False


def _row(box: str, name: str) -> str:
    """JavaScript for the Patterns tab's row (firmware 4 layout: .pt-row with a .pt-title) whose name starts so."""
    return (
        f"[...document.querySelectorAll('#{box} .pt-row')]"
        f".find(r => r.querySelector('.pt-title').textContent.startsWith({json.dumps(name)}))"
    )


def _click_icon(row: str, label_start: str) -> str:
    """JavaScript clicking a row's icon button by the start of its label (aria-label, as screen readers read it)."""
    return (
        f"[...{row}.querySelectorAll('button')]"
        f".find(b => (b.getAttribute('aria-label') || '').startsWith({json.dumps(label_start)})).click()"
    )


def _pick_target(js: Callable[[str], Any], target: str) -> None:
    """Pick the Emulator or the connected Pixelblaze in the upper-left menu."""
    if target == "emulator":
        js("document.querySelector('#targetMenu .target[data-target=emulator]').click()")
    else:
        js("document.querySelector('#devRows .devrow.connected button.target').click()")


def _library_and_map_round_trip(
    js: Callable[[str], Any], pb: Any, check: Callable[..., None], info: dict[str, Any]
) -> None:
    """Patterns both ways between the library and the device, and the device's map into the Mapper.

    Only touches a pattern the test creates itself on the device (and deletes it again).
    """
    js("document.querySelector('[data-tab=patterns]').click()")
    _pick_target(js, "pixelblaze")
    check(
        "device patterns listed",
        _wait(lambda: js("document.querySelectorAll('#devPatternList .pt-row').length") > 0, 20),
        js("document.querySelectorAll('#devPatternList .pt-row').length"),
    )
    lib_before = js("document.querySelectorAll('#patternList .pt-row').length")
    # The first device pattern not in the library yet: its "Copy … to your library" icon.
    js(
        "[...document.querySelectorAll('#devPatternList .pt-row button')]"
        ".find(b => !b.disabled && /^Copy .* to your library/.test(b.getAttribute('aria-label') || ''))?.click()"
    )
    check(
        "device pattern copied to the library",
        _wait(lambda: js("document.querySelectorAll('#patternList .pt-row').length") == lib_before + 1, 20),
        js("document.getElementById('devPatternsMsg').textContent"),
    )

    # A new library pattern, saved on the device with its row's send icon (Patterns tab, on the Emulator).
    _pick_target(js, "emulator")
    name = f"Mapper UI test {int(time.time())}"
    source = "export function render(index) { hsv(index / pixelCount, 1, 0.3) }"
    js("document.getElementById('newPattern').click()")
    js(f"ace.edit(document.getElementById('code')).setValue({json.dumps(source)}, -1)")
    js(f"document.getElementById('patternName').value = {json.dumps(name)}")
    js("document.getElementById('saveBtn').click()")
    js("document.querySelector('[data-tab=patterns]').click()")
    device_before = len(pb.programs())
    row = _row("patternList", name)
    _wait(lambda: js(f"!!{row}"), 10)
    js(_click_icon(row, f"Save {name} on "))
    saved = _wait(lambda: len(pb.programs()) == device_before + 1, 30, 1.0)
    pid = next((i for i, n in pb.programs() if n == name), None)
    check(
        "library pattern saved on the device",
        saved and pid is not None,
        js(f"{row}?.querySelector('.pt-note')?.textContent"),
    )
    if pid:
        check("saved source matches", pb.pattern(pid).source == source)
        check(
            "library shows it as on the Pixelblaze",
            _wait(lambda: "on Pixelblaze" in (js(f"{row}.textContent") or ""), 10),
        )
        _pick_target(js, "pixelblaze")
        drow = _row("devPatternList", name)
        _wait(lambda: js(f"!!{drow}"), 10)
        js(_click_icon(drow, f"Delete {name}"))
        js(f"[...{drow}.querySelectorAll('button')].find(b => b.textContent === 'Delete').click()")
        check("test pattern deleted from the device", _wait(lambda: all(i != pid for i, _ in pb.programs()), 15, 1.0))
        info["device_pattern_test"] = name

    # The device's map into this app's Mapper.
    js("document.querySelector('[data-tab=mapper]').click()")
    js("ace.edit(document.getElementById('mapText')).setValue('', -1)")
    # On the Pixelblaze, the Mapper shows its map editor; "Send to the emulator" copies that into the emulator's.
    _wait(lambda: js("!document.getElementById('mapFromDev').disabled"), 20)
    js("document.getElementById('mapFromDev').click()")
    got = _wait(lambda: "emulator now has" in (js("document.getElementById('mapXferMsg').textContent") or ""), 20)
    entries = js("JSON.parse(ace.edit(document.getElementById('mapText')).getValue()).length") if got else 0
    check(
        "device map loaded into the Mapper",
        got and entries == len(decode_points(pb)),
        [js("document.getElementById('mapXferMsg').textContent"), entries],
    )


def decode_points(pb: Any) -> list[Any]:
    from pbmapper.device.protocol import decode_map

    blob = pb.map_blob()
    return decode_map(blob) if blob else []


def run_ui_test(
    window: _Window, pixels: int | None = None, report: Path | None = None, device: str | None = None
) -> int:
    js = window.evaluate_js
    checks: list[dict[str, Any]] = []
    info: dict[str, Any] = {}

    def check(name: str, ok: bool, detail: Any = None) -> None:
        checks.append({"check": name, "ok": bool(ok), "detail": detail})
        log.info("ui-test %s: %s %s", "PASS" if ok else "FAIL", name, detail if detail is not None else "")

    try:
        check("scan card shown", _wait(lambda: js("!document.getElementById('scanCard').hidden"), 15))
        if pixels:
            js(
                f"(() => {{ const e = document.getElementById('setPixels'); e.value = '{int(pixels)}'; e.dispatchEvent(new Event('change')) }})()"
            )
        js("document.querySelector('[data-tab=mapper]').click()")
        info["pixels"] = int(js("document.getElementById('setPixels').value"))

        pb = None
        if device:
            from pbmapper.device import Pixelblaze

            pb = Pixelblaze(device)
            before = pb.info()
            info["device_before"] = before.as_dict()
            js(f"document.getElementById('devAddress').value = {json.dumps(device)}")
            js("document.getElementById('devConnect').click()")
            check(
                "device connected",
                _wait(lambda: js("document.getElementById('devStatus').classList.contains('ok')"), 15),
                js("document.getElementById('devStatus').textContent"),
            )
            js("document.getElementById('devScanStart').click()")
            _wait(
                lambda: (
                    "Film it" in (js("document.getElementById('devScanMsg').textContent") or "")
                    or "match them" in (js("document.getElementById('devScanMsg').textContent") or "")
                ),
                60,
            )
            playing = pb.info()
            scan_msg = js("document.getElementById('devScanMsg').textContent") or ""
            # Firmware 2.x reports no pattern names: there, the app saying it plays and the id changing must do.
            check(
                "scan pattern plays on the device",
                (playing.active_program_name or "").startswith("Mapper scan")
                or (
                    playing.active_program_name is None
                    and "laying" in scan_msg
                    and playing.active_program_id != before.active_program_id
                ),
                [scan_msg, playing.active_program_name, playing.active_program_id],
            )
            js("document.getElementById('devScanStop').click()")
            _wait(lambda: "Back to" in (js("document.getElementById('devScanMsg').textContent") or ""), 15)
            # (Firmware 2.x reports the switch a moment later.)
            back = _wait(lambda: pb.info().active_program_id == before.active_program_id, 10, 1.0)
            after = pb.info().active_program_id
            check(
                "stop restores the previous pattern",
                back,
                [js("document.getElementById('devScanMsg').textContent"), before.active_program_id, after],
            )

        js("document.getElementById('scanImport').click()")
        done = _wait(
            lambda: js(
                "(() => { const c = document.querySelectorAll('.clip'); return c.length > 0 && "
                "document.querySelectorAll('.clip .msg.ok, .clip .msg.err').length === c.length })()"
            ),
            600,
            0.5,
        )
        clips = (
            js(
                "[...document.querySelectorAll('.clip')].map(c => ({name: c.querySelector('.name').textContent, "
                "msg: c.querySelector('.msg').textContent, ok: c.querySelector('.msg').classList.contains('ok')}))"
            )
            or []
        )
        info["clips"] = clips
        check("all clips decoded", bool(done and clips and all(c["ok"] for c in clips)), f"{len(clips)} clips")
        check("thumbnails shown", js("document.querySelectorAll('.clip img').length") == len(clips))

        js("document.getElementById('scanBuild').click()")
        _wait(lambda: js("!document.getElementById('scanBuild').disabled"), 300, 0.5)
        summary = js("document.getElementById('scanSummary').innerText") or ""
        info["summary"] = summary
        check("map built", "map built" in summary, summary.splitlines()[:2])
        check("report counts the LEDs", "found by two or more clips" in summary, summary.splitlines()[:3])
        check("built map preview shows it", js("!document.getElementById('scanPrevBox').hidden"))
        map_before = js("ace.edit(document.getElementById('mapText')).getValue()")

        trimmed = False
        if js("!!document.getElementById('scanTrim')"):
            js("document.getElementById('scanTrim').click()")
            time.sleep(1.0)
            trimmed = True
        # A built map goes to the emulator only when asked (Send map to the emulator), not by itself.
        check(
            "map not sent to the emulator by itself",
            js("ace.edit(document.getElementById('mapText')).getValue()") == map_before,
        )
        js("document.getElementById('scanSendEmu').click()")
        time.sleep(1.0)
        map_status = js("document.getElementById('mapStatus').textContent") or ""
        check(
            "map sent to the emulator",
            js("ace.edit(document.getElementById('mapText')).getValue()") != map_before
            and ("mapped and live" in map_status or "map is what the emulator will start up with" in map_status),
            map_status,
        )
        if trimmed:
            count = int(js("document.getElementById('setPixels').value"))
            entries = js("JSON.parse(ace.edit(document.getElementById('mapText')).getValue()).length")
            info["trimmed_to"] = count
            check(
                "trim sets pixel count and map size",
                count == entries and count < info["pixels"],
                f"{count} / {entries}",
            )
            if pb:
                check(
                    "trim sets the device's pixel count",
                    _wait(lambda: pb.info().pixel_count == count, 10, 1.0),
                )

        if pb:
            js("document.getElementById('devSendMap').click()")
            _wait(lambda: "now has" in (js("document.getElementById('scanMapCopied').textContent") or ""), 30)
            from pbmapper.device.protocol import decode_map

            blob = pb.map_blob()
            n_points = len(decode_map(blob)) if blob else 0
            check(
                "map installed on the device",
                n_points == int(js("document.getElementById('setPixels').value")),
                [js("document.getElementById('scanMapCopied').textContent"), n_points],
            )

        if pb:
            _library_and_map_round_trip(js, pb, check, info)

        playing = js("document.getElementById('nowName').textContent")
        js("document.getElementById('scanCoverage').click()")
        check(
            "coverage shows in the built map preview",
            _wait(
                lambda: js(
                    "document.querySelector('#scanPrevModes button[data-show=\"coverage\"]').classList.contains('primary')"
                ),
                5,
            ),
        )
        check("coverage leaves the emulator alone", js("document.getElementById('nowName').textContent") == playing)
    except Exception as e:  # report it as a failed check
        log.exception("ui-test crashed")
        check("no errors", False, repr(e))
    finally:
        if device and "device_before" in info:
            from pbmapper.device import Pixelblaze

            Pixelblaze(device).set_pixel_count(info["device_before"]["pixelCount"])
        ok = all(c["ok"] for c in checks)
        if report:
            report.write_text(json.dumps({"ok": ok, "checks": checks, "info": info}, indent=2), encoding="utf-8")
        window.destroy()
    return 0 if ok else 1
