"""Extract the legacy curriculum literals (UNITS, LESSON_GUIDES, BADGES) to JSON (P2-08).

Mechanical, no hand edits: the source text of the three ``const`` declarations is
cut out of the v0-legacy ``index.html`` (read with ``git show``), evaluated in
headless Microsoft Edge (Playwright, ``channel="msedge"``) and serialised with
``JSON.stringify``. Output:

    content/legacy/units.json    <- UNITS
    content/legacy/guides.json   <- LESSON_GUIDES
    content/legacy/badges.json   <- BADGES without the ``check`` functions

``BADGES[*].check`` are functions, which JSON cannot hold. They stay in code
(``BADGE_CHECKS`` in src/legacy/app.js); ``--check`` and the E2E test
``tests/e2e/test_legacy_content.py`` verify each one is copied there verbatim.
Any other value JSON would silently change (functions, undefined, NaN/Infinity,
non-plain objects) aborts the extraction.

Usage (from the repo root, with the dev venv):
    .venv/Scripts/python tools/extract_content.py            # write the three files
    .venv/Scripts/python tools/extract_content.py --check    # exit 1 if they differ
    .venv/Scripts/python tools/extract_content.py --source path/to/index.html

This is a one-time migration tool. After content fixes land in content/legacy/
(P2-18) the files are expected to differ from v0-legacy; do not re-run it to
"refresh" them.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "content" / "legacy"
APP_JS = REPO_ROOT / "src" / "legacy" / "app.js"
DEFAULT_REF = "v0-legacy"
NAMES = (("units", "UNITS"), ("guides", "LESSON_GUIDES"), ("badges", "BADGES"))

# Runs in the browser. Evaluates the declarations, reports anything that
# JSON.stringify would drop or change, and returns the JSON text.
EVAL_JS = r"""
(src) => {
  const v = new Function(src + '\nreturn { UNITS, LESSON_GUIDES, BADGES };')();
  const problems = [];
  const walk = (x, path) => {
    if (typeof x === 'function') {
      if (!/^BADGES\[\d+\]\.check$/.test(path)) problems.push(path + ': function');
      return;
    }
    if (x === undefined) { problems.push(path + ': undefined'); return; }
    if (typeof x === 'number' && !Number.isFinite(x)) { problems.push(path + ': ' + x); return; }
    if (typeof x === 'bigint' || typeof x === 'symbol') { problems.push(path + ': ' + typeof x); return; }
    if (x === null || typeof x !== 'object') return;
    const proto = Object.getPrototypeOf(x);
    if (Array.isArray(x)) { x.forEach((y, i) => walk(y, `${path}[${i}]`)); return; }
    if (proto !== Object.prototype) { problems.push(path + ': non-plain object'); return; }
    for (const k of Object.keys(x)) walk(x[k], path ? `${path}.${k}` : k);
  };
  walk(v, '');
  const checks = v.BADGES.map(b => [b.id, String(b.check)]);
  const badges = v.BADGES.map(({ check, ...rest }) => rest);
  return {
    problems,
    checks,
    json: {
      units: JSON.stringify(v.UNITS),
      guides: JSON.stringify(v.LESSON_GUIDES),
      badges: JSON.stringify(badges),
    },
  };
}
"""


def legacy_html(ref: str = DEFAULT_REF) -> str:
    """index.html at git ``ref`` (raises RuntimeError if git or the ref is unavailable)."""
    try:
        out = subprocess.run(["git", "-C", str(REPO_ROOT), "show", f"{ref}:index.html"],
                             capture_output=True, check=True)
    except (OSError, subprocess.CalledProcessError) as exc:
        raise RuntimeError(f"cannot read {ref}:index.html with git: {exc}") from exc
    return out.stdout.decode("utf-8")


def literal_block(html: str) -> str:
    """Source text from ``const UNITS = [`` to the end of ``const BADGES = [...];``."""
    html = html.replace("\r\n", "\n")
    start = html.find("\n    const UNITS = [\n")
    badges = html.find("\n    const BADGES = [\n")
    if start < 0 or badges < start:
        raise ValueError("UNITS / BADGES declarations not found")
    end = html.find("\n    ];\n", badges)
    if end < 0:
        raise ValueError("end of BADGES not found")
    block = html[start + 1:end + len("\n    ];")]
    decls = re.findall(r"^    (?:const|let|var|function)\s+([A-Za-z_$][\w$]*)", block, re.M)
    if decls != ["UNITS", "LESSON_GUIDES", "BADGES"]:
        raise ValueError(f"unexpected top-level declarations in the literal block: {decls}")
    return block


def evaluate(page, block: str) -> dict:
    """Evaluate ``block`` in a Playwright page. Returns
    ``{"data": {"units":..., "guides":..., "badges":...}, "checks": [[id, src], ...]}``."""
    res = page.evaluate(EVAL_JS, block)
    if res["problems"]:
        raise ValueError("values JSON cannot represent: " + "; ".join(res["problems"]))
    data = {name: json.loads(text) for name, text in res["json"].items()}
    return {"data": data, "checks": res["checks"]}


def dump(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2) + "\n"


def missing_checks(checks: list, app_js_text: str) -> list[str]:
    """Badge ids whose legacy ``check`` source is not in app.js as ``<id>: <source>``."""
    return [bid for bid, src in checks if f"{bid}: {src}" not in app_js_text]


def extract(html: str) -> dict:
    from playwright.sync_api import sync_playwright
    channel = os.environ.get("ICTLINGO_BROWSER_CHANNEL", "msedge")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=channel, headless=True)
        try:
            page = browser.new_page()
            page.goto("about:blank")
            return evaluate(page, literal_block(html))
        finally:
            browser.close()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--ref", default=DEFAULT_REF, help="git ref to read index.html from (default v0-legacy)")
    ap.add_argument("--source", help="read this index.html instead of the git ref")
    ap.add_argument("--check", action="store_true", help="do not write; exit 1 if the files differ")
    args = ap.parse_args(argv)

    html = Path(args.source).read_text(encoding="utf-8") if args.source else legacy_html(args.ref)
    res = extract(html)
    status = 0
    for name, _const in NAMES:
        path = OUT_DIR / f"{name}.json"
        text = dump(res["data"][name])
        if args.check:
            same = path.exists() and json.loads(path.read_text(encoding="utf-8")) == res["data"][name]
            print(f"{path.relative_to(REPO_ROOT).as_posix()}: {'OK' if same else 'DIFFERS'}")
            status |= 0 if same else 1
        else:
            OUT_DIR.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8", newline="\n")
            print(f"wrote {path.relative_to(REPO_ROOT).as_posix()} ({len(text.encode('utf-8'))} bytes)")
    if APP_JS.exists():
        missing = missing_checks(res["checks"], APP_JS.read_text(encoding="utf-8"))
        if missing:
            print(f"BADGE_CHECKS in src/legacy/app.js missing or changed for: {', '.join(missing)}")
            status |= 1 if args.check else 0
        else:
            print(f"BADGE_CHECKS: all {len(res['checks'])} check functions present verbatim in src/legacy/app.js")
    return status


if __name__ == "__main__":
    sys.exit(main())
