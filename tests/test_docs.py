"""ElectroMage's documentation for the Reference pane (pbmapper.docs): the article is kept, cleaned, and cached."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from pbmapper import docs

PAGE = """<html><head><script>alert(1)</script><style>p{}</style></head><body>
<nav><a href="/docs/x">Menu</a></nav>
<div class="em-col em-docs-content"><h1 id="top">Title</h1>
<p onclick="steal()">See <a href="#fn">the note</a>, <a href="/docs/language-reference-v3">v3</a> and
<a href="javascript:alert(1)">this</a>.</p>
<script>bad()</script><iframe src="https://x"></iframe><svg><path d="M0"></path></svg>
<div><img src="/img/map.png" alt="A map"><br></div>
<p id="fn" style="color:red">Note &amp; more \u2019</p><table><tr><td colspan="2">a</td></tr></table>
</div><footer>Footer text</footer></body></html>"""


def test_article_keeps_the_docs_and_drops_everything_else() -> None:
    a = docs.article(PAGE, "https://electromage.com/docs/language-reference")
    for gone in ("<script", "alert", "bad()", "<iframe", "<svg", "onclick", "style=", "Menu", "Footer", "javascript"):
        assert gone not in a, gone
    assert '<h1 id="em-top">Title</h1>' in a
    assert '<a href="#em-fn">the note</a>' in a  # in-page links follow the renamed ids
    assert 'href="https://electromage.com/docs/language-reference-v3" target="_blank"' in a
    assert '<img src="https://electromage.com/img/map.png" alt="A map" loading="lazy">' in a
    assert '<p id="em-fn">Note &amp; more \u2019</p>' in a
    assert '<td colspan="2">a</td>' in a


def test_only_known_pages(tmp_path: Path) -> None:
    with pytest.raises(docs.DocsError):
        docs.reference("../../etc", tmp_path)


def test_reference_is_cached_and_used_offline(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def fetch(slug: str, timeout: float) -> str:
        calls.append(slug)
        return "<p>fresh</p>"

    monkeypatch.setattr(docs, "_fetch", fetch)
    first = docs.reference("intro-to-mapping", tmp_path)
    assert first["html"] == "<p>fresh</p>" and not first["cached"]
    assert docs.reference("intro-to-mapping", tmp_path)["html"] == "<p>fresh</p>"
    assert calls == ["intro-to-mapping"]  # the second read came from the copy

    # A week later and offline: the old copy, marked as such.
    path = tmp_path / "intro-to-mapping.json"
    saved = json.loads(path.read_text(encoding="utf-8"))
    saved["fetched"] = time.time() - docs.MAX_AGE_S - 10
    path.write_text(json.dumps(saved), encoding="utf-8")

    def offline(slug: str, timeout: float) -> str:
        raise docs.DocsError("Couldn't reach electromage.com: offline")

    monkeypatch.setattr(docs, "_fetch", offline)
    old = docs.reference("intro-to-mapping", tmp_path)
    assert old["cached"] and old["html"] == "<p>fresh</p>"
    with pytest.raises(docs.DocsError):
        docs.reference("language-reference", tmp_path)  # nothing saved and offline
