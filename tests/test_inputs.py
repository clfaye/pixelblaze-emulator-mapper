"""OSC and DMX from the network for the emulator's Inputs tab (pbmapper.inputs)."""

from __future__ import annotations

import socket
import struct
import threading

from pbmapper.inputs import InputListener, parse_artnet, parse_osc, parse_sacn


def _s(text: str) -> bytes:
    b = text.encode() + b"\0"
    return b + b"\0" * (-len(b) % 4)


def osc(address: str, *args: int | float) -> bytes:
    tags = "," + "".join("i" if isinstance(a, int) else "f" for a in args)
    body = b"".join(struct.pack(">i", a) if isinstance(a, int) else struct.pack(">f", a) for a in args)
    return _s(address) + _s(tags) + body


def test_osc_messages_and_bundles() -> None:
    assert parse_osc(osc("/brightness/set", 0.5)) == [("/brightness/set", [0.5], [False])]
    assert parse_osc(osc("/seq/pos", 3)) == [("/seq/pos", [3.0], [True])]
    assert parse_osc(_s("/seq/next")) == [("/seq/next", [], [])]
    a, b = osc("/power/toggle"), osc("/color/0/rgb", 1.0, 0.5, 0.0)
    bundle = _s("#bundle") + b"\0" * 8 + struct.pack(">i", len(a)) + a + struct.pack(">i", len(b)) + b
    assert parse_osc(bundle) == [("/power/toggle", [], []), ("/color/0/rgb", [1.0, 0.5, 0.0], [False, False, False])]


def test_artnet_and_sacn_packets() -> None:
    art = b"Art-Net\0" + struct.pack("<H", 0x5000) + bytes([0, 14, 0, 0]) + bytes([0x12, 0x01]) + struct.pack(">H", 4)
    assert parse_artnet(art + bytes([255, 1, 2, 3])) == (0x0112, [255, 1, 2, 3])
    assert parse_artnet(b"Art-Net\0" + struct.pack("<H", 0x2000) + b"\0" * 10) is None  # a poll, not DMX
    pkt = bytearray(130)
    pkt[4:16] = b"ASC-E1.17\0\0\0"
    pkt[18:22] = struct.pack(">I", 4)
    pkt[40:44] = struct.pack(">I", 2)
    pkt[113:115] = struct.pack(">H", 7)
    pkt[123:125] = struct.pack(">H", 5)  # start code and 4 channels
    pkt[126:130] = bytes([10, 20, 30, 40])
    assert parse_sacn(bytes(pkt)) == (7, [10, 20, 30, 40])


def test_listens_for_osc_on_a_port() -> None:
    got: list[tuple[str, list[float], list[bool]]] = []
    seen = threading.Event()

    def on_osc(address: str, args: list[float], ints: list[bool]) -> None:
        got.append((address, args, ints))
        seen.set()

    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    listener = InputListener(on_osc, lambda channels: None)
    try:
        st = listener.configure(port, "", 0)
        assert "Listening" in st["osc"]
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.sendto(osc("/slider/0/set", 0.25), ("127.0.0.1", port))
        assert seen.wait(3)
        assert got[0] == ("/slider/0/set", [0.25], [False])
    finally:
        listener.stop()
    assert listener.osc_status == "Off."
