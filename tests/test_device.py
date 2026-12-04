"""Talking to a Pixelblaze: the protocol pieces, and the client against a fake device."""

import gzip
import json
import struct
import threading
import urllib.parse
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from websockets.sync.server import serve

from pbmapper.bridge import Api
from pbmapper.device import DeviceError, Pixelblaze
from pbmapper.device import protocol as p
from pbmapper.device.client import DeviceInfo
from pbmapper.device.pbp import decode_pbp, encode_pbp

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


def test_unsupported_page_says_what_to_do():
    with pytest.raises(p.CompilerNotFound, match=r"firmware 3\.5"):
        p.compiler_env("<html><script>nothing here</script></html>")


def test_discovery_packets():
    pkt = p.beacon_packet("192.168.1.20", 123)
    assert p.parse_discovery(pkt) == p.BEACON
    assert p.parse_discovery(struct.pack("<III", p.TIME_SYNC, 1, 2)) == p.TIME_SYNC
    assert p.parse_discovery(b"\x01\x00\x00\x00" + bytes(8)) is None and p.parse_discovery(b"x") is None


@pytest.mark.parametrize(("fw", "ok"), [("3.70", True), ("3.5", True), ("3.47", False), ("2.23", False), ("?", False)])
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
        self._source_upload = b""
        self.ws = serve(self._ws_handler, "127.0.0.1", 0)
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), self._http_handler())
        for target in (self.ws.serve_forever, self.http.serve_forever):
            threading.Thread(target=target, daemon=True).start()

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
                        self.files[f"/p/{pid}"] = blob
                        self.programs[pid] = decode_pbp(pid, blob).name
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
                            "ver": "3.70",
                            "chipId": self.chip_id,
                            "mapperFit": self.map_fit,
                        }
                    )
                )
                conn.send(json.dumps({"activeProgram": self.active}))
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
            elif "mapperFit" in data:
                self.map_fit = data["mapperFit"]
                conn.send(json.dumps({"ack": 1}))
            elif "getPlaylist" in data:
                conn.send(json.dumps({"playlist": self.playlist}))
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
                body = gzip.compress(FAKE_PAGE.encode()) if self.path == "/index.html.gz" else fake.files.get(self.path)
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
    pid = fake.client().run_bytecode(code, "Mapper scan (700 px)")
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
    assert fake.received == []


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


def _feed_frames(rc, t, seconds, fps, trouble=0.0):
    """Frames arriving evenly at ``fps`` for ``seconds``, checking after each. Returns (time, changes)."""
    changes = []
    end = t + seconds
    while t < end:
        t += 1.0 / fps
        rc.frame(t)
        if (c := rc.check(t, trouble)) is not None:
            changes.append(c)
    return t, changes


def test_live_view_streams_at_full_speed_while_the_link_keeps_up():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=None)
    rc.begin(0.0)
    _, changes = _feed_frames(rc, 0.0, 10, 40)
    assert changes == [] and rc.target is None and rc.mode == "stream" and not rc.slow


def test_live_view_throttles_to_what_gets_through_and_warns():
    from pbmapper.device.live import BACKOFF, RateControl

    rc = RateControl(device_fps=40.0, target=None)
    rc.begin(0.0)
    t, changes = _feed_frames(rc, 0.0, 2, 40)
    t, changes = _feed_frames(rc, t, 2.5, 20)  # only half the frames get through
    assert changes and changes[0].startswith("slower")
    assert rc.target is not None and rc.target <= BACKOFF * 40 and rc.mode == "burst"
    assert rc.slow  # 20 of 40 shown: tell the user


def test_live_view_holds_a_throttled_rate_that_mostly_arrives():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=8.0)  # one frame at a time
    rc.begin(0.0)
    _, changes = _feed_frames(rc, 0.0, 2.5, 6)  # 6 of 8: the round trip per frame, not the link
    assert not any(c.startswith("slower") for c in changes)
    rc = RateControl(device_fps=40.0, target=8.0)
    rc.begin(0.0)
    _, changes = _feed_frames(rc, 0.0, 2.5, 3)  # 3 of 8: the link
    assert changes and changes[0].startswith("slower")


def test_live_view_throttles_at_once_when_frames_stop():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=None)
    rc.begin(0.0)
    t, _ = _feed_frames(rc, 0.0, 2, 40)
    assert rc.check(t + 0.3) is None  # a short gap is normal on WiFi
    change = rc.check(t + 0.5)
    assert change is not None and "no frame" in change and rc.target is not None


def test_live_view_slows_when_other_requests_get_slow():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=None)
    rc.begin(0.0, trouble_seen=1.0)
    t, changes = _feed_frames(rc, 0.0, 2, 40, trouble=1.0)
    assert changes == []  # trouble from before the stream started doesn't count
    t, changes = _feed_frames(rc, t, 0.5, 40, trouble=t)
    assert len(changes) == 1 and "other requests" in changes[0]


def test_live_view_starts_small_and_climbs_to_the_full_stream():
    from pbmapper.device.live import START_FPS, RateControl

    rc = RateControl(device_fps=40.0)
    assert rc.target == START_FPS and rc.mode == "poll"
    rc.begin(0.0)
    t, seen = 0.0, []
    while rc.target is not None and t < 60:
        t, _ = _feed_frames(rc, t, 0.5, min(rc.expected() or 40.0, 40.0))
        seen.append(rc.target)
    assert rc.target is None and rc.mode == "stream"
    assert t < 25  # 1 -> 8 in about 3 s, then 1.5 times every 3 s
    assert 8.0 in seen and not rc.slow  # climbing isn't "slow WiFi"


def test_live_view_warns_from_the_first_slow_down_until_the_full_stream():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=16.0)
    rc.begin(0.0)
    assert not rc.slow  # climbing, nothing failed
    t, changes = _feed_frames(rc, 0.0, 2.5, 6)  # 6 of 16 get through
    assert changes and changes[0].startswith("slower") and rc.slow
    rc.failures.clear()  # (the link got better)
    while rc.target is not None and t < 200:
        t, _ = _feed_frames(rc, t, 0.5, min(rc.expected() or 40.0, 40.0))
        if rc.target is not None and rc.target < 39:
            assert rc.slow  # still under every frame: still slow
    assert rc.target is None and not rc.slow


def test_live_view_remembers_the_rate_that_failed():
    from pbmapper.device.live import BELOW_CEILING, CEILING_HOLD, RateControl

    rc = RateControl(device_fps=40.0, target=27.0)  # a burst rate
    rc.begin(0.0)
    t, _ = _feed_frames(rc, 0.0, 2.5, 12)  # 12 of 27 get through
    assert rc.ceiling == 27.0 and rc.slow
    # It climbs back only to just under the ceiling while the hold lasts...
    while t < CEILING_HOLD - 5:
        t, _ = _feed_frames(rc, t, 0.5, min(rc.expected() or 40.0, 40.0))
    assert rc.target is not None and rc.target <= BELOW_CEILING * 27.0 + 0.01
    # ...then tries the ceiling once; failing again doubles the hold.
    while rc.target is not None and rc.target < 26.9 and t < CEILING_HOLD + 30:
        t, _ = _feed_frames(rc, t, 0.5, min(rc.expected() or 40.0, 40.0))
    assert rc.target is not None and rc.target >= 26.9
    t, changes = _feed_frames(rc, t, 3.5, 12)
    assert any(c.startswith("slower") for c in changes)
    assert [f.hold for f in rc.failures if abs(f.rate - 27.0) < 1] == [2 * CEILING_HOLD]


def test_live_view_keeps_higher_failures_after_passing_a_lower_one():
    from pbmapper.device.live import BELOW_CEILING, CEILING_HOLD, Failure, RateControl

    rc = RateControl(device_fps=40.0, target=4.0)
    rc.ever_failed = True
    # 15, 19 and 27 failed a moment ago; 4 failed long ago and is due for a try.
    rc.failures = [Failure(r, CEILING_HOLD, 100.0 + CEILING_HOLD) for r in (15.0, 19.0, 27.0)]
    rc.failures.append(Failure(4.0, CEILING_HOLD, 0.0))
    rc.begin(100.0)
    t = 100.0
    for _ in range(60):  # 30 s of clean frames at whatever it asks
        t, _ = _feed_frames(rc, t, 0.5, min(rc.expected() or 40.0, 40.0))
    assert all(f.rate != 4.0 for f in rc.failures)  # passing 4 forgot only 4
    assert rc.target is not None and rc.target <= BELOW_CEILING * 15.0 + 0.01  # still under the next failure


def test_impossibly_quick_pings_are_ignored():
    from pbmapper.device.live import RateControl

    rc = RateControl()
    rc.rtt(0.0)
    assert rc.best_rtt is None
    rc.rtt(0.012)
    assert rc.best_rtt == 0.012


def test_live_view_slows_when_ping_round_trips_climb():
    from pbmapper.device.live import RateControl

    rc = RateControl(device_fps=40.0, target=None)
    rc.begin(0.0)
    t, _ = _feed_frames(rc, 0.0, 1.0, 40)
    for rtt in (0.010, 0.012, 0.011):
        rc.rtt(rtt)
    assert rc.check(t) is None
    rc.rtt(0.300)  # one high round trip can be a hiccup
    assert rc.check(t) is None
    rc.rtt(0.320)
    change = rc.check(t)
    assert change is not None and "round trips" in change and rc.target is not None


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


def test_live_view_pauses_when_even_the_slowest_rate_struggles_and_resumes():
    from pbmapper.device.live import MIN_FPS, PAUSE_AFTER, RateControl

    rc = RateControl(device_fps=40.0, target=MIN_FPS)
    rc.begin(0.0)
    t = 0.0
    while not rc.paused and t < PAUSE_AFTER + 10:
        t += 0.1
        rc.check(t)  # no frames at all
    assert "paused" in rc.paused and rc.slow
    rc.resume()
    assert not rc.paused and rc.target == MIN_FPS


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
        lv.start("127.0.0.1")
        deadline = _time.monotonic() + 5
        while lv.running and _time.monotonic() < deadline:
            _time.sleep(0.02)
        assert not lv.running and lv.paused
        assert statuses[-1]["paused"] and "dropped" in statuses[-1]["error"]
    finally:
        lv.stop()
        server.shutdown()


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
