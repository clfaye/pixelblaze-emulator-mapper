"""Saved patterns on a Pixelblaze: the "PBP" file format, and the LZString compression it uses.

A PBP is a 36-byte header (nine little-endian uint32: version, then offset and length of the name,
preview JPEG, bytecode and source) followed by those four parts. The source is the JSON text
``{"main": "<pattern code>"}`` compressed with LZString's ``compressToUint8Array``, the encoding the
device's web page uses. Layout learned from pixelblaze-client (MIT); the code here is our own.

LZString (by pieroxy, MIT) is a small LZW-style text compressor; this is an implementation of its
published algorithm working on UTF-16 code units, exactly as the JavaScript library does.
"""

from __future__ import annotations

import json
import struct
from collections.abc import Callable
from dataclasses import dataclass

HEADER = struct.Struct("<9I")
VERSION = 2
VERSION_FW4 = 3  # firmware 4 keeps native code in the same layout, under /x/ instead of /p/


# -- LZString -------------------------------------------------------------------------------------


def _utf16_units(text: str) -> list[str]:
    raw = text.encode("utf-16-le", "surrogatepass")
    return [chr(u) for u in struct.unpack(f"<{len(raw) // 2}H", raw)]


def _from_utf16_units(units: str) -> str:
    raw = struct.pack(f"<{len(units)}H", *(ord(c) for c in units))
    return raw.decode("utf-16-le", "surrogatepass")


def _compress(text: str, bits_per_char: int, char_of: Callable[[int], str]) -> str:
    dictionary: dict[str, int] = {}
    to_create: set[str] = set()
    w = ""
    enlarge_in, dict_size, num_bits = 2, 3, 2
    out: list[str] = []
    val, pos = 0, 0

    def write(bits: int, value: int) -> None:
        nonlocal val, pos
        for _ in range(bits):
            val = (val << 1) | (value & 1)
            value >>= 1
            if pos == bits_per_char - 1:
                out.append(char_of(val))
                val, pos = 0, 0
            else:
                pos += 1

    def emit(word: str) -> None:
        nonlocal enlarge_in, num_bits
        if word in to_create:
            code = ord(word[0])
            if code < 256:
                write(num_bits, 0)
                write(8, code)
            else:
                write(num_bits, 1)
                write(16, code)
            enlarge_in -= 1
            if enlarge_in == 0:
                enlarge_in, num_bits = 1 << num_bits, num_bits + 1
            to_create.discard(word)
        else:
            write(num_bits, dictionary[word])
        enlarge_in -= 1
        if enlarge_in == 0:
            enlarge_in, num_bits = 1 << num_bits, num_bits + 1

    for c in _utf16_units(text):
        if c not in dictionary:
            dictionary[c] = dict_size
            dict_size += 1
            to_create.add(c)
        wc = w + c
        if wc in dictionary:
            w = wc
        else:
            emit(w)
            dictionary[wc] = dict_size
            dict_size += 1
            w = c
    if w:
        emit(w)
    write(num_bits, 2)  # end of stream
    while True:  # flush the last partial character
        val <<= 1
        if pos == bits_per_char - 1:
            out.append(char_of(val))
            break
        pos += 1
    return "".join(out)


def _decompress(length: int, reset: int, next_value: Callable[[int], int]) -> str | None:
    dictionary: dict[int, str] = {0: "\x00", 1: "\x01", 2: "\x02"}
    enlarge_in, dict_size, num_bits = 4, 4, 3
    val, position, index = next_value(0), reset, 1

    def read(bits: int) -> int:
        nonlocal val, position, index
        out, power = 0, 1
        for _ in range(bits):
            bit = val & position
            position >>= 1
            if position == 0:
                position = reset
                val = next_value(index)
                index += 1
            if bit:
                out |= power
            power <<= 1
        return out

    first = read(2)
    if first == 2:
        return ""
    c = chr(read(8 if first == 0 else 16))
    dictionary[3] = c
    w = c
    result = [c]
    while True:
        if index > length:
            return ""
        code = read(num_bits)
        if code in (0, 1):
            dictionary[dict_size] = chr(read(8 if code == 0 else 16))
            code = dict_size
            dict_size += 1
            enlarge_in -= 1
        elif code == 2:
            return "".join(result)
        if enlarge_in == 0:
            enlarge_in, num_bits = 1 << num_bits, num_bits + 1
        if code in dictionary:
            entry = dictionary[code]
        elif code == dict_size:
            entry = w + w[0]
        else:
            return None
        result.append(entry)
        dictionary[dict_size] = w + entry[0]
        dict_size += 1
        enlarge_in -= 1
        w = entry
        if enlarge_in == 0:
            enlarge_in, num_bits = 1 << num_bits, num_bits + 1


def lz_compress_to_bytes(text: str) -> bytes:
    """LZString.compressToUint8Array: 16-bit characters, big-endian byte pairs."""
    packed = _compress(text, 16, chr)
    return b"".join(struct.pack(">H", ord(ch)) for ch in packed)


def lz_decompress_from_bytes(data: bytes) -> str:
    """LZString.decompressFromUint8Array."""
    if not data:
        return ""
    chars = [(data[i] << 8) | (data[i + 1] if i + 1 < len(data) else 0) for i in range(0, len(data), 2)]
    units = _decompress(len(chars), 32768, lambda i: chars[i] if i < len(chars) else 0)
    if units is None:
        raise ValueError("compressed pattern source is damaged")
    return _from_utf16_units(units)


# -- PBP ----------------------------------------------------------------------------------------


@dataclass(frozen=True)
class SavedPattern:
    id: str
    name: str
    source: str
    preview_jpeg: bytes
    bytecode: bytes  # firmware 2.x/3.x: bytecode; firmware 4: native code
    version: int = VERSION  # 2: firmware 2.x/3.x; 3: firmware 4


def decode_pbp(pattern_id: str, blob: bytes) -> SavedPattern:
    if len(blob) < HEADER.size:
        raise ValueError("saved pattern file is too short")
    version, name_o, name_n, jpg_o, jpg_n, code_o, code_n, src_o, src_n = HEADER.unpack_from(blob)
    if max(name_o + name_n, jpg_o + jpg_n, code_o + code_n, src_o + src_n) > len(blob):
        raise ValueError("saved pattern file is truncated")
    name = blob[name_o : name_o + name_n].decode("utf-8", errors="replace")
    source_json = lz_decompress_from_bytes(blob[src_o : src_o + src_n]) if src_n else ""
    try:
        source = str(json.loads(source_json)["main"]) if source_json else ""
    except (ValueError, KeyError, TypeError):
        source = source_json  # some tools store plain source
    return SavedPattern(pattern_id, name, source, blob[jpg_o : jpg_o + jpg_n], blob[code_o : code_o + code_n], version)


def encode_pbp(name: str, source: str, preview_jpeg: bytes, bytecode: bytes, version: int = VERSION) -> bytes:
    """A saved-pattern file. ``version`` 2 for firmware 2.x/3.x (bytecode), 3 for firmware 4 (native code); the
    layout is the same."""
    parts = [
        name.encode("utf-8"),
        preview_jpeg,
        bytecode,
        lz_compress_to_bytes(json.dumps({"main": source}, separators=(",", ":"))),
    ]
    offsets: list[int] = []
    at = HEADER.size
    for part in parts:
        offsets += [at, len(part)]
        at += len(part)
    return HEADER.pack(version, *offsets) + b"".join(parts)
