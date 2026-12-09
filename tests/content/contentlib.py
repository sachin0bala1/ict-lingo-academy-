"""Shared loaders and helpers for the content tests (tests/content, PLAN §3.4 tier 2).

Pure Python: no browser, no server. Everything is read from the files in the repo, so a
test never carries a hand-typed number from the content; prices, levels and thresholds
are derived from the JSON (or, for the legacy badge check and renderer limits, parsed from
src/app/app.js).

Since P3-10 the content tests run against the schemaVersion 2 curriculum:
content/curriculum.json (index, policy, badges, notices) and content/units/unit_N.json.
``units()``, ``lessons()``, ``exercises()``, ``guides()``, ``badges()``, ``notices()`` and
``policy()`` return v2 data. The legacy files (content/legacy/*.json) are still what the
running app reads until the loader switches; they stay reachable as ``legacy_*()`` for the
schema check, the converter round-trip test and the "what does the app link" checks.
"""
from __future__ import annotations

import json
import re
from fractions import Fraction
from functools import lru_cache
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CONTENT = REPO / "content"
LEGACY = CONTENT / "legacy"
SCHEMAS = CONTENT / "schemas"
CURRICULUM = CONTENT / "curriculum.json"
LEDGER = REPO / "docs" / "ledger" / "issues.json"
APP_JS = REPO / "src" / "app" / "app.js"
CONFIG_JS = REPO / "src" / "config.js"
INDEX_HTML = REPO / "index.html"
SCHEMA_JS = REPO / "src" / "core" / "schema.js"
CONVERTER = REPO / "tools" / "convert_content_v2.py"


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def _cached(path: str):
    return read_json(Path(path))


# --------------------------------------------------------------------------- v2 curriculum

def curriculum():
    """content/curriculum.json (schemaVersion 2 index)."""
    return _cached(str(CURRICULUM))


def unit_files() -> list[Path]:
    return [CONTENT / entry["file"] for entry in curriculum()["units"]]


def units():
    """v2 unit documents ({schemaVersion, unit, lessons}) in index order."""
    return [_cached(str(p)) for p in unit_files()]


def guides():
    """lesson id -> embedded guide (v2)."""
    return {lesson["id"]: lesson["guide"] for lesson in lessons()}


def badges():
    return curriculum()["badges"]


def notices():
    """v2 notice items (keyed like the legacy notices.json 'notices' object)."""
    return curriculum()["notices"]["items"]


def policy():
    return curriculum()["policy"]


def min_rr() -> Fraction:
    return num(policy()["risk"]["minRR"])


# --------------------------------------------------------------------------- legacy files (still served)

def legacy_units():
    return _cached(str(LEGACY / "units.json"))


def legacy_guides():
    return _cached(str(LEGACY / "guides.json"))


def legacy_badges():
    return _cached(str(LEGACY / "badges.json"))


def legacy_notices():
    return _cached(str(LEGACY / "notices.json"))


def legacy_policy():
    return _cached(str(LEGACY / "policy.json"))


def sources():
    return _cached(str(CONTENT / "sources.json"))


def windows():
    return _cached(str(CONTENT / "windows.json"))


def ledger():
    return _cached(str(LEDGER))


def schema(name: str):
    return _cached(str(SCHEMAS / name))


@lru_cache(maxsize=None)
def app_js() -> str:
    return APP_JS.read_text(encoding="utf-8")


@lru_cache(maxsize=None)
def converter():
    """tools/convert_content_v2.py imported as a module."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("convert_content_v2", CONVERTER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# --------------------------------------------------------------------------- walkers (v2)

def lessons():
    return [lesson for doc in units() for lesson in doc["lessons"]]


def exercises(kind: str | None = None):
    out = [ex for lesson in lessons() for ex in lesson["exercises"]]
    return [ex for ex in out if kind is None or ex["type"] == kind]


def charted_exercises():
    """Every exercise that draws candles (chart_spotter and trade_setup)."""
    return [ex for ex in exercises() if "chart" in ex]


def candles(ex):
    return ex["chart"]["candles"]


def overlays(ex):
    return ex["chart"]["overlays"]


def symbol(ex) -> str:
    return ex["chart"]["symbol"]


def is_correct(ex, option) -> bool:
    return option["id"] == ex["correct"]


def correct_option(ex):
    return next(o for o in ex["options"] if is_correct(ex, o))


def ui_step(ex) -> Fraction:
    return num(ex["uiStep"])


def source_ids() -> set[str]:
    return {s["id"] for s in sources()["sources"]}


def walk_key(obj, key, path="$"):
    """Yield (json_path, value) for every occurrence of ``key`` anywhere in ``obj``."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            p = f"{path}.{k}"
            if k == key:
                yield p, v
            yield from walk_key(v, key, p)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from walk_key(v, key, f"{path}[{i}]")


def norm_url(url: str) -> str:
    """Compare URLs without a trailing slash (S14 is registered with one, the app links
    it without)."""
    return url.rstrip("/")


def registry_urls() -> dict[str, str]:
    """Normalised URL -> source id, over url, alt_urls and redirects_to."""
    out = {}
    for src in sources()["sources"]:
        for url in [src["url"], *src.get("alt_urls", []), *([src["redirects_to"]] if "redirects_to" in src else [])]:
            out[norm_url(url)] = src["id"]
    return out


URL_RE = re.compile(r"https?://[^\s\"'<>`)]+")
NON_CONTENT_HOSTS = ("api.binance.com", "data-api.binance.vision", "cdn.", "fonts.googleapis.com", "fonts.gstatic.com")


def legacy_app_links() -> set[str]:
    """Normalised URLs the running legacy app links: guide sources plus literal links in
    src/app/app.js and index.html (CDNs and the market-data API excluded)."""
    links = {norm_url(g["sourceUrl"]) for g in legacy_guides().values()}
    for text in (app_js(), INDEX_HTML.read_text(encoding="utf-8")):
        for url in URL_RE.findall(text):
            if "${" in url or any(h in url for h in NON_CONTENT_HOSTS):
                continue
            links.add(norm_url(url))
    return links


# --------------------------------------------------------------------------- legacy app facts

def default_stats_keys() -> set[str]:
    """Keys of DEFAULT_STATE.stats in src/core/schema.js (P2-10 moved the default state
    there from src/app/app.js)."""
    text = SCHEMA_JS.read_text(encoding="utf-8")
    block = re.search(r"DEFAULT_STATE\s*=.*?^\}\);", text, re.S | re.M)
    assert block, "DEFAULT_STATE not found in src/core/schema.js"
    m = re.search(r"stats:\s*\{([^}]*)\}", block.group(0))
    assert m, "DEFAULT_STATE.stats block not found in src/core/schema.js"
    return set(re.findall(r"(\w+)\s*:", m.group(1)))


def precision_rr_badge_threshold() -> Fraction:
    """bestSetupRR threshold of the precision_rr badge check in src/app/app.js."""
    m = re.search(r"precision_rr\s*:\s*\(s\)\s*=>[^\n]*?bestSetupRR\s*>=\s*([0-9.]+)", app_js())
    assert m, "precision_rr badge check not found in src/app/app.js"
    return Fraction(m.group(1))


def legacy_sequence_slots() -> int | None:
    """Number of answer slots the legacy sequence renderer hard-codes (CA-m5), or None if
    the renderer no longer uses a fixed slot list."""
    m = re.search(r"\[([0-9,\s]+)\]\.slice\(0,\s*ex\.correctOrder\.length\)", app_js())
    return len(m.group(1).split(",")) if m else None


# --------------------------------------------------------------------------- prompt parsing
# Trade setups state their rules only in prose; these helpers read the stated
# levels back out of the prompt so the tests never hand-type them.

_NUM = r"(?<![\w.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
NUM_RE = re.compile(_NUM)
RANGE_RE = re.compile(_NUM + r"\s*[–—-]\s*" + _NUM)
RR_RE = re.compile(r"(?<![\w.])1:(\d+(?:\.\d+)?)")


def num(text) -> Fraction:
    return Fraction(str(text).replace(",", ""))


def prompt_numbers(prompt: str) -> set[Fraction]:
    return {num(n) for n in NUM_RE.findall(prompt)}


def stated_entry_zone(ex) -> tuple[Fraction, Fraction] | None:
    """First numeric range written in the prompt, e.g. '(20,020-20,040)' or '(5889-5895)'."""
    m = RANGE_RE.search(ex["prompt"])
    if not m:
        return None
    a, b = num(m.group(1)), num(m.group(2))
    return (min(a, b), max(a, b))


def stated_min_rr(ex) -> Fraction | None:
    m = RR_RE.search(ex["prompt"])
    return num(m.group(1)) if m else None


def stop_and_target_levels(ex) -> tuple[Fraction | None, Fraction | None]:
    """Stop level = the drawn overlay farthest on the loss side of the stated entry zone
    (OB origin / sweep high); target = the overlay farthest on the profit side."""
    zone = stated_entry_zone(ex)
    if zone is None:
        return None, None
    lo, hi = zone
    prices = [num(o["price"]) for o in overlays(ex)]
    below = [p for p in prices if p < lo]
    above = [p for p in prices if p > hi]
    if ex["direction"] == "long":
        return (min(below) if below else None), (max(above) if above else None)
    return (max(above) if above else None), (min(below) if below else None)


def rng(pair) -> tuple[Fraction, Fraction]:
    return num(pair[0]), num(pair[1])


def grid(lo: Fraction, hi: Fraction, step: Fraction) -> list[Fraction]:
    """Prices the UI can produce inside [lo, hi]: it rounds every click to a multiple of
    the step (v2 ``uiStep``; app.js: Math.round(price / tick) * tick)."""
    first = -((-lo) // step) * step  # ceil to the grid
    out, p = [], first
    while p <= hi:
        out.append(p)
        p += step
    return out


def best_rr_per_entry(ex):
    """For every entry the UI accepts, the best R:R reachable with a stop that obeys the
    stated stop rule (strictly beyond the stop level) and a target that obeys the stated
    target rule (at or beyond the target level), both inside the accepted ranges.
    Returns a list of (entry, best_rr or None)."""
    vr = ex["validRanges"]
    step = ui_step(ex)
    stop, target = stop_and_target_levels(ex)
    long = ex["direction"] == "long"
    sls = [p for p in grid(*rng(vr["sl"]), step) if (p < stop if long else p > stop)]
    tps = [p for p in grid(*rng(vr["tp"]), step) if (p >= target if long else p <= target)]
    out = []
    for entry in grid(*rng(vr["entry"]), step):
        best = None
        if sls and tps:
            sl = max(sls) if long else min(sls)          # tightest rule-abiding stop
            tp = max(tps) if long else min(tps)          # farthest accepted target
            risk, reward = abs(entry - sl), abs(tp - entry)
            if risk > 0 and ((tp > entry > sl) if long else (tp < entry < sl)):
                best = reward / risk
        out.append((entry, best))
    return out
