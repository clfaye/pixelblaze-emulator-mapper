"""The Pixelblaze's network protocol: the pure parts (no sockets), so they can be tested alone.

References (both MIT/ISC-licensed open source, read for the protocol; no code copied):
zranger1/pixelblaze-client (``pixelblaze.py``) and jon-whiteroomsoftware/PXLBLZ-IDE (its Chrome
helper and ``PixelblazeConnection.ts``). Behavior was checked against a Pixelblaze 3 (firmware 3.70).

- Websocket on port 81. JSON text messages for settings and commands; binary messages
  ``[type, flags, body...]`` for bulk data, split into bodies of at most 1024 bytes
  (the size the older Pixelblazes' own pages use; newer ones take it too).
- A pattern runs from *bytecode* made by the compiler embedded in the device's own web page; the
  app fetches that page, pulls the compiler out (``compiler_env``) and runs it in a sandbox.
- A pixel map is stored as normalized 16-bit coordinates (``encode_map``), plus its source text
  so the device's own Mapper tab shows it.
"""

from __future__ import annotations

import gzip
import secrets
import struct
import zlib
from collections.abc import Sequence

# Binary message types (byte 0 of a binary websocket message).
PUT_SOURCE_CODE = 1
PUT_BYTE_CODE = 3
PREVIEW_FRAME = 5
GET_PROGRAM_LIST = 7
PUT_PIXEL_MAP = 8

# Flags (byte 1): a payload is split into first, middle..., last frames; a single frame is first|last.
FIRST, MIDDLE, LAST = 1, 2, 4
FRAME_BODY_MAX = 1024
FRAME_BODY_MAX_FW4 = 6144  # firmware 4's page sends pieces this size, each acknowledged

BEACON_PORT = 1889
BEACON, TIME_SYNC = 42, 43

# Program ids: 17 characters from the firmware's unambiguous alphabet.
_ID_CHARS = "23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz"
SCAN_PROGRAM_PREFIX = "pbm"  # ids this app mints start with this


def frames(msg_type: int, payload: bytes, body_max: int = FRAME_BODY_MAX) -> list[bytes]:
    """Split a payload into binary websocket frames ``[type, flags, body]``."""
    count = max(1, -(-len(payload) // body_max))
    out = []
    for i in range(count):
        flags = (FIRST if i == 0 else 0) | (LAST if i == count - 1 else 0) | (MIDDLE if 0 < i < count - 1 else 0)
        out.append(bytes([msg_type, flags]) + payload[i * body_max : (i + 1) * body_max])
    return out


def crc32(data: bytes) -> int:
    """The checksum the firmware checks a pushed program against (standard CRC-32)."""
    return zlib.crc32(data) & 0xFFFFFFFF


def make_program_id(prefix: str = SCAN_PROGRAM_PREFIX) -> str:
    return prefix + "".join(secrets.choice(_ID_CHARS) for _ in range(17 - len(prefix)))


def bytecode_is_well_formed(code: bytes) -> bool:
    """Header check: 8 bytes, then opcode and export sections of the declared sizes."""
    if len(code) < 8:
        return False
    opcode_bytes, export_bytes = struct.unpack_from("<II", code)
    return bool(8 + opcode_bytes + export_bytes == len(code))


def native_code_is_well_formed(code: bytes) -> bool:
    """Firmware 4 native code, as its compiler makes it (seen on 4.0): "B", a byte 0x50 plus two flag bits ("P" in
    converted patterns, "S" from the page's compiler), "M1", then little-endian words, the fourth being the total
    length. A sanity check against damage on the way; the device checks more."""
    return (
        len(code) >= 16
        and code[0] == 0x42
        and code[1] & 0xFC == 0x50
        and code[2:4] == b"M1"
        and struct.unpack_from("<I", code, 12)[0] == len(code)
    )


def decode_program_list(payload: bytes) -> list[tuple[str, str]]:
    """The reassembled program list: one ``id<TAB>name`` per line."""
    out = []
    for line in payload.decode("utf-8", errors="replace").split("\n"):
        if "\t" in line:
            pid, name = line.split("\t", 1)
            out.append((pid, name.strip()))
    return out


# -- pixel maps ------------------------------------------------------------------------------


def normalize_map(points: Sequence[Sequence[float]], mode: str = "fill") -> list[list[int]]:
    """Map coordinates to the device's 0..65535 per axis, exactly as its Mapper does.

    Fill stretches each axis over its own extent; Contain scales every axis by the largest extent
    and centers the shorter ones (so the shape keeps its proportions). A flat axis sits at the middle.
    """
    if not points:
        raise ValueError("empty map")
    dims = len(points[0])
    if dims not in (1, 2, 3) or any(len(p) != dims for p in points):
        raise ValueError("every point needs the same number (1 to 3) of coordinates")
    lo = [min(p[d] for p in points) for d in range(dims)]
    span = [max(p[d] for p in points) - lo[d] for d in range(dims)]
    big = max(span)
    out = []
    for p in points:
        row = []
        for d in range(dims):
            v = p[d] - lo[d]
            if mode == "contain":
                frac = (v - span[d] / 2) / big + 0.5 if big > 0 else 0.5
            else:
                frac = v / span[d] if span[d] > 0 else 0.5
            row.append(min(65535, max(0, round(frac * 65535))))
        out.append(row)
    return out


def encode_map(points: Sequence[Sequence[float]], mode: str = "fill") -> bytes:
    """The ``pixelmap.dat`` blob: header (format 2, dimensions, body size) then uint16 coordinates."""
    norm = normalize_map(points, mode)
    dims = len(norm[0])
    body = struct.pack(f"<{len(norm) * dims}H", *(v for row in norm for v in row))
    return struct.pack("<III", 2, dims, len(body)) + body


def encode_map_v1(points: Sequence[Sequence[float]]) -> bytes:
    """The older map format (firmware 2.x), as its own Mapper makes it: header (format 1, dimensions, body size)
    then one byte (0..255) per coordinate. Each axis is stretched over its own extent (Fill: 2.x has no Contain);
    a flat axis is 0."""
    if not points:
        raise ValueError("empty map")
    dims = len(points[0])
    if dims not in (1, 2, 3) or any(len(p) != dims for p in points):
        raise ValueError("every point needs the same number (1 to 3) of coordinates")
    lo = [min(p[d] for p in points) for d in range(dims)]
    span = [(max(p[d] for p in points) - lo[d]) or 1 for d in range(dims)]
    body = bytes(min(255, max(0, round(255 * (p[d] - lo[d]) / span[d]))) for p in points for d in range(dims))
    return struct.pack("<III", 1, dims, len(body)) + body


def decode_map(blob: bytes) -> list[list[int]]:
    """Inverse of :func:`encode_map` (for checking what the device holds), as 0..65535 per axis; the older format
    (0..255, firmware 2.x) is scaled up to the same range."""
    version, dims, size = struct.unpack_from("<III", blob)
    if version not in (1, 2) or dims not in (1, 2, 3):
        raise ValueError(f"unsupported map format {version}/{dims}")
    if version == 1:
        vals: tuple[int, ...] = tuple(v * 257 for v in blob[12 : 12 + size])  # 255 * 257 = 65535
    else:
        vals = struct.unpack_from(f"<{size // 2}H", blob, 12)
    return [list(vals[i : i + dims]) for i in range(0, len(vals), dims)]


# -- the device's compiler -------------------------------------------------------------------


class CompilerNotFound(RuntimeError):
    """The device's web page didn't contain the compiler where expected (unsupported firmware)."""


def _between(text: str, start: str, end: str) -> str:
    i = text.find(start)
    if i < 0:
        return ""
    j = text.find(end, i)
    return text[i:j] if j >= 0 else ""


def _compiler_script(page: str) -> str:
    rest = page
    while (i := rest.find("<script>")) >= 0:
        after = rest[i + len("<script>") :]
        j = after.find("</script>")
        script = after if j < 0 else after[:j]
        if "window.compile" in script:
            return script
        rest = "" if j < 0 else after[j + len("</script>") :]
    return ""


def compiler_env(page_gz_or_text: bytes | str) -> str:
    """JavaScript that defines ``compilePattern(src)`` using the compiler from the device's web page.

    Works for firmware 3.5 and later, and for 2.x, whose page writes its constants plainly and has no hardware
    variable (it only runs on the ESP8266). The returned code must only be run in a sandbox: it is the device's
    code, run as-is.
    """
    if isinstance(page_gz_or_text, bytes):
        raw = gzip.decompress(page_gz_or_text) if page_gz_or_text[:2] == b"\x1f\x8b" else page_gz_or_text
        page = raw.decode("utf-8-sig", errors="replace")
    else:
        page = page_gz_or_text
    fw4 = _between(page, '<script id="compiler">', "</script>")
    if fw4:
        # Firmware 4: the compiler is one self-contained script that defines window.compile(source).
        return "\n".join([fw4[len('<script id="compiler">') :] + ";", COMPILE_WRAPPER_FW4])
    parts = {
        "hardwareVariant": _between(page, "hardwareVariant=", ",varWatcherPoller"),
        "extendedOperators": _between(page, "extendedOperators={", ",lastErrorMarkers="),
        "constants": _between(page, '"ESP8266"===hardwareVariant&&', ",[])"),
        "compiler": _compiler_script(page),
    }
    if not parts["hardwareVariant"] and not parts["constants"]:
        # Firmware 2.x: "extendedOperators={...},constants={...},lastErrorMarkers=" and nothing else to pick.
        plain = _between(page, ",constants={", ",lastErrorMarkers=")
        if plain:
            parts["hardwareVariant"] = 'hardwareVariant="ESP8266"'
            parts["constants"] = plain[1:]
            parts["extendedOperators"] = _between(page, "extendedOperators={", ",constants={")
    missing = [k for k, v in parts.items() if not v]
    if missing:
        raise CompilerNotFound(
            "Couldn't find the pattern compiler in the Pixelblaze's web page "
            f"(missing {', '.join(missing)}). This works with firmware 2.x, and firmware 3.5 or later; updating the "
            "Pixelblaze's firmware may help. You can still copy the scan pattern in by hand."
        )
    return "\n".join(
        [
            'var predefinedGlobals = ["pixelCount"];',
            "var " + parts["hardwareVariant"] + ";",
            "var constants; " + parts["constants"] + ";",
            parts["extendedOperators"] + ";",
            parts["compiler"] + ";",
            COMPILE_WRAPPER,
        ]
    )


# Defines compilePattern(src) -> {ok, bytecode | error} using the device compiler's window.compile.
COMPILE_WRAPPER = """
var compilePattern = function (src) {
  var program;
  try {
    program = window.compile(src, { predefinedGlobals: predefinedGlobals, extendedOperators: extendedOperators, constants: constants });
  } catch (ex) {
    return { ok: false, error: String(ex && ex.description ? ex.description : ex) };
  }
  var exports = Object.keys(program.exports).reduce(function (r, k) { return r.concat(program.exports[k]); }, []);
  var size = 0;
  exports.forEach(function (e) { size += 4 + e.name.length + 1; });
  var buf = new DataView(new ArrayBuffer(8 + 4 * program.compiled.length + size));
  var o = 0;
  buf.setUint32(o, 4 * program.compiled.length, true); o += 4;
  buf.setUint32(o, size, true); o += 4;
  program.compiled.forEach(function (op) { buf.setInt32(o, op, true); o += 4; });
  exports.forEach(function (e) {
    buf.setUint32(o, e.address, true); o += 4;
    for (var k = 0; k < e.name.length; k++) buf.setUint8(o++, e.name.charCodeAt(k));
    buf.setUint8(o++, 0);
  });
  return { ok: true, bytecode: Array.from(new Uint8Array(buf.buffer)) };
};
"""


# Firmware 4: window.compile(src) -> {program: {bytes, exports, lines, ...}} or {error: {message, line, column}}.
COMPILE_WRAPPER_FW4 = """
var compilePattern = function (src) {
  var r;
  try {
    r = window.compile(src);
  } catch (ex) {
    return { ok: false, error: String(ex && ex.message ? ex.message : ex) };
  }
  if (!r || !r.program) {
    var e = (r && r.error) || {};
    return { ok: false, error: (e.message || 'compile failed') + (e.line ? ' (line ' + e.line + ')' : '') };
  }
  return { ok: true, bytecode: Array.from(r.program.bytes) };
};
"""


# -- discovery --------------------------------------------------------------------------------


def beacon_packet(my_ip: str, now_ms: int) -> bytes:
    """A discovery probe: every Pixelblaze that hears it answers with a time-sync packet."""
    a, b, c, d = (int(x) for x in my_ip.split("."))
    return struct.pack("<I", BEACON) + bytes([a, b, c, d]) + struct.pack("<I", now_ms & 0xFFFFFFFF)


def parse_discovery(packet: bytes) -> int | None:
    """The packet type if it is a Pixelblaze beacon or time-sync packet, else None."""
    if len(packet) < 12:
        return None
    (kind,) = struct.unpack_from("<I", packet)
    return kind if kind in (BEACON, TIME_SYNC) else None
