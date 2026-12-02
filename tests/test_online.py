"""The online pattern library client, against canned answers (no network)."""

import io
import json

import pytest

from pbmapper import online


def _answer(monkeypatch, payload, seen=None):
    def fake_urlopen(req, timeout):
        if seen is not None:
            seen.append(req)
        if isinstance(payload, Exception):
            raise payload
        return io.BytesIO(json.dumps(payload).encode())

    monkeypatch.setattr(online.urllib.request, "urlopen", fake_urlopen)


def test_popular_patterns_keep_code_preview_and_features(monkeypatch):
    seen = []
    items = [
        {
            "id": "abc",
            "name": "KITT",
            "votes": 64,
            "file": {"sources": {"main": "export function render(i) {}"}, "preview": "AAAA"},
            "programMeta": {"features": ["1D", "sound"]},
        },
        {"id": "nocode", "name": "Empty", "file": {"sources": {}}},
        "junk",
    ]
    _answer(monkeypatch, {"total": 3, "items": items}, seen)
    got = online.popular(30)
    assert len(got) == 1
    assert got[0]["name"] == "KITT" and got[0]["features"] == ["1D", "sound"] and got[0]["votes"] == 64
    assert got[0]["preview"] == "data:image/jpeg;base64,AAAA"
    url = seen[0].full_url
    assert url.endswith("/api/v1/patterns?order=popular&limit=30") and url.startswith(online.SITE)
    assert "PixelblazeEmulatorMapper" in seen[0].get_header("User-agent")


def test_unreachable_or_odd_answers_are_explained(monkeypatch):
    _answer(monkeypatch, OSError("offline"))
    with pytest.raises(online.OnlineError, match="Couldn't reach"):
        online.popular()
    _answer(monkeypatch, {"something": "else"})
    with pytest.raises(online.OnlineError, match="doesn't understand"):
        online.popular()
