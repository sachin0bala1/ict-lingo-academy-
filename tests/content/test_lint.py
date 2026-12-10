"""P2-11 lint (CA-M12): no raw HTML sinks in app code, no inline styles or scripts, CSP present.

Pure file checks (no browser). Written in P2-11 as tests/e2e/test_lint_no_raw_innerhtml.py
and moved to its PLAN §3.1 home (tests/content/test_lint.py) in the integration step.

* Every src/**/*.js file except src/core/dom.js must not use innerHTML, outerHTML,
  insertAdjacentHTML or document.write. Views render with setHtml(el, html`...`), and
  setHtml() throws on plain strings, so interpolations are escaped by default.
* Template markup in src/ and index.html must not contain inline style="" attributes or
  on*="" handler attributes: the CSP forbids both.
* index.html carries the Content-Security-Policy meta tag with the agreed directives.
"""
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SRC = REPO / "src"
DOM_HELPER = SRC / "core" / "dom.js"
INDEX = REPO / "index.html"

RAW_SINKS = re.compile(r"\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write\s*\(")
INLINE_STYLE = re.compile(r"""\sstyle\s*=\s*["'{$]""")
INLINE_HANDLER = re.compile(r"""<[^>]*\son[a-z]+\s*=\s*["']""", re.I)


def js_files():
    files = sorted(SRC.rglob("*.js"))
    assert files, "no JavaScript found under src/"
    return files


def offending_lines(path: Path, pattern: re.Pattern) -> list[str]:
    out = []
    for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if pattern.search(line):
            out.append(f"{path.relative_to(REPO).as_posix()}:{no}: {line.strip()[:120]}")
    return out


def test_no_raw_html_sinks_outside_dom_helper():
    bad = []
    for f in js_files():
        if f == DOM_HELPER:
            continue
        bad += offending_lines(f, RAW_SINKS)
    assert bad == [], "use setHtml(el, html`...`) from src/core/dom.js instead:\n" + "\n".join(bad)


def test_dom_helper_is_the_single_innerhtml_writer():
    text = DOM_HELPER.read_text(encoding="utf-8")
    assert len(re.findall(r"\.innerHTML\s*=", text)) == 1
    assert "instanceof SafeHtml" in text, "setHtml must refuse plain strings"


def test_no_inline_style_or_handler_attributes():
    bad = []
    for f in [*js_files(), INDEX]:
        bad += offending_lines(f, INLINE_STYLE)
        bad += offending_lines(f, INLINE_HANDLER)
    assert bad == [], "the CSP forbids inline style/on* attributes; set styles via el.style:\n" + "\n".join(bad)


def test_index_has_no_inline_scripts():
    html = INDEX.read_text(encoding="utf-8")
    scripts = re.findall(r"<script\b([^>]*)>(.*?)</script>", html, re.S | re.I)
    assert scripts, "index.html loads no script"
    for attrs, body in scripts:
        assert "src=" in attrs and body.strip() == "", f"inline script found: {attrs!r}"


def test_index_has_the_content_security_policy():
    html = INDEX.read_text(encoding="utf-8")
    m = re.search(r'<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"', html)
    assert m, "CSP meta tag missing"
    directives = {d.split()[0]: d.split()[1:] for d in (x.strip() for x in m.group(1).split(";")) if d}
    assert directives["default-src"] == ["'self'"]
    assert directives["script-src"] == ["'self'"]
    assert directives["style-src"] == ["'self'"], "no 'unsafe-inline' styles"
    assert directives["object-src"] == ["'none'"]
    assert directives["base-uri"] == ["'none'"]
    # frame-ancestors is ignored in a meta CSP (browsers log an error), so it is not used here;
    # the app frame-busts in src/main.js and hosting headers are a deploy-time concern.
    # Optional account sync (D10) adds a per-project Supabase host; nothing else is allowed.
    assert set(directives["connect-src"]) == {
        "'self'", "https://data-api.binance.vision", "https://api.binance.com",
        "https://*.supabase.co", "https://*.supabase.in",
    }
    assert "'unsafe-eval'" not in m.group(1) and "'unsafe-inline'" not in m.group(1)
    # the CSP must come before anything it should govern
    assert html.index("Content-Security-Policy") < html.index("<link rel=\"stylesheet\"")
