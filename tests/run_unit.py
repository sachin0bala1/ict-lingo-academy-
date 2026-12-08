"""Run the browser unit tests (tests/unit/*.test.js) in headless Edge.

    py -3.12 tests/run_unit.py                      # all tests/unit/*.test.js
    .venv/Scripts/python tests/run_unit.py          # same, with Playwright
    py -3.12 tests/run_unit.py --files a.test.js    # paths relative to tests/unit/
    py -3.12 tests/run_unit.py --engine dump-dom    # no Playwright needed

Serves the repo on a free 127.0.0.1 port (in-process; always shut down),
opens tests/unit/index.html?files=..., waits for the harness, and parses the
summary line. ``msedge --dump-dom`` always exits 0, so success is decided ONLY
by finding ``ALL PASS n/n`` with n > 0 and no FAIL lines.

Exit codes: 0 all tests pass; 1 any test failed (or no tests); 2 the runner
itself could not run (browser missing, page never finished).

Engines: ``playwright`` (default when importable; Python Playwright driving the
installed Edge with channel="msedge", also reports console errors) or
``dump-dom`` (stdlib only: ``msedge --headless=new --dump-dom``).
"""
from __future__ import annotations

import argparse
import html
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
UNIT_DIR = HERE / "unit"
sys.path.insert(0, str(HERE))

from devserver import serve_in_thread  # noqa: E402

SUMMARY_RE = re.compile(r"^(ALL PASS (\d+)/(\d+)|FAILED (\d+)/(\d+).*)$", re.M)
EDGE_CANDIDATES = [
    os.environ.get("ICTLINGO_EDGE", ""),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
]


def discover() -> list[str]:
    return sorted(p.name for p in UNIT_DIR.glob("*.test.js"))


def page_url(base: str, files: list[str]) -> str:
    return f"{base}/tests/unit/index.html?files=" + quote(",".join(files), safe=",./_-")


def parse(text: str) -> tuple[bool, str]:
    """Return (all_pass, summary). Strict: needs 'ALL PASS n/n', n>0, no FAIL lines."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")  # dump-dom on Windows emits CRLF
    m = SUMMARY_RE.search(text)
    if not m:
        return False, "NO RESULT (harness output not found)"
    summary = m.group(1)
    if m.group(2) is not None:
        passed, total = int(m.group(2)), int(m.group(3))
        fail_lines = re.findall(r"^FAIL ", text, re.M)
        return (total > 0 and passed == total and not fail_lines), summary
    return False, summary


# ------------------------------------------------------------------ engines
def run_playwright(url: str, timeout_s: float, channel: str) -> tuple[str, list[str]]:
    from playwright.sync_api import sync_playwright

    console: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=channel, headless=True)
        try:
            page = browser.new_page()
            page.on("console", lambda m: console.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
            page.on("pageerror", lambda e: console.append(f"pageerror: {e}"))
            page.goto(url)
            page.wait_for_function("window.__TEST_RESULTS__ && window.__TEST_RESULTS__.done === true",
                                   timeout=timeout_s * 1000)
            text = page.locator("#out").inner_text()
        finally:
            browser.close()
    return text, console


def find_edge() -> str | None:
    for c in EDGE_CANDIDATES:
        if c and Path(c).is_file():
            return c
    return shutil.which("msedge") or shutil.which("microsoft-edge")


def run_dump_dom(url: str, timeout_s: float) -> tuple[str, list[str]]:
    edge = find_edge()
    if not edge:
        raise RuntimeError("Microsoft Edge not found (set ICTLINGO_EDGE to msedge.exe)")
    profile = tempfile.mkdtemp(prefix="ictlingo-edge-")
    budget_ms = int(timeout_s * 1000)
    cmd = [edge, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
           "--disable-extensions", f"--user-data-dir={profile}",
           f"--virtual-time-budget={budget_ms}", "--dump-dom", url]
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout_s + 60)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
    dom = proc.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n")
    m = re.search(r'<pre id="out">(.*?)</pre>', dom, re.S)
    return (html.unescape(m.group(1)) if m else dom), []


# ------------------------------------------------------------------ main
def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except AttributeError:  # pragma: no cover
            pass
    ap = argparse.ArgumentParser(description="Run tests/unit in headless Edge.")
    ap.add_argument("--files", help="comma-separated test files relative to tests/unit/ (default: all *.test.js)")
    ap.add_argument("--engine", choices=["auto", "playwright", "dump-dom"], default="auto")
    ap.add_argument("--channel", default=os.environ.get("ICTLINGO_BROWSER_CHANNEL", "msedge"),
                    help="Playwright browser channel (default msedge)")
    ap.add_argument("--timeout", type=float, default=60.0, help="seconds to wait for the page (default 60)")
    ap.add_argument("--quiet", action="store_true", help="print only the summary and failures")
    args = ap.parse_args(argv)

    files = [f.strip() for f in args.files.split(",") if f.strip()] if args.files else discover()
    if not files:
        print("FAILED 0/0 (no tests/unit/*.test.js files found)")
        return 1

    engine = args.engine
    if engine == "auto":
        try:
            import playwright  # noqa: F401
            engine = "playwright"
        except ImportError:
            engine = "dump-dom"

    try:
        with serve_in_thread(REPO_ROOT) as base:
            url = page_url(base, files)
            if engine == "playwright":
                text, console = run_playwright(url, args.timeout, args.channel)
            else:
                text, console = run_dump_dom(url, args.timeout)
    except Exception as exc:  # browser missing, timeout, ...
        print(f"RUNNER ERROR ({engine}): {type(exc).__name__}: {exc}".splitlines()[0])
        return 2

    ok, summary = parse(text)
    if args.quiet:
        lines = [summary] + [ln for ln in text.splitlines() if ln.startswith("FAIL ") or ln.startswith("     ")]
        print("\n".join(lines))
    else:
        print(f"[run_unit] engine={engine} files={len(files)}")
        print(text.rstrip())
    if console:
        print("\n[run_unit] browser console:")
        for c in console:
            print("  " + c)
    if summary.startswith("NO RESULT"):
        print(summary)
        return 2
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
