"""Shared fixtures for the ICT Lingo E2E / characterization suite.

* Serves the repo root with ``tests/devserver.py`` on a free 127.0.0.1 port
  (in-process thread: nothing left running on Windows if a test crashes).
* Drives the installed Microsoft Edge through Python Playwright
  (``channel="msedge"``; no browser download). Override with
  ``ICTLINGO_BROWSER_CHANNEL=chrome`` and ``ICTLINGO_HEADED=1``.
* **All network outside the local server is intercepted** (see ``NetworkMock``)
  so every test is deterministic and offline-safe:
    - ``cdn.tailwindcss.com/3.4.17`` (legacy only, CA-B4) is served from a local
      cache outside the repo (downloaded once; ``ICTLINGO_TEST_CACHE`` overrides
      the location);
    - canvas-confetti is replaced by a stub that counts calls;
    - Google Fonts CSS is replaced by an empty stylesheet;
    - Binance: ``api.binance.com`` answers HTTP 451 with no CORS header (what
      this machine really gets, CA-B5) and ``data-api.binance.vision`` answers
      200 with ``fixtures/klines_btcusdt_15m.json``;
    - any other host is aborted and recorded in ``app.unexpected_requests``.
* ``app`` fixture: one fresh browser context per test (isolated localStorage)
  plus helpers. Console errors and page errors are collected. The first-run honesty
  notice is pre-acknowledged (``make_app(first_run=True)`` keeps it).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.request
import warnings
from pathlib import Path
from typing import Callable
from urllib.parse import urlsplit

import pytest

TESTS_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = TESTS_DIR.parent
FIXTURES = Path(__file__).resolve().parent / "fixtures"
sys.path.insert(0, str(TESTS_DIR))

from devserver import serve_in_thread  # noqa: E402

from playwright.sync_api import Page, Route, sync_playwright  # noqa: E402

LEGACY_KEY = "ict_lingo_v1"
V2_KEY = "ictlingo:v2:state"  # planned key (PLAN §3.5); helpers read it first if present
# P2-19 first-run honesty notice: acknowledged under its own key (src/config.js
# HONESTY_NOTICE). Contexts made by ``make_app`` pre-acknowledge it on every navigation
# so the notice does not cover the app in tests about other things; pass
# ``make_app(first_run=True)`` to see the real first-run behaviour.
HONESTY_ACK_KEY = "ictlingo:v2:honesty-ack"
HONESTY_ACK_SCRIPT = (
    "try { if (!localStorage.getItem('%s')) localStorage.setItem('%s', '999'); } catch (e) {}"
    % (HONESTY_ACK_KEY, HONESTY_ACK_KEY)
)

TAILWIND_CDN = "https://cdn.tailwindcss.com/3.4.17"
# sha256 of the file served on 2026-12-08 (last-modified 2026-11-24). The CDN may
# regenerate the file; a mismatch only warns, because it is still 3.4.17.
TAILWIND_KNOWN_SHA256 = "176e894661aa9cdc9a5cba6c720044cbbf7b8bd80d1c9a142a7c24b1b6c50d15"
CONFETTI_STUB = (
    "window.__confettiCalls = 0;"
    "window.confetti = function () { window.__confettiCalls += 1; return Promise.resolve(); };"
)

DEFAULT_TIMEOUT_MS = int(os.environ.get("ICTLINGO_TIMEOUT_MS", "5000"))


# --------------------------------------------------------------------------- options
def pytest_addoption(parser):
    parser.addoption("--app-url", default=None,
                     help="Test an already running app (e.g. the Pages URL) instead of "
                          "starting the local server. Must point at the folder holding index.html.")


# --------------------------------------------------------------------------- cache
def _cache_dir() -> Path:
    d = Path(os.environ.get("ICTLINGO_TEST_CACHE") or Path(tempfile.gettempdir()) / "ictlingo-test-cache")
    d.mkdir(parents=True, exist_ok=True)
    return d


def cached_asset(url: str, known_sha256: str | None = None) -> bytes:
    """Return ``url``'s bytes from the local cache, downloading once if needed."""
    name = hashlib.sha1(url.encode()).hexdigest()[:16] + "_" + re.sub(r"[^A-Za-z0-9._-]", "_", url)[-60:]
    path = _cache_dir() / name
    if not path.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "ictlingo-tests/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (fixed https URL)
            data = resp.read()
        tmp = path.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(path)
    data = path.read_bytes()
    if known_sha256:
        got = hashlib.sha256(data).hexdigest()
        if got != known_sha256:
            warnings.warn(f"{url}: cached sha256 {got} differs from known {known_sha256}", stacklevel=2)
    return data


# --------------------------------------------------------------------------- network
def klines_fixture() -> list:
    return json.loads((FIXTURES / "klines_btcusdt_15m.json").read_text(encoding="utf-8"))


class NetworkMock:
    """Context-level router for every request that does not go to the app server."""

    CORS = {"Access-Control-Allow-Origin": "*"}

    def __init__(self, app_url: str):
        parts = urlsplit(app_url)
        self.origin = f"{parts.scheme}://{parts.netloc}"
        self.third_party: list[str] = []          # every non-local request URL (B4)
        self.unexpected_requests: list[str] = []  # hosts we do not know -> aborted
        self.feed_requests: list[str] = []
        self.block_all_third_party = False        # B4 offline simulation
        # Feed behaviour; tests may replace these with their own callables(route).
        self.feed_handler: Callable[[Route], None] | None = None

    def is_local(self, url: str) -> bool:
        return url.startswith((self.origin + "/", "data:", "blob:", "about:")) or url == self.origin

    # default feed behaviour mirrors this machine (CA-B5)
    def default_feed(self, route: Route) -> None:
        url = route.request.url
        if "data-api.binance.vision" in url:
            route.fulfill(status=200, content_type="application/json", headers=self.CORS,
                          body=json.dumps(klines_fixture()))
        else:  # api.binance.com and mirrors: geo-blocked, no CORS header
            route.fulfill(status=451, content_type="application/json",
                          body='{"code":0,"msg":"Service unavailable from a restricted location."}')

    def handle(self, route: Route) -> None:
        url = route.request.url
        self.third_party.append(url)
        if self.block_all_third_party:
            route.abort("internetdisconnected")
            return
        if url.startswith(TAILWIND_CDN):
            try:
                body = cached_asset(TAILWIND_CDN, TAILWIND_KNOWN_SHA256)
            except Exception as exc:  # pragma: no cover - only without network and cache
                self.unexpected_requests.append(f"{url} (cache unavailable: {exc})")
                route.abort("internetdisconnected")
                return
            route.fulfill(status=200, content_type="text/javascript", body=body)
        elif "canvas-confetti" in url:
            route.fulfill(status=200, content_type="text/javascript", body=CONFETTI_STUB)
        elif url.startswith("https://fonts.googleapis.com/"):
            route.fulfill(status=200, content_type="text/css", body="/* fonts stubbed in tests */")
        elif url.startswith("https://fonts.gstatic.com/"):
            route.fulfill(status=204, body="")
        elif re.match(r"https://[^/]*binance[^/]*/", url):
            self.feed_requests.append(url)
            (self.feed_handler or self.default_feed)(route)
        else:
            self.unexpected_requests.append(url)
            route.abort("blockedbyclient")


# --------------------------------------------------------------------------- app helper
class App:
    def __init__(self, page: Page, url: str, net: NetworkMock):
        self.page = page
        self.url = url.rstrip("/")
        self.index = f"{self.url}/index.html"
        self.net = net
        self.console_errors: list[dict] = []
        self.page_errors: list[str] = []
        page.on("console", self._on_console)
        page.on("pageerror", lambda exc: self.page_errors.append(str(exc)))

    def _on_console(self, msg) -> None:
        if msg.type == "error":
            loc = msg.location or {}
            self.console_errors.append({"text": msg.text, "url": loc.get("url", "")})

    # -- errors ---------------------------------------------------------------
    def clear_errors(self) -> None:
        self.console_errors.clear()
        self.page_errors.clear()

    def errors(self, ignore_favicon: bool = True) -> list[str]:
        """Page errors + console errors. The legacy favicon 404 (CA-m14) is
        ignored by default and covered by its own xfail test."""
        out = list(self.page_errors)
        for e in self.console_errors:
            if ignore_favicon and "favicon.ico" in (e["url"] + e["text"]):
                continue
            out.append(e["text"])
        return out

    # -- navigation and state -------------------------------------------------
    def goto(self, state: dict | None = None, raw: str | None = None) -> None:
        """Open the app. ``state`` (dict) or ``raw`` (string) is written to the
        legacy key first, on a blank same-origin page, so the app boots from it."""
        if state is not None or raw is not None:
            self.page.goto(f"{self.url}/tests/e2e/fixtures/blank.html")
            value = raw if raw is not None else json.dumps(state)
            self.page.evaluate("([k, v]) => { localStorage.clear(); localStorage.setItem(k, v); }",
                               [LEGACY_KEY, value])
        self.page.goto(self.index)
        self.wait_booted()

    def reload(self) -> None:
        self.page.reload()
        self.wait_booted()

    def wait_booted(self) -> None:
        """Since P2-08 the app fetches content/legacy/*.json (top-level await) before it
        boots, and the load event does not wait for that. src/legacy/app.js sets
        <html data-app-boot="done|error"> once its boot code has run (also when boot
        throws), so wait for it before interacting."""
        self.page.wait_for_selector("#app-main", state="attached")
        self.page.wait_for_selector("html[data-app-boot]", state="attached")

    def state(self) -> dict | None:
        return self.page.evaluate(
            "([a, b]) => { const r = localStorage.getItem(a) ?? localStorage.getItem(b);"
            " return r === null ? null : JSON.parse(r); }", [V2_KEY, LEGACY_KEY])

    # -- UI helpers -----------------------------------------------------------
    def tab(self, name: str) -> None:
        self.page.locator(f"#nav-{name}").click()

    def main_text(self) -> str:
        return self.page.locator("#app-main").inner_text()

    def open_lesson(self, lesson_id: str, force: bool = False) -> None:
        self.page.locator(f'[data-lesson-id="{lesson_id}"]').click(force=force)

    def overlay_visible(self) -> bool:
        return self.page.locator("#lesson-overlay").is_visible()

    def stage_text(self) -> str:
        return self.page.locator("#lesson-stage").inner_text()

    def question_label(self) -> str | None:
        m = re.search(r"(?i)question (\d+)/(\d+)", self.stage_text())
        return f"{m.group(1)}/{m.group(2)}" if m else None

    def pick_option(self, opt_id: str) -> None:
        self.page.locator(f'.mc-opt-btn[data-opt-id="{opt_id}"]').click()

    def pick_candle(self, idx: int) -> None:
        self.page.locator(f'#exercise-chart-svg .candle-group[data-idx="{idx}"]').click()

    def pick_sequence(self, steps: list[str]) -> None:
        for s in steps:
            self.page.locator(".seq-add-btn", has_text=s).first.click()

    def submit(self) -> None:
        self.page.locator("#lesson-submit-btn").click()

    def cont(self) -> None:
        self.page.locator("#lesson-continue-btn").click()

    def answer(self, kind: str, value) -> None:
        """Answer the current exercise (mouse only), submit and continue."""
        {"mc": self.pick_option, "candle": self.pick_candle, "seq": self.pick_sequence}[kind](value)
        self.submit()
        self.cont()

    def modal_text(self) -> str:
        loc = self.page.locator("#modal-card")
        return loc.inner_text() if self.page.locator("#modal-backdrop").is_visible() else ""

    def wait_modal(self, text: str) -> None:
        self.page.locator("#modal-card", has_text=text).wait_for(state="visible")

    def toast_text(self) -> str:
        return self.page.locator("#toast-container").inner_text()


# --------------------------------------------------------------------------- fixtures
@pytest.fixture(scope="session")
def app_url(pytestconfig):
    external = pytestconfig.getoption("--app-url")
    if external:
        yield external.rstrip("/")
        return
    with serve_in_thread(REPO_ROOT) as url:
        yield url


@pytest.fixture(scope="session")
def browser():
    channel = os.environ.get("ICTLINGO_BROWSER_CHANNEL", "msedge")
    headed = os.environ.get("ICTLINGO_HEADED") == "1"
    with sync_playwright() as p:
        b = p.chromium.launch(channel=channel, headless=not headed)
        yield b
        b.close()


@pytest.fixture
def make_app(browser, app_url):
    """Factory: ``make_app(**context_kwargs)`` -> App with its own context."""
    contexts = []

    def _make(first_run: bool = False, **ctx_kwargs) -> App:
        net = NetworkMock(app_url)
        ctx = browser.new_context(**ctx_kwargs)
        ctx.set_default_timeout(DEFAULT_TIMEOUT_MS)
        if not first_run:
            ctx.add_init_script(HONESTY_ACK_SCRIPT)
        ctx.route(lambda url: not net.is_local(url), net.handle)
        contexts.append(ctx)
        return App(ctx.new_page(), app_url, net)

    yield _make
    for ctx in contexts:
        ctx.close()


@pytest.fixture
def app(make_app) -> App:
    return make_app(viewport={"width": 1280, "height": 900}, accept_downloads=True)
