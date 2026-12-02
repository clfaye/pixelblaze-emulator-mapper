"""Saved-pattern files (PBP) and the LZString compression inside them."""

import json
import struct

from hypothesis import given, settings
from hypothesis import strategies as st

from pbmapper.device.pbp import decode_pbp, encode_pbp, lz_compress_to_bytes, lz_decompress_from_bytes

# Output of the JavaScript library: LZString.compressToUint8Array(text), lz-string 1.5.0.
JS_VECTORS = [
    ("hello hello hello", "0585303660f6004a13729000"),
    (
        '{"main":"export function render(index) { hsv(index / pixelCount, 1, 1) }"}',
        "378220b6086096076205c2029803c00e07b013805c00401980ae300c639418c79648c0099258014b23280947b0780160338037560d51e00f478d14144800d80610c247001a3c0119d46ae017c42ea000",
    ),
    ("émoji 🎄 ünïcode", "25c5b0f605609600483c1b810fd9807e07607b83198026053200"),
]


def test_matches_the_javascript_library_byte_for_byte():
    for text, js_hex in JS_VECTORS:
        assert lz_compress_to_bytes(text).hex() == js_hex
        assert lz_decompress_from_bytes(bytes.fromhex(js_hex)) == text


@given(st.text(max_size=3000))
@settings(max_examples=150, deadline=None)
def test_any_text_round_trips(text):
    assert lz_decompress_from_bytes(lz_compress_to_bytes(text)) == text


def test_long_pattern_source_round_trips_and_shrinks():
    src = "export function render(index) { hsv(index / pixelCount + t, 1, 1) }\n" * 200
    packed = lz_compress_to_bytes(src)
    assert len(packed) < len(src) / 5
    assert lz_decompress_from_bytes(packed) == src


def test_pbp_round_trip():
    blob = encode_pbp("Rainbow ✨", "export function render(i) { hsv(i, 1, 1) }", b"\xff\xd8jpeg", b"\x08\x00\x00\x00")
    version, name_o, name_n, *_ = struct.unpack_from("<9I", blob)
    assert version == 2 and name_o == 36 and name_n == len("Rainbow ✨".encode())
    p = decode_pbp("abc", blob)
    assert (p.id, p.name, p.source, p.preview_jpeg, p.bytecode) == (
        "abc",
        "Rainbow ✨",
        "export function render(i) { hsv(i, 1, 1) }",
        b"\xff\xd8jpeg",
        b"\x08\x00\x00\x00",
    )


def test_source_is_stored_as_json_main():
    blob = encode_pbp("x", "code", b"", b"")
    *_, src_o, src_n = struct.unpack_from("<9I", blob)
    assert json.loads(lz_decompress_from_bytes(blob[src_o : src_o + src_n])) == {"main": "code"}


def test_truncated_file_is_rejected():
    blob = encode_pbp("x", "code", b"j" * 50, b"")
    try:
        decode_pbp("x", blob[:60])
    except ValueError as e:
        assert "truncated" in str(e)
    else:
        raise AssertionError("expected a ValueError")
