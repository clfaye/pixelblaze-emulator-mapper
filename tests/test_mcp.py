"""The AI connector: MCP JSON-RPC handling, the HTTP gatekeeping, and the hand-off to the page."""

from __future__ import annotations

import json
import re
import socket
import threading
import urllib.error
import urllib.request
from typing import Any

import pytest

from pbmapper.bridge import Api
from pbmapper.mcp import McpConfig, McpHandler, McpServer, tool_result
from pbmapper.mcp_tools import TOOLS

TOKEN = "t" * 43


def fake_ui(calls: list[tuple[str, dict[str, Any]]]):
    def call(name: str, args: dict[str, Any], timeout: float) -> dict[str, Any]:
        calls.append((name, args))
        if name == "get_status":
            return {"data": {"tab": "patterns"}}
        if name == "capture_preview":
            return {"image": "iVBORw0KGgo=", "text": "a picture"}
        return {"error": "nope"}

    return call


def rpc(method: str, params: dict[str, Any] | None = None, rid: int | None = 1) -> dict[str, Any]:
    msg: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        msg["params"] = params
    if rid is not None:
        msg["id"] = rid
    return msg


def test_initialize_negotiates_version_and_gives_instructions():
    h = McpHandler(fake_ui([]))
    out = h.handle(rpc("initialize", {"protocolVersion": "2025-03-26", "clientInfo": {"name": "x"}}))
    assert out is not None
    res = out["result"]
    assert res["protocolVersion"] == "2025-03-26"
    assert res["capabilities"]["tools"] == {"listChanged": False}
    assert "pixelblaze_guide" in res["instructions"]
    unknown = h.handle(rpc("initialize", {"protocolVersion": "1999-01-01"}))
    assert unknown is not None and unknown["result"]["protocolVersion"] == "2025-06-18"


def test_notifications_get_no_reply_and_unknown_methods_an_error():
    h = McpHandler(fake_ui([]))
    assert h.handle(rpc("notifications/initialized", rid=None)) is None
    out = h.handle(rpc("nonsense"))
    assert out is not None and out["error"]["code"] == -32601
    bad = h.handle({"method": "ping"})
    assert bad is not None and bad["error"]["code"] == -32600


def test_tools_list_is_well_formed():
    h = McpHandler(fake_ui([]))
    out = h.handle(rpc("tools/list"))
    assert out is not None
    tools = out["result"]["tools"]
    names = [t["name"] for t in tools]
    assert len(names) == len(set(names))
    for t in tools:
        assert re.fullmatch(r"[a-z_]{3,40}", t["name"])
        assert t["description"] and t["inputSchema"]["type"] == "object"
        for req in t["inputSchema"].get("required", []):
            assert req in t["inputSchema"]["properties"]
    # The Pixelblaze's WiFi, settings and firmware: each says it always asks, and no tool takes a password (the user
    # types it in the app's window).
    by_name = {t["name"]: t for t in tools}
    for n in ("set_device_settings", "set_device_wifi", "device_firmware"):
        assert "always asks" in by_name[n]["description"].lower() and by_name[n]["annotations"]["destructiveHint"]
    for t in tools:
        assert not [k for k in t["inputSchema"]["properties"] if "pass" in k.lower()]


def test_tool_calls_go_to_the_page_except_the_guide():
    calls: list[tuple[str, dict[str, Any]]] = []
    h = McpHandler(fake_ui(calls))
    guide = h.handle(rpc("tools/call", {"name": "pixelblaze_guide", "arguments": {}}))
    assert guide is not None and "fixed point" in guide["result"]["content"][0]["text"]
    assert calls == []
    st = h.handle(rpc("tools/call", {"name": "get_status", "arguments": {}}))
    assert st is not None and json.loads(st["result"]["content"][0]["text"]) == {"tab": "patterns"}
    pic = h.handle(rpc("tools/call", {"name": "capture_preview"}))
    assert pic is not None
    assert [c["type"] for c in pic["result"]["content"]] == ["text", "image"]
    err = h.handle(rpc("tools/call", {"name": "play_pattern", "arguments": {"id": "x"}}))
    assert err is not None and err["result"]["isError"] is True
    missing = h.handle(rpc("tools/call", {"name": "format_disk", "arguments": {}}))
    assert missing is not None and missing["result"]["isError"] is True
    assert [c[0] for c in calls] == ["get_status", "capture_preview", "play_pattern"]


def test_tool_result_shapes():
    assert tool_result({})["content"][0]["text"] == "Done."
    assert tool_result({"error": "x"})["isError"] is True


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture
def server():
    port = free_port()
    srv = McpServer(fake_ui([]), port, TOKEN)
    srv.start()
    yield port
    srv.stop()


def post(port: int, body: Any, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], Any]:
    h = {"Content-Type": "application/json", "Authorization": f"Bearer {TOKEN}", **(headers or {})}
    req = urllib.request.Request(f"http://127.0.0.1:{port}/mcp", data=json.dumps(body).encode(), headers=h)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            raw = r.read()
            return r.status, dict(r.headers), json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), json.loads(e.read() or b"null")


def test_http_round_trip_with_session_id(server):
    code, headers, body = post(server, rpc("initialize", {"protocolVersion": "2025-06-18"}))
    assert code == 200 and body["result"]["serverInfo"]["name"] == "pixelblaze-emulator-mapper"
    assert headers.get("Mcp-Session-Id")
    code, _, body = post(server, rpc("notifications/initialized", rid=None))
    assert code == 202 and body is None
    code, _, body = post(server, rpc("tools/call", {"name": "get_status", "arguments": {}}))
    assert code == 200 and not body["result"]["isError"]


def test_http_refuses_without_the_right_token(server):
    assert post(server, rpc("ping"), {"Authorization": ""})[0] == 401
    assert post(server, rpc("ping"), {"Authorization": "Bearer wrong"})[0] == 401


def test_http_refuses_web_pages_and_other_host_names(server):
    assert post(server, rpc("ping"), {"Origin": "https://evil.example"})[0] == 403
    assert post(server, rpc("ping"), {"Origin": "http://localhost:3000"})[0] == 200
    assert post(server, rpc("ping"), {"Host": "evil.example"})[0] == 403


def test_config_keeps_its_token_and_starts_off(tmp_path):
    c = McpConfig(tmp_path / "mcp.json")
    assert c.enabled is False and len(c.token) >= 32
    c.enabled = True
    c.save()
    again = McpConfig(tmp_path / "mcp.json")
    assert again.enabled and again.token == c.token and again.port == c.port


class PageWindow:
    """A window whose page answers tool calls the way mcpTools.ts does."""

    def __init__(self) -> None:
        self.api: Api | None = None

    def run_js(self, script: str) -> None:
        m = re.search(r'window\.pbMcp\.call\("(\w+)", "(\w+)", (\{.*?\})\)', script)
        assert m and self.api
        call_id, name, args = m.group(1), m.group(2), json.loads(m.group(3))
        answer = json.dumps({"text": f"{name} ran with {args}"})
        threading.Thread(target=self.api.mcp_result, args=(call_id, answer)).start()

    def evaluate_js(self, script: str) -> None:
        pass

    def create_file_dialog(self, *a: Any, **k: Any) -> None:
        return None


def test_bridge_hands_calls_to_the_page_and_waits(tmp_path):
    api = Api(data_dir=tmp_path)
    win = PageWindow()
    win.api = api
    api.attach(win)
    out = api._call_ui("play_pattern", {"id": "abc"}, 5)
    assert out == {"text": "play_pattern ran with {'id': 'abc'}"}
    assert api._mcp_pending == {}


def test_switching_the_connector_on_and_off(tmp_path):
    api = Api(data_dir=tmp_path)
    st = api.mcp_status()
    assert st["enabled"] is False and st["running"] is False
    api._mcp_config.port = free_port()
    st = api.mcp_set_enabled(True)
    try:
        assert st["running"] is True and st["url"].endswith("/mcp")
        old = st["token"]
        assert api.mcp_new_token()["token"] != old
    finally:
        st = api.mcp_set_enabled(False)
    assert st["running"] is False
    assert json.loads((tmp_path / "mcp.json").read_text())["enabled"] is False


def test_every_tool_has_a_page_handler():
    """Each tool in mcp_tools.py (except the guide, answered in Python) is implemented in mcpTools.ts."""
    from pathlib import Path

    ts = (Path(__file__).resolve().parents[1] / "web" / "src" / "app" / "mcpTools.ts").read_text(encoding="utf-8")
    for t in TOOLS:
        if t["name"] != "pixelblaze_guide":
            assert re.search(rf"\n  (async )?{t['name']}\(", ts), t["name"]


def test_show_tab_knows_every_tab_of_the_window():
    """show_tab offers exactly the tabs web/src/app/tabs.ts has (firmware 4's layout plus Map from videos)."""
    from pathlib import Path

    from pbmapper.mcp_tools import TABS

    ts = (Path(__file__).resolve().parents[1] / "web" / "src" / "app" / "tabs.ts").read_text(encoding="utf-8")
    block = re.search(r"export const TABS = \[(.*?)\] as const", ts, re.S)
    assert block is not None
    assert tuple(re.findall(r"'(\w+)'", block.group(1))) == TABS
    show = next(t for t in TOOLS if t["name"] == "show_tab")
    assert show["inputSchema"]["properties"]["tab"]["enum"] == list(TABS)
    for tab in ("playlist", "palettes", "controls", "wifi"):
        assert tab in TABS


def test_target_and_firmware_4_tools():
    """The target (Emulator or a Pixelblaze) can be seen and picked; firmware 4's speed, palette and mode have tools,
    and the one that can change a Pixelblaze waits for the user's answer in the window."""
    from pbmapper.mcp_tools import GUIDE, INSTRUCTIONS, timeout_for

    by_name = {t["name"]: t for t in TOOLS}
    target = by_name["set_target"]["inputSchema"]
    assert target["properties"]["target"]["enum"] == ["emulator", "pixelblaze"] and target["required"] == ["target"]
    assert "target" in by_name["get_status"]["description"]
    assert by_name["set_emulator_firmware"]["inputSchema"]["properties"]["mode"]["enum"] == ["fw3", "fw4"]
    assert by_name["list_palettes"]["annotations"]["readOnlyHint"]
    assert "asks the user" in by_name["set_speed_palette"]["description"]
    assert timeout_for("set_speed_palette") == 300.0  # may wait for the user's OK
    assert timeout_for("set_target") == 90.0  # may connect
    assert not any("wifi" in n and n != "set_device_wifi" for n in by_name)  # no new WiFi tool
    for word in ("set_target", "upper left", "set_speed_palette"):
        assert word in INSTRUCTIONS
    for word in ("set_emulator_firmware", "list_palettes", "Palettes", "Controls", "Playlist"):
        assert word in GUIDE
