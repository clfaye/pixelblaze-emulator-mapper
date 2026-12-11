"""ElectroMage's documentation for the Reference pane (Edit and Mapper tabs), read from electromage.com.

The app doesn't ship ElectroMage's text: when the user opens the Reference pane, the page is read from
electromage.com, as a browser would, and only its article is kept. Everything that isn't plain document
markup is dropped (scripts, styles, frames, event handlers, unknown attributes); links are made absolute
and open in the browser; the page's own #anchors are renamed so they can't clash with the app's ids.
A copy is kept in the app's data folder so the pane still works offline; it is read again when older
than a week. Only the pages in ``PAGES`` can be read. Nothing about the user is sent.
"""

from __future__ import annotations

import html
import json
import time
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from pbmapper import __version__

SITE = "https://electromage.com"
PAGES = {
    "language-reference": "Pixelblaze Language Reference (firmware 4)",
    "language-reference-v3": "Pixelblaze Language Reference (firmware 3)",
    "intro-to-mapping": "Intro to Mapping",
}
MAX_AGE_S = 7 * 24 * 3600
ID_PREFIX = "em-"
_HEADERS = {"User-Agent": f"PixelblazeEmulatorMapper/{__version__}", "Accept": "text/html"}

_KEEP = {
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "a", "ul", "ol", "li", "code", "pre", "em", "strong", "b", "i",
    "u", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "img", "br", "hr", "blockquote", "div", "span",
    "sup", "sub", "dl", "dt", "dd", "kbd", "small", "figure", "figcaption", "caption",
}  # fmt: skip
_VOID = {"img", "br", "hr"}
_DROP_WITH_CONTENT = {"script", "style", "iframe", "object", "embed", "noscript", "svg", "form", "button", "template"}
_ATTRS = {"href", "src", "alt", "title", "id", "colspan", "rowspan"}


class DocsError(RuntimeError):
    """A user-facing problem reading ElectroMage's documentation."""


class _Article(HTMLParser):
    """Keeps the contents of the element whose class includes ``em-docs-content``, cleaned."""

    def __init__(self, base: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base = base
        self.out: list[str] = []
        self.depth = 0  # >0 inside the article (counting nested elements)
        self.drop = 0  # >0 inside an element dropped with its content
        self.done = False

    def _attrs(self, tag: str, attrs: list[tuple[str, str | None]]) -> str:
        parts = []
        for name, value in attrs:
            if name not in _ATTRS or value is None:
                continue
            if name == "id":
                value = ID_PREFIX + value
            elif name in ("href", "src"):
                if value.startswith("#"):
                    value = "#" + ID_PREFIX + value[1:]
                else:
                    value = urllib.parse.urljoin(self.base, value)
                    if urllib.parse.urlparse(value).scheme not in ("http", "https"):
                        continue  # javascript:, data: and the like
            parts.append(f' {name}="{html.escape(value, quote=True)}"')
        if tag == "a" and any(n == "href" and v and not v.startswith("#") for n, v in attrs):
            parts.append(' target="_blank" rel="noopener noreferrer"')
        if tag == "img":
            parts.append(' loading="lazy"')
        return "".join(parts)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.done:
            return
        if self.depth == 0:
            classes = (dict(attrs).get("class") or "").split()
            if "em-docs-content" in classes:
                self.depth = 1
            return
        if tag not in _VOID:
            self.depth += 1
        if self.drop or tag in _DROP_WITH_CONTENT:
            if tag not in _VOID:
                self.drop += 1
            return
        if tag in _KEEP:
            self.out.append(f"<{tag}{self._attrs(tag, attrs)}>")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.depth and not self.drop and not self.done and tag in _KEEP:
            self.out.append(f"<{tag}{self._attrs(tag, attrs)}>")

    def handle_endtag(self, tag: str) -> None:
        if self.done or self.depth == 0 or tag in _VOID:
            return
        self.depth -= 1
        if self.depth == 0:
            self.done = True
            return
        if self.drop:
            self.drop -= 1
            return
        if tag in _KEEP:
            self.out.append(f"</{tag}>")

    def handle_data(self, data: str) -> None:
        if self.depth and not self.drop and not self.done:
            self.out.append(html.escape(data, quote=False))


def article(page_html: str, base: str) -> str:
    """The cleaned article of an ElectroMage docs page ('' if it has none)."""
    p = _Article(base)
    p.feed(page_html)
    p.close()
    return "".join(p.out).strip()


def _fetch(slug: str, timeout: float) -> str:
    url = f"{SITE}/docs/{slug}"
    req = urllib.request.Request(url, headers=_HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            charset = res.headers.get_content_charset() or "utf-8"
            text: str = res.read().decode(charset, errors="replace")
    except OSError as e:
        raise DocsError(f"Couldn't reach electromage.com: {e}") from e
    body = article(text, url)
    if not body:
        raise DocsError(
            "electromage.com answered, but the page had no documentation in it (its layout may have changed)."
        )
    return body


def reference(slug: str, cache_dir: Path | None, timeout: float = 15.0) -> dict[str, Any]:
    """One of ``PAGES``: {slug, title, url, html, fetched (epoch s), cached (bool: an older copy, not read now)}."""
    if slug not in PAGES:
        raise DocsError(f"Not one of the documentation pages the app reads: {slug!r}.")
    url = f"{SITE}/docs/{slug}"
    path = cache_dir / f"{slug}.json" if cache_dir else None
    saved: dict[str, Any] | None = None
    if path and path.exists():
        try:
            saved = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            saved = None
    if saved and time.time() - float(saved.get("fetched", 0)) < MAX_AGE_S:
        return {**saved, "cached": False}
    try:
        body = _fetch(slug, timeout)
    except DocsError:
        if saved:
            return {**saved, "cached": True}  # offline: the last copy, marked as such
        raise
    out = {"slug": slug, "title": PAGES[slug], "url": url, "html": body, "fetched": time.time()}
    if path:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(out), encoding="utf-8")
        except OSError:
            pass  # no copy kept: it's read again next time
    return {**out, "cached": False}
