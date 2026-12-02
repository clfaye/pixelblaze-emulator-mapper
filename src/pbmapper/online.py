"""The Pixelblaze online pattern library (patterns.electromage.com).

The app does not ship these patterns: their authors licensed them "for use with Pixelblaze" through
that site. Instead the user asks the app to download the ones they want into their own library, as the
device's own "Get Patterns" does. Only public, read-only requests are made and nothing about the user
is sent.
"""

from __future__ import annotations

import json
import urllib.request
from typing import Any

from pbmapper import __version__

SITE = "https://patterns.electromage.com"
_HEADERS = {"User-Agent": f"PixelblazeEmulatorMapper/{__version__}", "Accept": "application/json"}


class OnlineError(RuntimeError):
    """A user-facing problem reaching the online library."""


def _get(url: str, timeout: float) -> Any:
    req = urllib.request.Request(url, headers=_HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode("utf-8"))
    except (OSError, ValueError) as e:
        raise OnlineError(f"Couldn't reach the online pattern library: {e}") from e


def _pattern(item: Any) -> dict[str, Any] | None:
    """The fields the app uses, or None for an entry without usable code."""
    if not isinstance(item, dict):
        return None
    file = item.get("file") or {}
    sources = file.get("sources") or {}
    source = sources.get("main") if isinstance(sources, dict) else None
    if not isinstance(source, str) or not source.strip():
        return None
    preview = file.get("preview")
    features = (item.get("programMeta") or {}).get("features") or []
    return {
        "id": str(item.get("id", "")),
        "name": str(item.get("name") or file.get("name") or "Untitled")[:100],
        "votes": int(item.get("votes") or 0),
        "features": [str(f) for f in features if isinstance(f, str)],
        "source": source,
        "preview": f"data:image/jpeg;base64,{preview}" if isinstance(preview, str) and preview else "",
        "url": f"{SITE}/pattern/{item.get('id', '')}",
    }


def popular(limit: int = 100, timeout: float = 20.0) -> list[dict[str, Any]]:
    """The most popular patterns (by votes, as the site ranks them), with their code."""
    limit = max(1, min(int(limit), 300))
    data = _get(f"{SITE}/api/v1/patterns?order=popular&limit={limit}", timeout)
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        raise OnlineError("The online pattern library answered in a way this app doesn't understand.")
    return [p for p in (_pattern(i) for i in items) if p]
