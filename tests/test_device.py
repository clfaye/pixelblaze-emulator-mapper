"""Talking to a Pixelblaze: the protocol pieces, and the client against a fake device."""

import gzip
import json
import struct
import threading
import time
import urllib.parse
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from websockets.sync.server import serve

from pbmapper.bridge import Api
from pbmapper.device import DeviceError, Pixelblaze, expander, palettes
from pbmapper.device import protocol as p
from pbmapper.device.client import DeviceInfo
from pbmapper.device.pbp import decode_pbp, encode_pbp
from pbmapper.device.settings import validate

# -- protocol -----------------------------------------------------------------------------------


@given(st.binary(max_size=5000), st.integers(1, 2000))
@settings(max_examples=60, deadline=None)
def test_frames_reassemble_and_are_flagged(payload, body_max):
    fr = p.frames(p.PUT_BYTE_CODE, payload, body_max)
    assert all(f[0] == p.PUT_BYTE_CODE and len(f) - 2 <= body_max for f in fr)
    assert b"".join(f[2:] for f in fr) == payload
    assert fr[0][1] & p.FIRST and fr[-1][1] & p.LAST
    assert all(f[1] == p.MIDDLE for f in fr[1:-1])


def test_crc_and_program_ids():
    assert p.crc32(b"123456789") == 0xCBF43926  # the standard CRC-32 check value
    pid = p.make_program_id()
    assert len(pid) == 17 and pid.startswith(p.SCAN_PROGRAM_PREFIX)


def test_bytecode_header_check():
    good = struct.pack("<II", 8, 6) + bytes(8) + b"\x00\x00\x00\x00ab"
    assert p.bytecode_is_well_formed(good)
    assert not p.bytecode_is_well_formed(good[:-1])
    assert not p.bytecode_is_well_formed(b"\x01")


def test_map_normalization_matches_the_device():
    pts = [[0, 0, 0], [10, 5, 0], [20, 10, 0]]
    fill = p.normalize_map(pts, "fill")
    assert fill[0] == [0, 0, 32768] and fill[-1] == [65535, 65535, 32768]  # flat z sits in the middle
    contain = p.normalize_map(pts, "contain")
    assert contain[-1][0] == 65535 and contain[-1][1] == round(0.75 * 65535)  # y keeps its proportion
    assert contain[0][1] == round(0.25 * 65535)


@given(st.lists(st.tuples(st.floats(-1e3, 1e3), st.floats(-1e3, 1e3)), min_size=1, max_size=300))
@settings(max_examples=60, deadline=None)
def test_map_blob_round_trips(pts):
    blob = p.encode_map(pts)
    version, dims, size = struct.unpack_from("<III", blob)
    assert (version, dims, size) == (2, 2, 4 * len(pts)) and len(blob) == 12 + size
    assert p.decode_map(blob) == p.normalize_map(pts)


def test_map_rejects_mixed_dimensions():
    with pytest.raises(ValueError):
        p.encode_map([[0, 0], [1, 1, 1]])


FAKE_PAGE = (
    '<html><script>var a=1,hardwareVariant="ESP32",varWatcherPoller=null,'
    "extendedOperators={x:1},lastErrorMarkers=[];var constants;"
    '"ESP8266"===hardwareVariant&&(constants={c:2}),[])</script>'
    "<script>window.compile=function(s,o){return {exports:{},compiled:[]}}</script></html>"
)


def test_compiler_is_found_in_the_device_page():
    env = p.compiler_env(gzip.compress(FAKE_PAGE.encode()))
    assert 'var hardwareVariant="ESP32";' in env
    assert "extendedOperators={x:1};" in env
    assert "window.compile=function" in env and "var compilePattern" in env


# Firmware 2.x lays its page out differently: constants written plainly, no hardware variable.
FAKE_PAGE_2X = (
    "<html><script>var exampleProgram=1,extendedOperators={hsv:{opCode:0}},constants={HIGH:1},lastErrorMarkers=[]"
    "</script><script>window.compile=function(s,o){return {exports:{},compiled:[]}}</script></html>"
)


def test_compiler_is_found_in_an_older_page():
    env = p.compiler_env(FAKE_PAGE_2X)
    assert 'var hardwareVariant="ESP8266";' in env
    assert "var constants; constants={HIGH:1};" in env
    assert "extendedOperators={hsv:{opCode:0}};" in env


def test_older_map_format_matches_the_2x_mapper():
    blob = p.encode_map_v1([[0, 5], [10, 5], [5, 5]])
    assert struct.unpack_from("<III", blob) == (1, 2, 6)
    assert blob[12:] == bytes([0, 0, 255, 0, 128, 0])  # each axis stretched; a flat axis is 0
    assert p.decode_map(blob) == [[0, 0], [65535, 0], [128 * 257, 0]]


def test_unsupported_page_says_what_to_do():
    with pytest.raises(p.CompilerNotFound, match=r"firmware 3\.5"):
        p.compiler_env("<html><script>nothing here</script></html>")


def test_discovery_packets():
    pkt = p.beacon_packet("192.0.2.20", 123)
    assert p.parse_discovery(pkt) == p.BEACON
    assert p.parse_discovery(struct.pack("<III", p.TIME_SYNC, 1, 2)) == p.TIME_SYNC
    assert p.parse_discovery(b"\x01\x00\x00\x00" + bytes(8)) is None and p.parse_discovery(b"x") is None


@pytest.mark.parametrize(
    ("fw", "ok"),
    [("3.70", True), ("3.71", True), ("3.5", True), ("3.47", False), ("2.23", False), ("4.0", True), ("?", False)],
)
def test_supported_firmware(fw, ok):
    assert DeviceInfo("a", "n", 1, fw, None, None).supported is ok


# -- client against a fake Pixelblaze -------------------------------------------------------------


class FakePixelblaze:
    """Answers like a Pixelblaze on a websocket server and an HTTP server, and records what it gets."""

    def __init__(self, chip_id=42, name="Fake"):
        self.chip_id = chip_id
        self.name = name
        self.config = {"ledType": 2, "dataSpeed": 3500000, "colorOrder": "GRB", "maxBrightness": 100}
        self.config |= {"sequencerMode": 0, "runSequencer": False, "brightness": 1.0}
        self.wifi_posts = []
        self.pixel_count = 700
        self.active = {"activeProgramId": "prevPatternId1234", "name": "Rainbow"}
        self.files = {}
        self.received = []  # (kind, value)
        self.programs = {"prevPatternId1234": "Rainbow", "other0000000000ab": "Other"}
        self.map_fit = 0
        self.playlist = {"position": 0, "id": "_defaultplaylist_", "ms": 0, "remainingMs": 0, "items": []}
        self.saved_playlist = []
        self.ver = "3.70"
        self.expander_body = b""  # the Output Expander table as the device keeps it
        self.palette_body = b""  # firmware 4's palette list as the device keeps it (none: never changed)
        self._palette_upload = b""
        self.config_frames: list[bytes] = []  # more binary frames sent after the settings (firmware 4's Controls)
        self.peers = []
        self.upgrade = {"code": 0}
        self._source_upload = b""
        self.ws = serve(self._ws_handler, "127.0.0.1", 0)
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), self._http_handler())
        for target in (self.ws.serve_forever, self.http.serve_forever):
            threading.Thread(target=target, daemon=True).start()

    @property
    def fw4(self):
        return self.ver.startswith("4.")

    def client(self):
        return Pixelblaze(
            "127.0.0.1", timeout=2, ws_port=self.ws.socket.getsockname()[1], http_port=self.http.server_address[1]
        )

    def close(self):
        self.ws.shutdown()
        self.http.shutdown()

    def _ws_handler(self, conn):
        for msg in conn:
            if isinstance(msg, bytes):
                self.received.append(("bin", msg))
                if msg[0] == p.PUT_SOURCE_CODE:  # saving a pattern: 17-char id, then the PBP file
                    self._source_upload = (b"" if msg[1] & p.FIRST else self._source_upload) + msg[2:]
                    if msg[1] & p.LAST:
                        pid, blob = self._source_upload[:17].decode(), self._source_upload[17:]
                        self.files[f"/{'x' if self.fw4 else 'p'}/{pid}"] = blob
                        self.programs[pid] = decode_pbp(pid, blob).name
                if self.fw4 and not msg[1] & p.LAST:
                    conn.send(json.dumps({"ack": 1}))  # firmware 4 acknowledges every piece
                if msg[0] == expander.CONFIG_TYPE:
                    self.expander_body = msg[2:]
                if msg[0] == palettes.CONFIG_TYPE:  # its page sends the list's length first
                    self._palette_upload = (b"" if msg[1] & p.FIRST else self._palette_upload) + msg[2:]
                    if msg[1] & p.LAST:
                        size = int.from_bytes(self._palette_upload[:4], "little")
                        self.palette_body = self._palette_upload[4 : 4 + size]
                if msg[0] == p.PUT_PIXEL_MAP:
                    self._live_map = (b"" if msg[1] & p.FIRST else getattr(self, "_live_map", b"")) + msg[2:]
                if msg[1] & p.LAST:
                    conn.send(json.dumps({"ack": 1}))
                continue
            data = json.loads(msg)
            self.received.append(("json", data))
            if "getConfig" in data:
                conn.send(
                    json.dumps(
                        {
                            **self.config,
                            "name": self.name,
                            "pixelCount": self.pixel_count,
                            "ver": self.ver,
                            "chipId": self.chip_id,
                            "mapperFit": self.map_fit,
                        }
                    )
                )
                conn.send(json.dumps({"activeProgram": self.active}))
                if self.expander_body:
                    conn.send(bytes([expander.CONFIG_TYPE, p.FIRST | p.LAST]) + self.expander_body)
                if self.fw4 and self.palette_body:
                    for f in p.frames(palettes.CONFIG_TYPE, self.palette_body, 100):  # in pieces, to join them
                        conn.send(f)
                for frame in self.config_frames:
                    conn.send(frame)
            elif "getPeers" in data:
                conn.send(json.dumps({"peers": self.peers}))
            elif "getUpgradeState" in data:
                if data.get("upgradeVersion") == "check":
                    self.upgrade = {"code": 5}
                elif data.get("upgradeVersion") == "update":
                    self.upgrade = {"code": 2, "progress": "10%"}
                conn.send(json.dumps({"upgradeState": self.upgrade}))
            elif "listPrograms" in data:
                body = "".join(f"{i}\t{n}\n" for i, n in self.programs.items()).encode()
                for f in p.frames(p.GET_PROGRAM_LIST, body, 20):
                    conn.send(f)
            elif "activeProgramId" in data:
                self.active = {"activeProgramId": data["activeProgramId"], "name": "Rainbow"}
                conn.send(json.dumps({"activeProgram": self.active}))
            elif "deleteProgram" in data:
                self.programs.pop(data["deleteProgram"], None)
                conn.send(json.dumps({"ack": 1}))
            elif "savePixelMap" in data and self.ver.startswith("2."):  # 2.x writes the map file itself
                self.files["/pixelmap.dat"] = getattr(self, "_live_map", b"")
                conn.send(json.dumps({"ack": 1}))
            elif "mapperFit" in data:
                self.map_fit = data["mapperFit"]
                conn.send(json.dumps({"ack": 1}))
            elif "getPlaylist" in data:
                if not self.ver.startswith("2."):  # firmware 2.x has no playlist: no answer
                    conn.send(json.dumps({"playlist": self.playlist}))
            elif "getControls" in data:  # from its controls file, /p/<id>.c (none: never changed)
                pid = data["getControls"]
                kept = self.files.get(f"/p/{pid}.c")
                conn.send(json.dumps({"controls": {pid: json.loads(kept)} if kept else {}}))
            elif "playlist" in data:  # like firmware 3.70: no ack; switches to the entry at the position
                self.playlist |= data["playlist"]
                if data.get("save"):  # kept across a power cycle
                    self.saved_playlist = [dict(x) for x in self.playlist["items"]]
                items, pos = self.playlist["items"], self.playlist["position"]
                if items and 0 <= pos < len(items):
                    pid = items[pos]["id"]
                    self.active = {"activeProgramId": pid, "name": self.programs.get(pid, "?")}
            elif "setCode" in data:
                self.active = {"activeProgramId": data["setCode"]["id"], "name": data["setCode"]["name"]}
                conn.send(json.dumps({"ack": 1}))
            else:
                self.name = data.get("name", self.name)
                self.pixel_count = data.get("pixelCount", self.pixel_count)
                self.config |= {k: v for k, v in data.items() if k not in ("save", "name", "pixelCount")}
                conn.send(json.dumps({"ack": 1}))

    def _http_handler(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path == "/wifiscan":
                    nets = [{"ssid": "Home", "rssi": -70, "secure": 1}, {"ssid": "Home", "rssi": -50, "secure": 1}]
                    nets.append({"ssid": "Cafe", "rssi": -80, "secure": 0})
                    body = json.dumps(nets).encode()
                else:
                    body = (
                        gzip.compress(FAKE_PAGE.encode())
                        if self.path == "/index.html.gz"
                        else fake.files.get(self.path)
                    )
                if body is None:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                data = self.rfile.read(int(self.headers["Content-Length"]))
                if self.path == "/wifisave":
                    fake.wifi_posts.append(dict(urllib.parse.parse_qsl(data.decode(), keep_blank_values=True)))
                    self.send_response(200)
                    self.end_headers()
                    return
                head, _, rest = data.partition(b"\r\n\r\n")
                name = head.split(b'filename="')[1].split(b'"')[0].decode()
                boundary = self.headers["Content-Type"].split("boundary=")[1].encode()
                fake.files[name] = rest[: rest.rindex(b"\r\n--" + boundary)]
                fake.received.append(("file", name))
                self.send_response(200)
                self.end_headers()

        return Handler


@pytest.fixture
def fake():
    from pbmapper.device import client as dc

    dc._SEEN.clear()  # every test's fake answers at the same address, maybe with other firmware
    dc.FW4_DEVICES.clear()
    f = FakePixelblaze()
    yield f
    f.close()


def test_info_and_program_list(fake):
    pb = fake.client()
    info = pb.info()
    assert (info.name, info.pixel_count, info.firmware, info.active_program_name) == ("Fake", 700, "3.70", "Rainbow")
    assert pb.programs() == [("prevPatternId1234", "Rainbow"), ("other0000000000ab", "Other")]


def test_run_bytecode_sends_the_save_and_run_sequence(fake):
    code = struct.pack("<II", 4 * 700, 0) + bytes(4 * 700)  # spans three 1280-byte frames
    pb = fake.client()
    pb.info()  # (the client reads the firmware once, to know how to send)
    fake.received.clear()
    pid = pb.run_bytecode(code, "Mapper scan (700 px)")
    kinds = [(k, next(iter(v)) if k == "json" else v[0]) for k, v in fake.received]
    assert kinds == [("json", "pause"), ("bin", 3), ("bin", 3), ("bin", 3), ("json", "setControls"), ("json", "pause")]
    first = fake.received[0][1]
    assert first["pause"] is True and first["setCode"] == {
        "size": len(code),
        "crc": zlib.crc32(code),
        "name": "Mapper scan (700 px)",
        "id": pid,
    }
    assert b"".join(v[2:] for k, v in fake.received if k == "bin") == code
    assert fake.received[-1][1] == {"pause": False}
    assert fake.client().info().active_program_id == pid


def test_damaged_bytecode_is_not_sent(fake):
    with pytest.raises(DeviceError, match="damaged"):
        fake.client().run_bytecode(b"\x01\x02\x03", "x")
    assert [v for k, v in fake.received if k == "bin" or "getConfig" not in v] == []  # only the firmware was read


def test_play_and_pixel_count(fake):
    pb = fake.client()
    pb.play("other0000000000ab")
    assert fake.active["activeProgramId"] == "other0000000000ab"
    assert fake.received[-1][1] == {"activeProgramId": "other0000000000ab", "save": True}
    pb.set_pixel_count(660)
    assert fake.pixel_count == 660 and fake.received[-1][1] == {"pixelCount": 660, "save": True}


def test_send_map_writes_files_then_the_live_map(fake):
    pts = [[i, (i * 7) % 13, i % 5] for i in range(700)]
    blob = fake.client().send_map(pts, "[[0, 0, 0]]", "contain")
    assert blob == p.encode_map(pts, "contain")
    assert fake.files["/pixelmap.txt"] == b"[[0, 0, 0]]" and fake.files["/pixelmap.dat"] == blob
    sent = b"".join(v[2:] for k, v in fake.received if k == "bin" and v[0] == p.PUT_PIXEL_MAP)
    assert sent == blob
    assert fake.received[-2:] == [("json", {"savePixelMap": True}), ("json", {"mapperFit": 1})]
    assert [k for k, _ in fake.received][:2] == ["file", "file"]
    assert fake.client().map_blob() == blob


def test_compiler_comes_from_the_device(fake):
    assert "window.compile" in fake.client().compiler_env()


def test_unreachable_device_gives_a_readable_error():
    with pytest.raises(DeviceError, match="Couldn't reach"):
        Pixelblaze("127.0.0.1", timeout=0.5, ws_port=9).info()


def _code() -> bytes:
    return struct.pack("<II", 8, 0) + bytes(8)


def test_save_read_and_delete_a_pattern(fake):
    pb = fake.client()
    pid = pb.save_pattern("New one", "export function render(i) { rgb(1, 0, 0) }", b"\xff\xd8x", _code())
    assert fake.programs[pid] == "New one" and len(pid) == 17
    back = pb.pattern(pid)
    assert (back.name, back.source, back.preview_jpeg, back.bytecode) == (
        "New one",
        "export function render(i) { rgb(1, 0, 0) }",
        b"\xff\xd8x",
        _code(),
    )
    assert pb.save_pattern("New one v2", "// v2", b"", _code(), program_id=pid) == pid  # replaced in place
    assert fake.programs[pid] == "New one v2" and len(fake.programs) == 3
    pb.delete_pattern(pid)
    assert pid not in fake.programs


def test_map_fit_follows_the_map_sent(fake):
    pb = fake.client()
    pb.send_map([[0, 0], [1, 2]], "[[0,0],[1,2]]", "contain")
    assert fake.map_fit == 1 and pb.info().map_fit == "contain"
    pb.send_map([[0, 0], [1, 2]], "[[0,0],[1,2]]", "fill")
    assert fake.map_fit == 0 and pb.info().map_fit == "fill"
    assert pb.map_text() == "[[0,0],[1,2]]"


def test_bridge_device_patterns_and_map(fake, monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    api = Api()
    assert [p["name"] for p in api.device_patterns("x")] == ["Other", "Rainbow"]  # sorted by name
    fake.files["/p/prevPatternId1234"] = encode_pbp("Rainbow", "src", b"\xff\xd8jpg", _code())
    got = api.device_pattern("x", "prevPatternId1234")
    assert got["source"] == "src" and got["preview"].startswith("data:image/jpeg;base64,")
    pid = api.device_save_pattern("x", "From app", "code", list(_code()), "", None)
    assert fake.programs[pid] == "From app"
    assert decode_pbp(pid, fake.files[f"/p/{pid}"]).preview_jpeg[:2] == b"\xff\xd8"  # a blank preview was made
    api.device_delete_pattern("x", pid)
    assert pid not in fake.programs
    api.device_send_map("x", [[0, 0, 0], [1, 1, 1]], "contain", "[[0,0,0],[1,1,1]]")
    m = api.device_map("x")
    assert (m["count"], m["dims"], m["fit"], m["text"]) == (2, 3, "contain", "[[0,0,0],[1,1,1]]")


def test_playlist_read_write_and_jump(fake):
    pb = fake.client()
    assert pb.playlist() == {
        "items": [],
        "position": 0,
        "remainingMs": 0,
        "mode": 0,
        "running": False,
        "shuffleSeconds": 15.0,
        "fadeSeconds": None,  # the fake reports no crossfade setting
        "activeProgramId": "prevPatternId1234",
    }
    items = [{"id": "prevPatternId1234", "ms": 15000}, {"id": "other0000000000ab", "ms": 20000}]
    got = pb.set_playlist(items, position=1)
    assert got["items"] == items and got["position"] == 1
    assert fake.saved_playlist == items  # written to storage, not just memory
    assert fake.active["activeProgramId"] == "other0000000000ab"  # the device plays the entry at the position
    assert pb.set_playlist_position(0)["position"] == 0
    assert pb.set_playlist(items[:1], position=5)["position"] == 0  # clamped to the list
    assert pb.set_playlist([])["items"] == []


@pytest.mark.parametrize(
    ("items", "error"),
    [
        ([{"ms": 5000}], "no pattern id"),
        ([{"id": "x", "ms": 500}], "1 second to 24 hours"),
        ([{"id": "x", "ms": "soon"}], "no time"),
        ([{"id": "x", "ms": 1000}] * 501, "at most 500"),
    ],
)
def test_playlist_rejects_bad_entries(items, error):
    from pbmapper.device.client import validate_playlist

    with pytest.raises(DeviceError, match=error):
        validate_playlist(items)


def test_bridge_playlist_includes_the_sequencer(fake, monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    fake.config |= {"sequencerMode": 2, "runSequencer": True}
    got = Api().device_set_playlist("x", [{"id": "other0000000000ab", "ms": 3000}], 0)
    assert got["items"] == [{"id": "other0000000000ab", "ms": 3000}]
    assert (got["mode"], got["running"]) == (2, True)
    assert fake.active["activeProgramId"] == "other0000000000ab"  # playing the playlist: it moves on


def test_bridge_playlist_edit_keeps_what_plays(fake, monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    api = Api()
    # Sequencer off: the device jumps to the list's entry, and the app puts the playing pattern back.
    api.device_set_playlist("x", [{"id": "other0000000000ab", "ms": 3000}])
    assert fake.active["activeProgramId"] == "prevPatternId1234"
    # The playing pattern is in the list: the position stays on it.
    items = [{"id": "other0000000000ab", "ms": 3000}, {"id": "prevPatternId1234", "ms": 3000}]
    assert api.device_set_playlist("x", items)["position"] == 1
    assert api.device_playlist_position("x", 0)["position"] == 0


# -- settings, WiFi and whole-device backups (fake device only) ----------------------------------


def _sent_json(fake):
    return [v for k, v in fake.received if k == "json" and "getConfig" not in v]


def test_settings_are_checked_then_saved(fake):
    pb = fake.client()
    assert pb.set_settings({"colorOrder": "rgb", "maxBrightness": 50}) == {"colorOrder": "RGB", "maxBrightness": 50.0}
    assert _sent_json(fake)[-1] == {"colorOrder": "RGB", "maxBrightness": 50.0, "save": True}
    assert pb.settings()["colorOrder"] == "RGB"
    for bad in ({"wifiPassword": "x"}, {"ledType": 4}, {"maxBrightness": 150}, {"autoOffStart": "25:00"}):
        with pytest.raises(ValueError):
            pb.set_settings(bad)
    assert _sent_json(fake)[-1]["colorOrder"] == "RGB"  # nothing more was sent


def test_led_type_goes_with_its_data_speed(fake):
    fake.client().set_settings({"ledType": 1})
    assert _sent_json(fake)[-1] == {"ledType": 1, "dataSpeed": 3500000, "save": True}
    fake.client().set_settings({"ledType": 1, "dataSpeed": 2000000})
    assert _sent_json(fake)[-1] == {"ledType": 1, "dataSpeed": 2000000, "save": True}


def test_changing_sequencer_mode_keeps_it_stopped(fake):
    fake.client().set_settings({"sequencerMode": 2})
    assert _sent_json(fake)[-2:] == [{"sequencerMode": 2, "save": True}, {"runSequencer": False}]


def test_wifi_form_is_what_the_device_page_sends(fake):
    pb = fake.client()
    pb.wifi_save("ap", "Wilderness", "longenough")
    assert fake.wifi_posts[-1] == {"mode": "AP", "ssid": "Wilderness", "passphrase": "longenough", "discover": "true"}
    pb.wifi_save("SETUP")
    assert fake.wifi_posts[-1]["mode"] == "SETUP"
    for args in (
        ("AP", "", ""),
        ("AP", "x" * 33, ""),
        ("CLIENT", "Home", "short"),
        ("CLIENT", "Home", "x" * 64),
        ("OFF", "x", ""),
    ):
        with pytest.raises(DeviceError):
            pb.wifi_save(*args)
    assert len(fake.wifi_posts) == 2


def test_wifi_password_is_never_logged(fake, monkeypatch, caplog):
    import logging

    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    with caplog.at_level(logging.DEBUG):
        Api().device_wifi("x", "AP", "Wilderness", "s3cret-pass")
    assert fake.wifi_posts[-1]["passphrase"] == "s3cret-pass"
    assert "s3cret-pass" not in caplog.text
    assert fake.wifi_posts[-1]["discover"] == "true"  # the form's "Enable discovery service" is on by default
    Api().device_wifi("x", "CLIENT", "Home", "", False, False, False)
    assert fake.wifi_posts[-1] == {"mode": "CLIENT", "ssid": "Home", "passphrase": "", "discover": "false"}


def test_backup_restores_onto_another_device(fake):
    from pbmapper.device.backup import check_backup, make_backup, restore_backup

    src = fake.client()
    pid = src.save_pattern("Kept", "export function render(i) { rgb(1, 0, 0) }", b"\xff\xd8x", _code())
    fake.files["/p/prevPatternId1234"] = encode_pbp("Rainbow", "src", b"", _code())
    fake.files["/p/other0000000000ab"] = encode_pbp("Other", "src2", b"", _code())
    pts = [[i, i % 3, 0] for i in range(10)]
    src.send_map(pts, "[[0,0,0]]", "contain")
    src.set_settings({"colorOrder": "BGR"})
    seen = []
    backup = json.loads(json.dumps(make_backup(src, lambda f, m: seen.append(f))))
    assert seen[0] == 0.0 and seen[-1] == 1.0
    summary = check_backup(backup)
    assert summary["mapPoints"] == 10 and sorted(summary["patterns"]) == ["Kept", "Other", "Rainbow"]
    assert "wifi" not in json.dumps(backup).lower()

    other = FakePixelblaze(chip_id=7, name="Second")
    try:
        other.programs = {}
        done = restore_backup(other.client(), backup, ["settings", "map", "patterns"])
        assert done["patterns"] == 3 and done["map"] is True
        assert other.name == "Second"  # a different controller keeps its own name
        assert other.config["colorOrder"] == "BGR"
        assert other.files["/pixelmap.dat"] == fake.files["/pixelmap.dat"] and other.map_fit == 1
        assert decode_pbp(pid, other.files[f"/p/{pid}"]).name == "Kept"
    finally:
        other.close()


def test_backups_from_elsewhere_are_refused():
    from pbmapper.device.backup import check_backup

    with pytest.raises(ValueError, match="isn't"):
        check_backup({"patterns": []})
    with pytest.raises(ValueError, match="newer"):
        check_backup({"format": "pixelblaze-mapper/device-backup", "version": 99})


# -- network search -----------------------------------------------------------------------------


class _FakeUdp:
    """Stands in for the search's UDP socket: records the probe sent and hands out prepared answers."""

    answers: ClassVar[list] = []
    sent: ClassVar[list] = []

    def __init__(self, *_a):
        pass

    def setsockopt(self, *_a):
        pass

    def bind(self, _addr):
        pass

    def settimeout(self, _t):
        pass

    def sendto(self, data, _addr):
        _FakeUdp.sent.append(data)

    def recvfrom(self, _n):
        if _FakeUdp.answers:
            make, ip = _FakeUdp.answers.pop(0)
            return make(), (ip, p.BEACON_PORT)
        raise TimeoutError

    def close(self):
        pass


def test_search_leaves_out_this_computer_and_its_own_probe(monkeypatch):
    from pbmapper.device import client as dc

    monkeypatch.setattr(dc, "_local_ip", lambda: "192.0.2.20")  # WiFi
    monkeypatch.setattr(dc, "_local_ips", lambda: {"192.0.2.20", "192.0.2.30"})  # and Ethernet
    monkeypatch.setattr(dc.socket, "socket", _FakeUdp)
    sync = struct.pack("<III", p.TIME_SYNC, 1, 2)
    _FakeUdp.sent = []
    _FakeUdp.answers = [
        (lambda: _FakeUdp.sent[0], "192.0.2.30"),  # our probe, back over the other connection
        (lambda: _FakeUdp.sent[0], "192.0.2.99"),  # our probe again, relayed from elsewhere
        (lambda: sync, "192.0.2.125"),  # a Pixelblaze
        (lambda: sync, "192.0.2.20"),
        (lambda: struct.pack("<III", p.BEACON, 0, 0), "192.0.2.7"),  # a Pixelblaze's own beacon
        (lambda: b"junk", "192.0.2.8"),
    ]
    assert dc.discover(0.3) == ["192.0.2.7", "192.0.2.125"]
    assert len(_FakeUdp.sent) == 1 and p.parse_discovery(_FakeUdp.sent[0]) == p.BEACON


def test_local_addresses_include_the_outgoing_one(monkeypatch):
    from pbmapper.device import client as dc

    monkeypatch.setattr(dc, "_local_ip", lambda: "10.1.2.3")
    monkeypatch.setattr(dc.socket, "getaddrinfo", lambda *_a: [(2, 2, 17, "", ("192.0.2.30", 0))])
    monkeypatch.setattr(dc.socket, "gethostbyname_ex", lambda _h: ("pc", [], ["192.0.2.20"]))
    assert dc._local_ips() == {"10.1.2.3", "192.0.2.20", "192.0.2.30"}


class _SlowOnce:
    """A unit that misses the first question (times out) and then answers, or never answers."""

    tries = 0

    def __init__(self, address, always=False):
        self.address, self.always = address, always

    def info(self):
        _SlowOnce.tries += 1
        if self.always or _SlowOnce.tries == 1:
            raise DeviceError(f"Couldn't reach a Pixelblaze at {self.address} (timed out).") from TimeoutError()
        return DeviceInfo(self.address, "Desk", 0, "2.29", None, None, "", "fill")


def test_search_asks_a_slow_unit_twice(monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "discover", lambda: ["192.0.2.125"])
    _SlowOnce.tries = 0
    monkeypatch.setattr(bridge, "Pixelblaze", _SlowOnce)
    got = Api().device_find()
    assert _SlowOnce.tries == 2 and got[0]["name"] == "Desk" and "error" not in got[0]

    _SlowOnce.tries = 0
    monkeypatch.setattr(bridge, "Pixelblaze", lambda a: _SlowOnce(a, always=True))
    got = Api().device_find()
    assert _SlowOnce.tries == 2 and "timed out" in got[0]["error"] and got[0]["supported"] is False


def test_search_does_not_ask_twice_when_refused(monkeypatch):
    import pbmapper.bridge as bridge

    tries = []

    class Refuses:
        def __init__(self, address):
            self.address = address

        def info(self):
            tries.append(1)
            raise DeviceError("Couldn't reach a Pixelblaze at x (refused).") from ConnectionRefusedError()

    monkeypatch.setattr(bridge, "discover", lambda: ["192.0.2.5"])
    monkeypatch.setattr(bridge, "Pixelblaze", Refuses)
    assert "refused" in Api().device_find()[0]["error"] and len(tries) == 1


# -- live view (fake device) ------------------------------------------------------------------


def test_live_view_streams_preview_frames_and_stops_cleanly():
    import time as _time

    from pbmapper.device.live import LiveView, preview_colors

    assert preview_colors(bytes([5, 1, 2, 3, 4, 5, 6, 7])) == bytes([1, 2, 3, 4, 5, 6])
    assert preview_colors(bytes([1, 1, 2, 3])) is None

    asked = []
    frame = bytes([5]) + bytes(range(30))

    def handler(conn):
        for msg in conn:
            asked.append(json.loads(msg))
            if asked[-1].get("sendUpdates"):
                conn.send(json.dumps({"fps": 30}))  # status messages are skipped
                for _ in range(3):
                    conn.send(frame)

    server = serve(handler, "127.0.0.1", 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    got = []
    live = LiveView(got.append, ws_port=server.socket.getsockname()[1])
    try:
        live.start("127.0.0.1")
        deadline = _time.monotonic() + 3
        while not got and _time.monotonic() < deadline:
            _time.sleep(0.02)
        assert got and got[0] == frame[1:]
    finally:
        live.stop()
        server.shutdown()
    assert asked[0] == {"sendUpdates": True} and asked[-1] == {"sendUpdates": False}
    assert live.rate.device_fps == 30.0  # read from the device's status messages
    assert asked[1] == {"sendUpdates": False}  # it starts small: one frame at a time
    assert not live.running


def test_live_view_carries_controls_and_variables_on_its_own_connection():
    import time as _time

    from pbmapper.device.live import LiveView

    asked = []
    frame = bytes([5]) + bytes(range(30))

    def handler(conn):
        for msg in conn:
            data = json.loads(msg)
            asked.append(data)
            if data.get("sendUpdates"):
                conn.send(frame)
            if data.get("getVars"):
                conn.send(json.dumps({"vars": {"speed": 0.5, "hue": [0.1, 0.2]}}))

    server = serve(handler, "127.0.0.1", 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    got_vars = []
    live = LiveView(lambda rgb: None, ws_port=server.socket.getsockname()[1], on_vars=got_vars.append)
    assert not live.send({"getVars": True})  # nothing open yet: send it another way
    try:
        live.start("127.0.0.1")
        deadline = _time.monotonic() + 3
        while not live.send({"getVars": True}) and _time.monotonic() < deadline:
            _time.sleep(0.02)
        live.send({"setControls": {"sliderSpeed": 0.25}, "save": False})
        while (not got_vars or {"setControls": {"sliderSpeed": 0.25}, "save": False} not in asked) and (
            _time.monotonic() < deadline
        ):
            _time.sleep(0.02)
    finally:
        live.stop()
        server.shutdown()
    assert got_vars[0] == {"speed": 0.5, "hue": [0.1, 0.2]}
    assert {"setControls": {"sliderSpeed": 0.25}, "save": False} in asked
    assert not live.send({"getVars": True})  # stopped


def _frames(rc, t, seconds, fps, trouble=0.0):
    """Frames arriving evenly at ``fps`` for ``seconds``, checking after each. Returns (time, changes)."""
    changes = []
    end = t + seconds
    step = 1.0 / fps if fps else 0.1
    while t < end:
        t += step
        if fps:
            rc.frame(t)
        if (c := rc.check(t, trouble)) is not None:
            changes.append(c)
    return t, changes


def _sending(rc, cap=23.4, link=99.0):
    """What arrives at the current level from a device that streams ``cap`` fps over a link that carries
    at most ``link`` fps."""
    lv = rc.current
    if lv.kind == "poll":
        want = lv.fps
    elif lv.kind == "burst":
        want = cap * lv.on / (lv.on + lv.off)
    else:
        want = cap
    return min(want, link)


def _run(rc, t, seconds, link=99.0):
    """Frames as the current level would get them (re-checked every half second). Returns (time, changes)."""
    changes = []
    end = t + seconds
    while t < end:
        t, c = _frames(rc, t, 0.5, _sending(rc, link=link))
        changes += c
    return t, changes


def test_live_view_climbs_gently_then_streams():
    from pbmapper.device.live import LEVELS, STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    rc.begin(0.0)
    assert rc.mode == "poll" and rc.current.fps == 1
    t, seen = 0.0, []
    while rc.level != STREAM and t < 30:
        t, changes = _frames(rc, t, 0.5, _sending(rc))
        seen += changes
    assert rc.level == STREAM and t < 8  # 1, 2, 4, 8 fps, then straight to the stream
    assert not any("bursts" in c for c in seen)
    t, _ = _frames(rc, t, 4, 23.4)  # learning what it sends
    assert rc.stream_fps is not None and abs(rc.stream_fps - 23.4) < 1.5
    t, changes = _frames(rc, t, 20, 23.4)  # half the device's 46.9 fps: that's normal, not trouble
    assert changes == [] and not rc.slow_at(t)
    assert str(LEVELS[STREAM]) == "full stream"


def _streaming(rc, t=0.0):
    from pbmapper.device.live import STREAM

    rc.level = STREAM
    rc.begin(t)
    t, _ = _frames(rc, t, 4, 23.4)
    assert rc.stream_fps
    return t


def test_live_view_steps_down_to_bursts_when_the_stream_falls_behind():
    from pbmapper.device.live import STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    t, changes = _run(rc, t, 3, link=10)  # the link now carries only 10 of the 23 it sends
    assert changes and changes[0].startswith("slower: bursts")
    assert rc.mode == "burst" and not rc.slow_at(t)  # a dip isn't "slow WiFi" yet...
    t, _ = _run(rc, t, 8, link=10)
    assert rc.level != STREAM and rc.slow_at(t)  # ...a while below the stream is


def test_one_stall_steps_down_briefly_and_the_stream_comes_back():
    from pbmapper.device.live import STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    change = rc.check(t + 1.5)  # a pattern switch: no frames for 1.5 s
    assert change is not None and "no frame" in change and rc.level != STREAM
    t += 1.5
    for _ in range(20):
        t, _ = _frames(rc, t, 1, _sending(rc))
        if rc.level == STREAM:
            break
    assert rc.level == STREAM
    assert STREAM not in rc.failures or rc.failures[STREAM].until <= t  # not held off for a stumble
    assert not rc.slow_at(t)  # and no "slow WiFi" warning for it


def test_a_level_failing_twice_in_a_minute_is_held_off():
    from pbmapper.device.live import HOLD, STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    t, _ = _frames(rc, t, 3, 8)  # falls behind once
    t, _ = _run(rc, t, 10)  # climbs back
    assert rc.level == STREAM
    t, _ = _frames(rc, t, 4, 23.4)
    t, changes = _frames(rc, t, 3, 8)  # and again
    assert any("held off for 60 s" in c for c in changes)
    t, _ = _run(rc, t, HOLD - 10)
    assert rc.level != STREAM  # stays below the stream while held
    t, _ = _run(rc, t, 20)
    assert rc.level == STREAM  # then tries it again


def test_pings_alone_must_stay_slow_for_a_while_while_streaming():
    from pbmapper.device.live import STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    for rtt in (0.010, 0.012, 0.011):
        rc.rtt(rtt)
    rc.rtt(0.300)
    rc.rtt(0.320)
    t, changes = _frames(rc, t, 0.5, 23.4)
    assert changes == [] and rc.level == STREAM  # frames still fine: two slow pings are a hiccup
    rc.rtt(0.300)
    rc.rtt(0.310)
    t, changes = _frames(rc, t, 0.5, 23.4)
    assert changes and "round trips" in changes[0]


def test_live_view_slows_when_other_requests_get_slow():
    from pbmapper.device.live import STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    t, changes = _frames(rc, t, 0.5, 23.4, trouble=t)
    assert len(changes) == 1 and "other requests" in changes[0] and rc.level != STREAM


def test_a_new_pattern_means_learning_the_stream_again():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    rc.device(20.0, t)  # a heavier pattern: it now sends about 10 a second
    t, changes = _frames(rc, t, 4, 10)
    assert changes == [] and abs((rc.stream_fps or 0) - 10) < 1.5


def _healthy_pings(rc):
    for rtt in (0.010, 0.012, 0.011):
        rc.rtt(rtt)


def test_a_frame_dip_on_a_healthy_link_keeps_the_stream():
    from pbmapper.device.live import LONG_STALL, STREAM, RateControl

    rc = RateControl(device_fps=46.9)
    t = _streaming(rc)
    _healthy_pings(rc)
    t, changes = _frames(rc, t, 3, 10)  # far fewer frames, but pings are fine: the Pixelblaze, not the WiFi
    assert rc.level == STREAM and not any(c.startswith("slower") for c in changes)
    assert any(c.startswith("steady") for c in changes) and not rc.slow_at(t)
    t += 0.5
    assert rc.check(t + LONG_STALL) is not None and rc.level != STREAM  # no frames at all for long: step down


def test_bursts_are_judged_over_whole_cycles():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=46.9, stream_fps=23.4, level=4)  # 1 s on, 3 s off
    rc.begin(0.0)
    t, changes = 0.0, []
    for _ in range(4):  # frames only during the "on" second of each 4 s cycle
        t, c = _frames(rc, t, 1.0, 23.4)
        changes += c
        for _ in range(30):
            t += 0.1
            if (x := rc.check(t)) is not None:
                changes.append(x)
    assert changes and changes[0].startswith("faster")  # judged over whole cycles: it holds, then climbs


def test_impossibly_quick_pings_are_ignored():
    from pbmapper.device.live import RateControl

    rc = RateControl()
    rc.rtt(0.0)
    assert rc.best_rtt is None
    rc.rtt(0.012)
    assert rc.best_rtt == 0.012


def test_requests_to_the_device_run_one_at_a_time():
    import time as _time

    from pbmapper.device import client as device_client

    seen_busy, overlap = [], []
    running = 0

    def worker():
        nonlocal running
        with device_client._turn():
            running += 1
            overlap.append(running)
            seen_busy.append(device_client.busy())
            _time.sleep(0.05)
            running -= 1

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert max(overlap) == 1 and all(seen_busy) and not device_client.busy()


def test_live_view_pauses_when_even_the_lowest_level_struggles_and_resumes():
    from pbmapper.device.live import PAUSE_AFTER, START, RateControl

    rc = RateControl(device_fps=40.0)
    rc.begin(0.0)
    t = 0.0
    while not rc.paused and t < PAUSE_AFTER + 10:
        t += 0.1
        rc.check(t)  # no frames at all
    assert "paused" in rc.paused and rc.slow_at(t)
    rc.resume()
    assert not rc.paused and rc.level == START


def test_live_view_pauses_after_repeated_drops_in_a_minute():
    from pbmapper.device.live import DROP_SPAN, DROPS_TO_PAUSE, RateControl

    rc = RateControl()
    assert rc.dropped(0.0) is None
    assert rc.dropped(DROP_SPAN + 1) is None  # the first one is forgotten
    for k in range(DROPS_TO_PAUSE - 1):
        why = rc.dropped(DROP_SPAN + 2 + k)
    assert why is not None and "dropped" in why


def test_live_view_against_a_refusing_device_backs_off_then_pauses(monkeypatch):
    import time as _time

    from pbmapper.device import live as live_mod

    monkeypatch.setattr(live_mod, "RETRY_WAITS", (0.01, 0.01))
    statuses = []

    def refuse(conn):
        conn.close()

    server = serve(refuse, "127.0.0.1", 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    lv = live_mod.LiveView(lambda rgb: None, ws_port=server.socket.getsockname()[1], on_status=statuses.append)
    try:
        before = _time.time()
        lv.start("127.0.0.1")
        deadline = _time.monotonic() + 5
        while not lv.paused and _time.monotonic() < deadline:
            _time.sleep(0.02)
        _time.sleep(0.1)
        assert lv.paused and lv.running  # paused, waiting to try again on its own
        st = statuses[-1]
        assert st["paused"] and "dropped" in st["error"]
        assert st["retryAt"] / 1000 >= before + live_mod.PAUSED_RETRY - 1
        assert st["retryEvery"] == live_mod.PAUSED_RETRY
        lv.stop()
        assert not lv.running and lv.status()["retryAt"] is None
    finally:
        lv.stop()
        server.shutdown()


def test_paused_live_view_tries_again_on_its_own(monkeypatch):
    import time as _time

    from pbmapper.device import live as live_mod

    monkeypatch.setattr(live_mod, "RETRY_WAITS", (0.01, 0.01))
    monkeypatch.setattr(live_mod, "PAUSED_RETRY", 0.3)
    tries = []

    def refuse(conn):
        tries.append(_time.monotonic())
        conn.close()

    server = serve(refuse, "127.0.0.1", 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    lv = live_mod.LiveView(lambda rgb: None, ws_port=server.socket.getsockname()[1])
    try:
        lv.start("127.0.0.1")
        deadline = _time.monotonic() + 5
        while not lv.paused and _time.monotonic() < deadline:
            _time.sleep(0.01)
        paused_at, first = _time.monotonic(), len(tries)
        assert lv.paused and first == live_mod.DROPS_TO_PAUSE
        while len(tries) == first and _time.monotonic() < deadline:
            _time.sleep(0.01)
        assert len(tries) > first  # it tried again by itself...
        assert tries[first] - paused_at >= 0.25  # ...after resting the link
    finally:
        lv.stop()
        server.shutdown()


def test_pattern_controls_are_read_and_written_as_the_device_keeps_them(fake):
    pb = fake.client()
    assert pb.controls("prevPatternId1234") == {}  # never changed: the pattern's own defaults
    pb.set_controls("prevPatternId1234", {"sliderSpeed": 0.25, "hsvPickerColor": [0.1, 1, 0.5]})
    assert fake.files["/p/prevPatternId1234.c"] == b'{"sliderSpeed":0.25,"hsvPickerColor":[0.1,1,0.5]}'
    assert pb.controls("prevPatternId1234") == {"sliderSpeed": 0.25, "hsvPickerColor": [0.1, 1, 0.5]}
    for bad in ({"not a name": 1}, {"sliderSpeed": "fast"}, {"sliderSpeed": True}):
        with pytest.raises(DeviceError):
            pb.set_controls("prevPatternId1234", bad)


def test_playlist_state_includes_the_shuffle_time(fake):
    fake.config["sequenceTimer"] = 42
    assert fake.client().playlist()["shuffleSeconds"] == 42


def test_every_device_connection_is_logged(caplog):
    import logging

    from pbmapper.device import connlog

    caplog.set_level(logging.INFO, logger="pbmapper.device.connections")
    c = connlog.begin("10.0.0.9", "ws", "live view", long_lived=True)
    other = connlog.begin("10.0.0.9", "ws", "info")
    assert len(connlog.open_now("10.0.0.9")) == 2
    connlog.connected(other)
    connlog.end(other)
    connlog.end(c, "failed: refused")
    lines = [r.getMessage() for r in caplog.records]
    assert any("live view" in m and "opening" in m for m in lines)
    assert any("(info): ok after" in m and "1 other(s) open" in m for m in lines)
    assert any("failed: refused" in m and "never connected" in m for m in lines)
    assert connlog.open_now("10.0.0.9") == []


def test_device_patterns_are_kept_on_disk_and_forgotten_when_changed(tmp_path, monkeypatch):
    from pbmapper.device.pbp import SavedPattern

    api = Api(data_dir=tmp_path)
    saved = SavedPattern("abc123", "Glow", "export function render(i){}", b"\xff\xd8jpeg", b"")
    monkeypatch.setattr(Pixelblaze, "pattern", lambda self, pid: saved)
    assert api.device_patterns_cached("10.0.0.9", ["abc123"]) == {}
    got = api.device_pattern("10.0.0.9", "abc123")
    assert api.device_patterns_cached("10.0.0.9", ["abc123", "other"]) == {"abc123": got}
    assert api.device_patterns_cached("10.0.0.10", ["abc123"]) == {}  # per device
    monkeypatch.setattr(Pixelblaze, "delete_pattern", lambda self, pid: None)
    api.device_delete_pattern("10.0.0.9", "abc123")
    assert api.device_patterns_cached("10.0.0.9", ["abc123"]) == {}
    assert api.device_patterns_cached("10.0.0.9", ["../../evil"]) == {}  # ids are checked


# -- the rest of the Pixelblaze's Settings page: expander, sync, firmware, WiFi scan, older firmware ----------------


def test_output_expander_table_round_trips_and_sets_the_pixel_count(fake):
    pb = fake.client()
    assert pb.expander() == []
    table = [
        {"channel": 0, "type": 1, "colorOrder": "GRB", "pixels": 100, "start": 0},
        {"channel": 1, "type": 3, "colorOrder": "BGR", "pixels": 50, "start": 100},
        {"channel": 2, "type": 4, "colorOrder": "BGR", "pixels": 9, "start": 0},  # a clock output has no pixels
    ]
    pb.set_expander(table)
    assert fake.expander_body[0] == expander.FORMAT and len(fake.expander_body) == 1 + 3 * 12
    got = pb.expander()
    assert [(c["channel"], c["type"], c["pixels"], c["start"]) for c in got] == [
        (0, 1, 100, 0),
        (1, 3, 50, 100),
        (2, 4, 0, 0),
    ]
    assert fake.pixel_count == 150


def test_output_expander_table_with_a_gap_is_refused(fake):
    with pytest.raises(DeviceError, match="Pixel 10 of 20 isn't on any output"):
        fake.client().set_expander(
            [
                {"channel": 0, "type": 1, "colorOrder": "GRB", "pixels": 10, "start": 0},
                {"channel": 1, "type": 1, "colorOrder": "GRB", "pixels": 10, "start": 11},
            ]
        )
    assert fake.expander_body == b""


def test_firmware_4_palette_list_round_trips(fake):
    fake.ver = "4.0"
    pb = fake.client()
    assert pb.palettes() == palettes.empty()  # never changed: all built-ins on
    sent = pb.set_palettes(
        {
            "disabled": [2, 9],
            "nextUserId": 0,
            "user": [
                {"id": 0, "name": "  Mine  ", "stops": [0, 1, 0, 0, 1, 0, 0, 1]},
                {"id": 3, "name": "Ä" * 20, "stops": [0.5, 0.25, 0.5, 0.75]},  # 40 bytes: cut to whole characters
            ],
        }
    )
    assert sent["nextUserId"] == 4 and sent["user"][0]["name"] == "Mine"
    assert len(fake.palette_body) == 20 + (40 + 32) + (40 + 16)
    got = pb.palettes()
    assert got["disabled"] == [2, 9] and got["nextUserId"] == 4
    assert [u["id"] for u in got["user"]] == [0, 3]
    assert got["user"][1]["name"] == "Ä" * 15
    assert got["user"][1]["stops"] == [0.5, 0.25, 0.5, 0.75]


def test_palette_list_matches_the_device_pages_bytes():
    one = {"disabled": [0, 10], "user": [{"id": 7, "name": "A", "stops": [0, 1, 1, 1]}]}
    body = palettes.pack(palettes.validate(one))
    assert body[:4] == bytes([1, 0, 0, 0]) and body[4:6] == bytes([1, 4])  # ids 0 and 10 off
    assert body[12:20] == bytes([8, 0, 0, 0, 1, 0, 0, 0])
    assert body[20:24] == bytes([7, 0, 0, 0]) and body[24:26] == b"A\0" and body[56:60] == bytes([1, 0, 0, 0])
    assert palettes.pack_for_sending(palettes.validate({}))[:4] == bytes([20, 0, 0, 0])
    assert palettes.unpack(body[:-3])["user"] == []  # cut off: read as far as it goes
    assert palettes.unpack(b"short") == palettes.empty()


@pytest.mark.parametrize(
    ("bad", "words"),
    [
        ({"user": [{"id": 0, "name": "", "stops": [0, 0, 0, 0]}]}, "name"),
        ({"user": [{"id": 0, "name": "x", "stops": []}]}, "one or more"),
        ({"user": [{"id": 0, "name": "x", "stops": [0, 0, 0, 0] * 17}]}, "at most 16"),
        ({"user": [{"id": 0, "name": "x", "stops": [0, 2, 0, 0]}]}, "0 to 1"),
        ({"user": [{"id": 1, "name": "x", "stops": [0, 0, 0, 0]}] * 2}, "Two palettes"),
        ({"disabled": [64]}, "no built-in"),
    ],
)
def test_bad_palette_lists_are_refused(bad, words):
    with pytest.raises(ValueError, match=words):
        palettes.validate(bad)


def test_older_firmware_has_no_palette_list(fake):
    with pytest.raises(DeviceError, match="Only firmware 4"):
        fake.client().palettes()


def test_sync_settings_are_checked():
    assert validate({"leaderId": 8498733, "nodeId": 3, "soundSrc": 1, "remoteServer": ""})["leaderId"] == 8498733
    with pytest.raises(ValueError, match="leaderGoneTimeout"):
        validate({"leaderGoneTimeout": 10})  # the Pixelblaze page asks for at least 60 seconds


def test_peers_and_firmware_updater(fake):
    fake.peers = [{"id": 7, "name": "Garage", "address": "10.0.0.7", "isFollowing": False, "followerCount": 0}]
    pb = fake.client()
    assert pb.peers()[0] | {} == {
        "id": 7,
        "name": "Garage",
        "address": "10.0.0.7",
        "isFollowing": False,
        "followerCount": 0,
        "leaderId": 0,
        "nodeId": 0,
    }
    assert pb.upgrade("state") == {"code": 0}
    assert pb.upgrade("check") == {"code": 5}
    with pytest.raises(DeviceError):
        pb.upgrade("flash")


def test_wifi_scan_lists_each_network_once_strongest_first(fake):
    assert fake.client().wifi_scan() == [
        {"ssid": "Home", "rssi": -50, "secure": True},
        {"ssid": "Cafe", "rssi": -80, "secure": False},
    ]


@pytest.mark.parametrize(
    ("fw", "level"),
    [("3.70", "full"), ("3.47", "basic"), ("2.23", "basic"), ("4.0", "v4"), ("4.12", "v4"), ("1.8", "none")],
)
def test_what_the_app_can_do_with_each_firmware(fw, level):
    assert DeviceInfo("a", "n", 1, fw, None, None).level == level


V4_FIXTURES = Path(__file__).parent / "fixtures" / "v4"


def _native(size=64):
    """Firmware 4 native code as its compiler makes it: "BSM1", then words, the fourth being the length."""
    return b"BSM1" + struct.pack("<III", 6, 1, size) + bytes(size - 16)


def test_a_real_firmware_4_pattern_file_reads_and_rebuilds_byte_for_byte():
    blob = (V4_FIXTURES / "program-file.bin").read_bytes()  # from a Pixelblaze on firmware 4.0
    sp = decode_pbp("x", blob)
    assert (sp.version, sp.name) == (3, "LED Mapping Scan")
    assert "scan pattern for Pixelblaze" in sp.source
    assert p.native_code_is_well_formed(sp.bytecode)
    assert encode_pbp(sp.name, sp.source, sp.preview_jpeg, sp.bytecode, 3) == blob


def test_native_code_check():
    assert p.native_code_is_well_formed(_native()) and p.native_code_is_well_formed(b"BPM1" + _native()[4:])
    assert not p.native_code_is_well_formed(_native()[:-4])  # length word disagrees
    assert not p.native_code_is_well_formed(struct.pack("<II", 8, 0) + bytes(8))  # 3.x bytecode


def test_firmware_4_saves_under_x_in_its_format_with_acknowledged_pieces(fake):
    fake.ver = "4.0"
    pb = fake.client()
    code = _native(20000)  # four 6144-byte pieces
    pid = pb.save_pattern("Big", "export function render(i) {}", b"\xff\xd8jpg", code)
    assert f"/x/{pid}" in fake.files and f"/p/{pid}" not in fake.files
    back = pb.pattern(pid)
    assert (back.version, back.name, back.bytecode) == (3, "Big", code)
    pieces = [m for k, m in fake.received if k == "bin" and m[0] == p.PUT_SOURCE_CODE]
    assert len(pieces) == 4 and max(len(m) for m in pieces) == 2 + p.FRAME_BODY_MAX_FW4
    with pytest.raises(DeviceError, match="damaged"):
        pb.save_pattern("Old", "x", b"", struct.pack("<II", 8, 0) + bytes(8))  # 3.x bytecode isn't sent to 4


def test_firmware_4_plays_code_as_its_page_does(fake):
    fake.ver = "4.0"
    fake.client().run_bytecode(_native(), "Editor")
    set_code = next(v for k, v in fake.received if k == "json" and "setCode" in v)
    assert set_code["pause"] is True and "crc" not in set_code["setCode"]
    assert set(set_code["setCode"]) == {"size", "name", "id"}


def test_firmware_4_playlist_holds_64(fake):
    fake.ver = "4.0"
    items = [{"id": "prevPatternId1234", "ms": 10000}] * 65
    with pytest.raises(DeviceError, match="at most 64"):
        fake.client().set_playlist(items)
    fake.ver = "3.70"
    from pbmapper.device import client as dc

    dc._SEEN.clear()
    fake.client().set_playlist(items)  # 3.x takes more


def test_compiler_comes_from_a_firmware_4_page():
    page = '<script>x</script><script id="compiler">window.compile=function(s){return {program:{bytes:[1]}}}</script>'
    env = p.compiler_env(page)
    assert "window.compile=function" in env and "compilePattern" in env and "Array.from(r.program.bytes)" in env


def test_firmware_2_has_a_shuffle_only_sequencer(fake):
    fake.ver = "2.23"
    fake.config |= {"sequencerEnable": True, "sequenceTimer": 30}
    pb = fake.client()
    got = pb.playlist()
    assert got["noPlaylist"] and got["mode"] == 1 and got["running"] and got["shuffleSeconds"] == 30
    pb.set_settings({"sequencerEnable": False})
    assert fake.config["sequencerEnable"] is False


def test_a_slow_playlist_on_2_29_is_not_taken_for_no_playlist(fake):
    # 2.29 has a playlist; when it doesn't arrive in time, say so instead of "this firmware has none".
    fake.ver = "2.29"  # the fake sends no playlist on 2.x: here, one that didn't come in time
    fake.config |= {"sequencerEnable": True}
    with pytest.raises(DeviceError, match="in time"):
        fake.client().playlist()


def test_sending_a_map_waits_for_the_device_to_serve_it_back(fake, monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "MAP_CHECK_WAITS", (0.0, 0.0, 0.0, 0.0))
    reads: list[int] = []
    real = Pixelblaze.map_blob

    def slow(self):  # the first two read-backs: nothing yet, then the old map
        reads.append(1)
        return None if len(reads) == 1 else b"old" if len(reads) == 2 else real(self)

    monkeypatch.setattr(Pixelblaze, "map_blob", slow)
    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    assert Api().device_send_map("x", [[0, 0, 0], [1, 1, 1]], "fill", "[[0,0,0],[1,1,1]]") == 2
    assert len(reads) == 3


def test_a_map_that_cant_be_read_back_is_not_called_lost(fake, monkeypatch):
    import pbmapper.bridge as bridge

    monkeypatch.setattr(bridge, "MAP_CHECK_WAITS", (0.0, 0.0))
    monkeypatch.setattr(Pixelblaze, "map_blob", lambda self: None)
    monkeypatch.setattr(bridge, "Pixelblaze", lambda address: fake.client())
    with pytest.raises(DeviceError, match="couldn't be checked"):
        Api().device_send_map("x", [[0, 0, 0], [1, 1, 1]], "fill", "[[0,0,0],[1,1,1]]")


def test_firmware_2_takes_maps_in_its_older_format(fake, monkeypatch):
    fake.ver = "2.23"
    fake.config |= {"sequencerEnable": False}
    monkeypatch.setattr("pbmapper.bridge.Pixelblaze", lambda addr: fake.client())
    api = Api()
    assert api.device_send_map("x", [[0, 0], [1, 2], [2, 4]], "contain", "[[0,0],[1,2],[2,4]]") == 3
    assert struct.unpack_from("<I", fake.files["/pixelmap.dat"])[0] == 1  # format 1: one byte per coordinate
    assert fake.files["/pixelmap.txt"] == b"[[0,0],[1,2],[2,4]]"
    m = api.device_map("x")
    assert (m["count"], m["dims"], m["fit"]) == (3, 2, "fill")


def test_a_request_to_an_older_device_waits_for_the_live_view_to_let_go(fake):
    # Firmware 2.x keeps one connection free: the live view closes its own while a request runs, and the request
    # waits until it has.
    from pbmapper.device import client as dc

    fake.ver = "2.23"
    pb = fake.client()
    pb.info()
    assert pb.address in dc.SINGLE_SLOT
    holding = {"open": True}
    dc.live_connected[pb.address] = lambda: holding["open"]
    threading.Timer(0.3, lambda: holding.update(open=False)).start()
    try:
        started = time.monotonic()
        pb.settings()
        assert time.monotonic() - started >= 0.25
    finally:
        dc.live_connected.pop(pb.address, None)
        dc.SINGLE_SLOT.discard(pb.address)


def test_a_3x_backup_converts_instead_of_copying_onto_firmware_4(fake):
    from pbmapper.device.backup import make_backup, pattern_sources, patterns_for_fw4, restore_backup

    fake.files["/p/prevPatternId1234"] = encode_pbp("Rainbow", "export function render(i) {}", b"", _code())
    fake.files["/p/other0000000000ab"] = encode_pbp("Other", "export function render(i) { hsv(i, 1, 1) }", b"", _code())
    backup = make_backup(fake.client())
    assert patterns_for_fw4(backup) is False
    assert [s["name"] for s in pattern_sources(backup)] == ["Rainbow", "Other"]
    from pbmapper.device import client as dc

    fake.ver = "4.0"
    dc._SEEN.clear()
    with pytest.raises(DeviceError, match="Convert patterns"):
        restore_backup(fake.client(), backup, ["patterns"])
    assert not any(k.startswith("/x/") for k in fake.files)  # nothing copied
    restore_backup(fake.client(), backup, ["settings"])  # the other parts still restore


def test_firmware_4_keeps_controls_beside_its_patterns_with_a_null_palette(fake):
    fake.ver = "4.0"
    fake.client().set_controls("prevPatternId1234", {"sliderSpeed": 0.5, "__speed": 2, "__palette": None})
    assert json.loads(fake.files["/x/prevPatternId1234.c"]) == {"sliderSpeed": 0.5, "__speed": 2, "__palette": None}
    assert "/p/prevPatternId1234.c" not in fake.files


# -- firmware 4's Controls tab (read only) --------------------------------------------------------


def _cfg(t: int, body: bytes) -> bytes:
    return bytes([t, p.FIRST | p.LAST]) + body


def test_controls_config_is_read_like_the_device_page(fake):
    fake.ver = "4.0"
    fake.config |= {"oscPort": 9000, "dmxProtocol": 2, "dmxUniverse": 7, "dmxStartChannel": 1, "dmxTimeout": 2000}
    board = bytes([1, 0, 2, 30, 10, 128])  # the board button: pull-up, 30 ms debounce, 1 s hold
    button = bytes([1, 4, 1, 20, 0, 0])
    analog = bytes([2, 33, 0, 4, 3, 0]) + struct.pack("<HHh", 50, 4096, -16384)
    rotary = bytes([1, 25, 26, 3])
    inputs_body = (
        bytes([1])
        + bytes([1, 3, 6]) + board + bytes(6) + button
        + bytes([2, 1, 12]) + analog
        + bytes([4, 1, 4]) + rotary
    )  # fmt: skip
    sensors = bytes([3]) + struct.pack("<BBHHH", 1, 2, 16384, 49152, 0)
    remotes = bytes([1]) + bytes.fromhex("a1b2c3d4e5f6") + bytes([1, 0]) + bytes(8)
    row = bytes([1, 0, 0, 0, 9, 0, 0, 0, 0, 0]) + bytes(6)  # board button click -> seq/next
    address = b"fader/1".ljust(32, b"\0") + b"F".ljust(4, b"\0")
    routes = bytes([1, 1, 1, 16]) + row + bytes([2, 1, 36]) + address
    fake.config_frames = [_cfg(11, sensors), _cfg(12, remotes), _cfg(13, routes), _cfg(14, inputs_body)]

    got = fake.client().controls_config()
    assert got["problems"] == []
    assert got["settings"] == {
        "oscPort": 9000,
        "dmxProtocol": 2,
        "dmxUniverse": 7,
        "dmxStartChannel": 1,
        "dmxTimeout": 2000,
    }
    ins = got["inputs"]
    assert [b and b["pin"] for b in ins["buttons"]] == [0, None, 4]
    assert ins["buttons"][0]["holdMs"] == 1000 and ins["buttons"][0]["pullUp"]
    assert ins["buttons"][2]["invert"] and ins["buttons"][2]["debounceMs"] == 20
    a = ins["analogs"][0]
    assert (a["pin"], a["filterMs"], a["scale"], a["offset"], a["clamp"]) == (33, 50, 1.0, -0.5, True)
    assert ins["rotaries"][0] == {"sourceType": 1, "pinA": 25, "pinB": 26, "swap": True, "pullUp": True}
    assert got["placements"] == [{"inputType": 1, "slot": 2, "x": 0.25, "y": 0.75, "z": 0.0}]
    assert got["remotes"] == [{"mac": "a1:b2:c3:d4:e5:f6", "type": 1, "flags": 0}]
    assert got["routes"]["rows"][0]["method"]["kind"] == 9
    assert got["routes"]["addresses"] == [{"address": "fader/1", "type": "F"}]
    assert [k for k, v in fake.received if k == "bin"] == []  # reading sends nothing binary


def test_controls_config_on_older_firmware_and_damaged_frames(fake):
    got = fake.client().controls_config()  # 3.70 sends none of them
    assert (got["inputs"], got["routes"], got["problems"]) == (None, None, [])
    fake.ver = "4.0"
    fake.config_frames = [_cfg(14, bytes([2])), _cfg(11, bytes([3, 1, 2]))]
    got = fake.client().controls_config()
    assert got["inputs"] is None and got["placements"] is None
    assert len(got["problems"]) == 2 and any("version 2" in x for x in got["problems"])


def test_osc_and_dmx_settings_are_checked(fake):
    pb = fake.client()
    assert pb.set_settings({"oscPort": "8000", "dmxProtocol": 1}) == {"oscPort": 8000, "dmxProtocol": 1}
    for bad in ({"oscPort": 70000}, {"dmxProtocol": 3}, {"dmxStartChannel": 0}, {"dmxPersonality": 3}):
        with pytest.raises(ValueError):
            pb.set_settings(bad)


def test_program_news_follows_the_announcements() -> None:
    from pbmapper.device.live import program_news

    # As firmware 4 sends it to every open connection when the playlist moves on (seen on the yard unit).
    news = program_news(
        {
            "activeProgram": {"name": "Spinning plane (3D)", "activeProgramId": "kdM2"},
            "sequencerMode": 2,
            "runSequencer": True,
            "playlist": {"position": 2, "id": "_defaultplaylist_", "ms": 90000, "remainingMs": 89993},
        }
    )
    assert news == {
        "activeProgramId": "kdM2",
        "activeProgramName": "Spinning plane (3D)",
        "mode": 2,
        "running": True,
        "position": 2,
        "remainingMs": 89993.0,
    }
    # Frame-rate status and the getConfig settings answer say nothing about it.
    assert program_news({"fps": 60.0, "mem": 100}) is None
    assert program_news({"name": "PB", "pixelCount": 700, "sequencerMode": 2, "runSequencer": False}) is None
    # Firmware 2.x: shuffling on or off.
    assert program_news({"sequencerEnable": False}) == {"running": False}


def test_a_full_older_pixelblaze_says_so() -> None:
    from websockets.exceptions import InvalidMessage

    from pbmapper.device.client import turned_away

    try:
        try:
            raise EOFError("connection closed while reading HTTP status line")
        except EOFError as cause:
            raise InvalidMessage("did not receive a valid HTTP response") from cause
    except InvalidMessage as e:
        assert turned_away(e)
    assert not turned_away(TimeoutError("timed out"))


# The yard unit's Controls files as firmware 4.0 sent them (two analogs, a touch pad, a rotary, the board button's
# binding), and the same after its own page added a Slider binding to Analog 0.
_CONTROLS_FILES = {
    11: "03",
    12: "01",
    13: "0101011001000000090000010000000000000000",
    14: "0102020c01210000030032000010000001220000030032000010000003010c010000000d0032000010000004010401020402",
}
_ROUTES_WITH_SLIDER = "0101021001000000090000010000000000000000030000001200000000000000003f0000"


def test_controls_files_round_trip_byte_for_byte() -> None:
    from pbmapper.device import inputs

    frames = {t: bytes.fromhex(h) for t, h in _CONTROLS_FILES.items()}
    m = inputs.model(frames)
    assert m["problems"] == []
    assert m["inputs"]["analogs"][0]["source1"] == 33 and m["inputs"]["rotaries"][0]["source2"] == 4
    assert inputs.pack(m) == frames
    routes = bytes.fromhex(_ROUTES_WITH_SLIDER)
    assert inputs.pack({"routes": inputs.model_routes(routes)})[13] == routes


def test_controls_edits_are_written_as_the_page_writes_them() -> None:
    from pbmapper.device import inputs

    m = inputs.model({t: bytes.fromhex(h) for t, h in _CONTROLS_FILES.items()})
    # A Slider binding on Analog 0 (source kind 3, method 18, value 0.5 as float32): the bytes firmware 4's page wrote.
    m["routes"]["rows"].append(
        {
            "source": {"kind": 3, "key": 0, "slot": 0},
            "method": {"kind": 18, "n": 0, "compOrOp": 0, "flags": 0},
            "value": list(bytes.fromhex("0000003f0000")),
        }
    )
    assert inputs.pack({"routes": m["routes"]})[13].hex() == _ROUTES_WITH_SLIDER
    # The board button (button slot 0) is never written; a button in slot 1 leaves slot 0 as zeros.
    m["inputs"]["buttons"] = [
        None,
        {
            "sourceType": 1,
            "source1": 13,
            "invert": True,
            "pullUp": True,
            "pullDown": False,
            "debounceMs": 30,
            "holdMs100": 10,
            "threshold": 0.5,
        },
    ]
    body = inputs.pack({"inputs": m["inputs"]})[14]
    assert body[:4] == bytes([1, 1, 2, 6]) and body[4:10] == bytes(6) and body[10:16] == bytes([1, 13, 3, 30, 10, 128])
    # Empty remote slots in the middle keep their place; trailing ones are dropped.
    rem = inputs.pack({"remotes": [None, {"mac": "aa:bb:cc:dd:ee:ff", "type": 1, "flags": 0}, None]})[12]
    assert rem == bytes([1]) + bytes(8) + bytes.fromhex("aabbccddeeff") + bytes([1, 0])


def test_firmware_4_archives_are_made_and_restored_as_its_page_does() -> None:
    import base64

    from pbmapper.device import archive

    class Fake:
        address = "pb"

        def __init__(self) -> None:
            self.files = {"/config.json": b"{}", "/x/abc": b"\x01\x02", "/index.html.gz": b"page"}
            self.calls: list[str] = []

        def _http(self, path: str, data: bytes | None = None, content_type: str | None = None) -> bytes:
            self.calls.append(path)
            if path == "/list":
                return "".join(f"{n}\t{len(b)}\n" for n, b in self.files.items()).encode()
            if path.startswith("/delete?path="):
                import urllib.parse

                self.files.pop(urllib.parse.unquote(path.split("=", 1)[1]), None)
                return b""
            if path == "/reboot":
                return b""
            return self.files[path]

        def _upload(self, path: str, data: bytes) -> None:
            self.calls.append(f"write {path}")
            self.files[path] = data

    pb = Fake()
    a = archive.make_archive(pb)  # type: ignore[arg-type]
    assert set(a["files"]) == {"/config.json", "/x/abc"}  # never the device's own pages
    assert archive.check_archive(a) == {"kind": "pbb", "files": 2, "patterns": 1, "bytes": 4}
    pb.files["/x/old"] = b"gone"
    a["files"]["/x/new"] = base64.b64encode(b"new").decode()
    archive.restore_archive(pb, a)  # type: ignore[arg-type]
    assert "/x/old" not in pb.files and pb.files["/x/new"] == b"new" and pb.files["/config.json"] == b"{}"
    assert "/delete?path=%2Fconfig.json" not in pb.calls  # config.json is kept until it is overwritten
    assert pb.calls[-1] == "/reboot"
    import pytest

    with pytest.raises(ValueError, match=r"no /config.json"):
        archive.check_archive({"files": {"/x/a": ""}})
