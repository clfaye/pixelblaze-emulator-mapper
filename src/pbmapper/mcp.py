"""The AI connector: a Model Context Protocol (MCP) server inside the app.

AI tools that speak MCP (Claude Code, Claude Desktop through ``mcp-remote``, Cursor, VS Code…) connect to
``http://127.0.0.1:<port>/mcp`` with the app's token and can then work the open window: read and write the
pattern library, try patterns in the emulator, look at the preview, set the map, and (each time with the
user's OK in the window) send patterns and maps to the connected Pixelblaze.

It is off until the user switches it on in Settings. It listens on this computer only, needs the token
(``Authorization: Bearer …``), refuses other Host names (DNS rebinding) and web pages' requests (Origin).

The transport is MCP's "Streamable HTTP" in its simplest form: each POST carries one JSON-RPC message and
gets one JSON reply (no server-sent events, no server-to-client requests). The tools themselves run in the
page (see web/src/app/mcpTools.ts); ``call_ui`` hands each call over and waits for the answer.
"""

from __future__ import annotations

import hmac
import json
import logging
import secrets
import threading
import uuid
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from pbmapper import __version__
from pbmapper.mcp_tools import GUIDE, INSTRUCTIONS, TOOLS, timeout_for

log = logging.getLogger(__name__)

CONFIG_FILE = "mcp.json"
DEFAULT_PORT = 48651
PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
MAX_BODY = 4 * 1024 * 1024

# call_ui(tool name, arguments, timeout seconds) -> {"text": str} | {"data": any} | {"image": b64png, "text": str}
#                                                   | {"error": str}
CallUi = Callable[[str, dict[str, Any], float], dict[str, Any]]


class McpConfig:
    """``mcp.json`` in the data folder: whether the connector is on, its port and its token."""

    def __init__(self, path: Path | None) -> None:
        self.path = path
        self.enabled = False
        self.port = DEFAULT_PORT
        self.token = ""
        if path and path.exists():
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
                self.enabled = bool(raw.get("enabled", False))
                port = int(raw.get("port", DEFAULT_PORT))
                self.port = port if 1024 <= port <= 65535 else DEFAULT_PORT
                self.token = str(raw.get("token", ""))
            except (ValueError, OSError, AttributeError):
                log.warning("ignoring unreadable %s", path)
        if len(self.token) < 32:
            self.token = new_token()

    def save(self) -> None:
        if not self.path:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"enabled": self.enabled, "port": self.port, "token": self.token}, indent=1), encoding="utf-8"
        )
        tmp.replace(self.path)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def tool_result(out: dict[str, Any]) -> dict[str, Any]:
    """What a tool handed back (from the page) as an MCP ``tools/call`` result."""
    if "error" in out:
        return {"content": [{"type": "text", "text": str(out["error"])}], "isError": True}
    content: list[dict[str, Any]] = []
    if out.get("text"):
        content.append({"type": "text", "text": str(out["text"])})
    if "data" in out:
        content.append({"type": "text", "text": json.dumps(out["data"], indent=1, ensure_ascii=False)})
    if out.get("image"):
        content.append({"type": "image", "data": out["image"], "mimeType": out.get("mimeType", "image/png")})
    if not content:
        content.append({"type": "text", "text": "Done."})
    return {"content": content, "isError": False}


class McpHandler:
    """JSON-RPC for MCP, independent of HTTP (tested on its own)."""

    def __init__(self, call_ui: CallUi) -> None:
        self.call_ui = call_ui

    def handle(self, msg: Any) -> dict[str, Any] | None:
        """One JSON-RPC message in; the reply, or None for a notification."""
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
            return _error(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid request")
        method: str = msg["method"]
        if "id" not in msg:  # a notification (initialized, cancelled…): nothing to answer
            return None
        rid = msg["id"]
        params = msg.get("params") or {}
        if not isinstance(params, dict):
            return _error(rid, -32602, "params must be an object")
        try:
            if method == "initialize":
                return _ok(rid, self._initialize(params))
            if method == "ping":
                return _ok(rid, {})
            if method == "tools/list":
                return _ok(rid, {"tools": TOOLS})
            if method == "tools/call":
                return _ok(rid, self._call(params))
            if method in ("resources/list", "resources/templates/list"):
                return _ok(rid, {"resources": [], "resourceTemplates": []})
            if method == "prompts/list":
                return _ok(rid, {"prompts": []})
            return _error(rid, -32601, f"Unknown method: {method}")
        except Exception as e:  # a tool bug must not take the connector down
            log.exception("MCP %s failed", method)
            return _error(rid, -32603, f"Internal error: {e}")

    def _initialize(self, params: dict[str, Any]) -> dict[str, Any]:
        asked = params.get("protocolVersion")
        version = asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
        client = (params.get("clientInfo") or {}).get("name", "an MCP client")
        log.info("MCP client connected: %s (protocol %s)", client, version)
        return {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {
                "name": "pixelblaze-emulator-mapper",
                "title": "Pixelblaze Emulator Mapper",
                "version": __version__,
            },
            "instructions": INSTRUCTIONS,
        }

    def _call(self, params: dict[str, Any]) -> dict[str, Any]:
        name = params.get("name")
        args = params.get("arguments") or {}
        if not isinstance(name, str) or not isinstance(args, dict):
            return tool_result({"error": "tools/call needs a tool name and an arguments object"})
        if not any(t["name"] == name for t in TOOLS):
            return tool_result({"error": f"There is no tool called {name}."})
        if name == "pixelblaze_guide":
            return tool_result({"text": GUIDE})
        log.info("MCP tool %s", name)
        return tool_result(self.call_ui(name, args, timeout_for(name)))


def _ok(rid: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rid, "result": result}


def _error(rid: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": message}}


def _local_origin(origin: str) -> bool:
    for prefix in ("http://127.0.0.1", "http://localhost", "https://127.0.0.1", "https://localhost"):
        if origin == prefix or origin.startswith(prefix + ":"):
            return True
    return False


class McpServer:
    """The HTTP side: 127.0.0.1 only, token required, one JSON reply per POST."""

    def __init__(self, call_ui: CallUi, port: int, token: str) -> None:
        self.handler = McpHandler(call_ui)
        self.port = port
        self.token = token
        self._httpd: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def running(self) -> bool:
        return self._httpd is not None

    def start(self) -> None:
        """Start listening. Raises OSError (e.g. the port is in use)."""
        if self._httpd:
            return
        server = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            server_version = "PixelblazeEmulatorMapper-MCP"

            def log_message(self, format: str, *args: Any) -> None:
                log.debug("MCP http: " + format, *args)

            def _send(self, code: int, body: dict[str, Any] | None = None, extra: dict[str, str] | None = None) -> None:
                data = json.dumps(body).encode("utf-8") if body is not None else b""
                self.send_response(code)
                if body is not None:
                    self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in (extra or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def _allowed(self) -> bool:
                host = (self.headers.get("Host") or "").lower()
                if host not in (f"127.0.0.1:{server.port}", f"localhost:{server.port}"):
                    self._send(403, {"error": "This connector only answers on 127.0.0.1."})
                    return False
                origin = self.headers.get("Origin")
                if origin and not _local_origin(origin):
                    self._send(403, {"error": "Requests from web pages are not allowed."})
                    return False
                auth = self.headers.get("Authorization") or ""
                given = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
                if not given or not hmac.compare_digest(given.encode(), server.token.encode()):
                    self._send(
                        401,
                        {
                            "error": "Missing or wrong token. Copy it from Pixelblaze Emulator Mapper > Settings > AI connector."
                        },
                    )
                    return False
                if self.path.split("?")[0].rstrip("/") != "/mcp":
                    self._send(404, {"error": "The MCP endpoint is /mcp."})
                    return False
                return True

            def do_POST(self) -> None:
                if not self._allowed():
                    return
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > MAX_BODY:
                    self._send(400, {"error": "Bad request body."})
                    return
                try:
                    msg = json.loads(self.rfile.read(length))
                except ValueError:
                    self._send(400, _error(None, -32700, "Parse error"))
                    return
                extra: dict[str, str] = {}
                if isinstance(msg, dict) and msg.get("method") == "initialize":
                    extra["Mcp-Session-Id"] = uuid.uuid4().hex
                if isinstance(msg, list):  # a batch (older protocol versions)
                    replies = [r for r in (server.handler.handle(m) for m in msg) if r is not None]
                    if replies:
                        data = json.dumps(replies).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                    else:
                        self._send(202)
                    return
                reply = server.handler.handle(msg)
                if reply is None:
                    self._send(202, None, extra)
                else:
                    self._send(200, reply, extra)

            def do_GET(self) -> None:
                if self._allowed():
                    self._send(405, {"error": "This server sends no event stream; POST JSON-RPC to /mcp."})

            def do_DELETE(self) -> None:
                if self._allowed():
                    self._send(200, {})

        httpd = ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        httpd.daemon_threads = True
        self._httpd = httpd
        self._thread = threading.Thread(target=httpd.serve_forever, name="mcp-server", daemon=True)
        self._thread.start()
        log.info("AI connector listening on http://127.0.0.1:%d/mcp", self.port)

    def stop(self) -> None:
        if not self._httpd:
            return
        self._httpd.shutdown()
        self._httpd.server_close()
        self._httpd = None
        log.info("AI connector stopped")
