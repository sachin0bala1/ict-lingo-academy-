#!/usr/bin/env python3
"""Convert the legacy curriculum (content/legacy/*.json) to schemaVersion 2 (task P3-10).

    py -3.12 tools/convert_content_v2.py            # write content/curriculum.json + content/units/*.json
    py -3.12 tools/convert_content_v2.py --check    # exit 1 if the files on disk differ from the build
    py -3.12 tools/convert_content_v2.py --changes  # list every field the P3-10 fixes change (ledger ids)

Pipeline (each stage is a pure function, imported by tests/content/test_convert_v2.py):

  1. load_legacy()   units, guides, badges, notices, policy (content/legacy) + content/sources.json
  2. convert()       LOSSLESS mapping to the v2 shape (PLAN §3.2):
                       * one document per unit (content/units/unit_N.json), guide embedded in its lesson
                       * colour token ("emerald") instead of Tailwind class strings (bannerBg /
                         badgeColor are a fixed function of the token, checked here)
                       * guide link by source id (the URL comes from content/sources.json)
                       * MC: options [{id, text, why}] + "correct": id (no isCorrect flags)
                       * charts grouped under "chart" with a dataProvenance object per chart
                       * trade setups: "uiStep" (was tickSize), "instrument", and no per-item minRR:
                         the minimum R:R is the single policy value in content/curriculum.json
                       * lesson "kind": standard | checkpoint (was type: standard | boss)
                     to_legacy() is its exact inverse (tests prove to_legacy(convert(x)) == x).
  3. apply_fixes()   the P3-10 content fixes, each a declared old -> new edit tied to a ledger id
                     (CU-14..CU-27, CA-M3 data rebalance, G1 inline-citation ids). An edit whose
                     "old" value is no longer in the data aborts the build, so a fix can never be
                     applied to text it was not written for.

The converter is a one-off migration tool: once the app reads v2 and content/legacy/ is
deleted, the v2 files become the source of truth and --check is retired.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "content"
LEGACY = CONTENT / "legacy"
UNITS_DIR = CONTENT / "units"
INDEX_FILE = CONTENT / "curriculum.json"

SCHEMA_VERSION = 2
COLOR_TOKENS = ("emerald", "sky", "amber", "violet", "rose")
MISSING = object()


# ============================================================================ colour tokens

def unit_classes(token: str) -> dict:
    """The Tailwind class strings the legacy app stored per unit, as a function of the token.
    Content no longer carries them; the view layer owns this map (see report to Frontend)."""
    return {
        "bannerBg": f"from-{token}-600/25 to-{token}-900/10 border-{token}-500/40",
        "badgeColor": f"text-{token}-400",
    }


# ============================================================================ load

def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_legacy(root: Path = ROOT) -> dict:
    legacy = root / "content" / "legacy"
    return {
        "units": read_json(legacy / "units.json"),
        "guides": read_json(legacy / "guides.json"),
        "badges": read_json(legacy / "badges.json"),
        "notices": read_json(legacy / "notices.json"),
        "policy": read_json(legacy / "policy.json"),
        "sources": read_json(root / "content" / "sources.json"),
    }


def norm_url(url: str) -> str:
    return url.rstrip("/")


def source_urls(src: dict) -> list[str]:
    return [src["url"], *src.get("alt_urls", []), *([src["redirects_to"]] if "redirects_to" in src else [])]


def url_to_source_id(sources: dict) -> dict[str, str]:
    return {norm_url(u): s["id"] for s in sources["sources"] for u in source_urls(s)}


# ============================================================================ legacy -> v2 (lossless)

# Mapped badge conditions: the legacy BADGE_CHECKS functions in src/app/app.js, written as
# data (PLAN §3.1: "rules are data; the evaluator is code"). tests/content parse app.js and
# check these stay equal; {"policy": "minRR"} resolves to policy.risk.minRR.
BADGE_RULES = {
    "first_lesson": {"all": [{"path": "progression.completedLessons", "countGte": 1}]},
    "liquidity_hunter": {"all": [{"path": "stats.liquiditySpotted", "gte": 3}]},
    "fvg_sniper": {"all": [{"path": "stats.fvgsSpotted", "gte": 2}]},
    "precision_rr": {"all": [{"path": "stats.setupsCompleted", "gte": 1},
                             {"path": "stats.bestSetupRR", "gte": {"policy": "minRR"}}]},
    "boss_slayer": {"all": [{"path": "progression.bossClearedUnitIds", "countGte": 1}]},
    "xp_250": {"all": [{"path": "profile.xp", "gte": 250}]},
}

# Pass thresholds: user decision U2 (PLAN §7.1a); same values as src/config.js PASS_THRESHOLDS
# (tests/content check the two agree).
PASS_POLICY = {
    "standard": 0.6,
    "checkpoint": 0.8,
    "basis": "User decision U2 (2026-12-08): 80% for checkpoint (boss) lessons, 60% for standard lessons.",
    "belowThreshold": "No completion, no unlock, no badge; XP scales with accuracy (no full lesson XP).",
}

LESSON_KIND = {"standard": "standard", "boss": "checkpoint"}
LESSON_TYPE = {v: k for k, v in LESSON_KIND.items()}


def _instrument(symbol: str, policy: dict) -> str:
    sym = symbol.split()[0]
    if sym not in policy["instruments"]:
        raise ValueError(f"trade setup symbol {symbol!r}: instrument {sym!r} not in policy.instruments")
    return sym


def _provenance(value: str) -> dict:
    if value != "illustrative":
        raise ValueError(f"unexpected legacy dataProvenance {value!r} (only 'illustrative' exists in v0.2)")
    return {"kind": "illustrative"}


def convert_exercise(ex: dict, policy: dict) -> dict:
    kind = ex["type"]
    out = {"id": ex["id"], "type": kind, "prompt": ex["prompt"]}
    if kind == "multiple_choice":
        correct = [o["id"] for o in ex["options"] if o["isCorrect"] is True]
        if len(correct) != 1:
            raise ValueError(f"{ex['id']}: {len(correct)} correct options")
        out["options"] = [{"id": o["id"], "text": o["text"], "why": o["why"]} for o in ex["options"]]
        out["correct"] = correct[0]
        extra = set(ex) - {"id", "type", "prompt", "options"}
    elif kind == "sequence":
        out["correctOrder"] = list(ex["correctOrder"])
        out["explanation"] = ex["explanation"]
        extra = set(ex) - {"id", "type", "prompt", "correctOrder", "explanation"}
    elif kind in ("chart_spotter", "trade_setup"):
        chart = {
            "symbol": ex["symbol"],
            "candles": [dict(c) for c in ex["candles"]],
            "overlays": [dict(o) for o in ex["overlays"]],
            "dataProvenance": _provenance(ex["dataProvenance"]),
        }
        if kind == "chart_spotter":
            out["chart"] = chart
            out["target"] = dict(ex["target"])
            extra = set(ex) - {"id", "type", "prompt", "symbol", "candles", "overlays", "target",
                               "statKey", "explanation", "dataProvenance"}
        else:
            vr = ex["validRanges"]
            if vr["minRR"] != policy["risk"]["min_rr"]:
                raise ValueError(f"{ex['id']}: minRR {vr['minRR']} != policy {policy['risk']['min_rr']}")
            out["direction"] = ex["direction"]
            out["instrument"] = _instrument(ex["symbol"], policy)
            out["chart"] = chart
            out["uiStep"] = ex["tickSize"]
            out["validRanges"] = {"entry": list(vr["entry"]), "sl": list(vr["sl"]), "tp": list(vr["tp"])}
            extra = set(ex) - {"id", "type", "prompt", "direction", "symbol", "candles", "overlays",
                               "tickSize", "validRanges", "statKey", "explanation", "dataProvenance"}
        if "statKey" in ex:
            out["statKey"] = ex["statKey"]
        out["explanation"] = ex["explanation"]
    else:
        raise ValueError(f"{ex['id']}: unknown exercise type {kind!r}")
    if extra:
        raise ValueError(f"{ex['id']}: unmapped legacy fields {sorted(extra)}")
    return out


def convert_guide(lesson_id: str, g: dict, url_ids: dict) -> dict:
    extra = set(g) - {"summary", "rules", "invalidation", "sourceLabel", "sourceUrl", "sources"}
    if extra:
        raise ValueError(f"guide {lesson_id}: unmapped fields {sorted(extra)}")
    link_id = url_ids.get(norm_url(g["sourceUrl"]))
    if link_id is None:
        raise ValueError(f"guide {lesson_id}: sourceUrl {g['sourceUrl']} is not in content/sources.json")
    sources = list(g.get("sources", []))
    if link_id not in sources:
        raise ValueError(f"guide {lesson_id}: linked source {link_id} missing from sources {sources}")
    return {
        "summary": g["summary"],
        "rules": list(g["rules"]),
        "invalidation": [g["invalidation"]],
        "link": {"source": link_id, "label": g["sourceLabel"]},
        "sources": sources,
    }


def convert(legacy: dict) -> dict:
    """Lossless legacy -> v2. Returns {"index": curriculum.json, "units": {unit_id: unit doc}}."""
    policy, guides = legacy["policy"], legacy["guides"]
    url_ids = url_to_source_id(legacy["sources"])
    used_guides = set()
    units, index_units = {}, []
    for unit in legacy["units"]:
        token = unit["color"]
        if token not in COLOR_TOKENS:
            raise ValueError(f"{unit['id']}: colour {token!r} is not a known token")
        cls = unit_classes(token)
        if (unit["bannerBg"], unit["badgeColor"]) != (cls["bannerBg"], cls["badgeColor"]):
            raise ValueError(f"{unit['id']}: class strings are not the standard function of {token!r}")
        extra = set(unit) - {"id", "number", "title", "level", "color", "bannerBg", "badgeColor",
                             "description", "lessons"}
        if extra:
            raise ValueError(f"{unit['id']}: unmapped fields {sorted(extra)}")
        lessons = []
        for lesson in unit["lessons"]:
            extra = set(lesson) - {"id", "title", "icon", "type", "xpReward", "exercises"}
            if extra:
                raise ValueError(f"{lesson['id']}: unmapped fields {sorted(extra)}")
            if lesson["id"] not in guides:
                raise ValueError(f"{lesson['id']}: no guide")
            used_guides.add(lesson["id"])
            lessons.append({
                "id": lesson["id"],
                "kind": LESSON_KIND[lesson["type"]],
                "title": lesson["title"],
                "icon": lesson["icon"],
                "xpReward": lesson["xpReward"],
                "guide": convert_guide(lesson["id"], guides[lesson["id"]], url_ids),
                "exercises": [convert_exercise(ex, policy) for ex in lesson["exercises"]],
            })
        units[unit["id"]] = {
            "schemaVersion": SCHEMA_VERSION,
            "unit": {
                "id": unit["id"],
                "number": unit["number"],
                "title": unit["title"],
                "level": unit["level"],
                "color": token,
                "description": unit["description"],
            },
            "lessons": lessons,
        }
        index_units.append({
            "id": unit["id"],
            "number": unit["number"],
            "file": f"units/{unit['id']}.json",
            "lessons": [lesson["id"] for lesson in lessons],
        })
    orphan = set(guides) - used_guides
    if orphan:
        raise ValueError(f"guides without a lesson: {sorted(orphan)}")

    risk = policy["risk"]
    extra = set(policy) - {"schemaVersion", "status", "task", "description", "risk", "instruments"}
    if extra:
        raise ValueError(f"policy.json: unmapped fields {sorted(extra)}")
    for b in legacy["badges"]:
        if set(b) - {"id", "icon", "title", "desc"}:
            raise ValueError(f"badge {b['id']}: unmapped fields")
        if b["id"] not in BADGE_RULES:
            raise ValueError(f"badge {b['id']}: no rule mapped")
    notices = legacy["notices"]
    index = {
        "schemaVersion": SCHEMA_VERSION,
        "description": ("ICT Lingo curriculum index (schemaVersion 2, PLAN §3.2): unit order and files, "
                        "the single content policy (minimum R:R, pass thresholds, OTE band, instrument "
                        "ticks), badges (rules as data) and the honesty/labelling notices. Lesson, guide "
                        "and exercise content lives in the unit files listed under 'units'."),
        "generatedBy": "tools/convert_content_v2.py (task P3-10) from content/legacy/*.json plus the P3-10 fixes",
        "units": index_units,
        "policy": {
            "risk": {
                "minRR": risk["min_rr"],
                "minRRLabel": risk["min_rr_label"],
                "appliesTo": list(risk["applies_to"]),
                "notes": risk["notes"],
            },
            "pass": copy.deepcopy(PASS_POLICY),
            "instruments": copy.deepcopy(policy["instruments"]),
        },
        "badges": [{**b, "rule": copy.deepcopy(BADGE_RULES[b["id"]])} for b in legacy["badges"]],
        "notices": {
            "lastReviewed": notices["last_reviewed"],
            "rules": notices["description"],
            "items": copy.deepcopy(notices["notices"]),
        },
    }
    return {"index": index, "units": units}


# ============================================================================ v2 -> legacy (inverse)

def to_legacy(v2: dict, sources: dict) -> dict:
    """Inverse of convert(): rebuild the legacy documents from a v2 build. Used by the round-trip
    test, and usable as an adapter. Guide URLs come from the registry (normalised compare: the
    registry stores S14 with a trailing slash)."""
    by_id = {s["id"]: s for s in sources["sources"]}
    index = v2["index"]
    min_rr = index["policy"]["risk"]["minRR"]
    units, guides = [], {}
    for entry in index["units"]:
        doc = v2["units"][entry["id"]]
        u = doc["unit"]
        lessons = []
        for lesson in doc["lessons"]:
            exs = []
            for ex in lesson["exercises"]:
                kind = ex["type"]
                out = {"id": ex["id"], "type": kind}
                if kind == "multiple_choice":
                    out["prompt"] = ex["prompt"]
                    out["options"] = [{"id": o["id"], "text": o["text"], "isCorrect": o["id"] == ex["correct"],
                                       "why": o["why"]} for o in ex["options"]]
                elif kind == "sequence":
                    out.update(prompt=ex["prompt"], correctOrder=list(ex["correctOrder"]),
                               explanation=ex["explanation"])
                else:
                    ch = ex["chart"]
                    if kind == "trade_setup":
                        out["direction"] = ex["direction"]
                    out["symbol"] = ch["symbol"]
                    out["prompt"] = ex["prompt"]
                    out["candles"] = [dict(c) for c in ch["candles"]]
                    out["overlays"] = [dict(o) for o in ch["overlays"]]
                    if kind == "chart_spotter":
                        out["target"] = dict(ex["target"])
                    else:
                        out["tickSize"] = ex["uiStep"]
                        vr = ex["validRanges"]
                        out["validRanges"] = {"entry": list(vr["entry"]), "sl": list(vr["sl"]),
                                              "tp": list(vr["tp"]), "minRR": min_rr}
                    if "statKey" in ex:
                        out["statKey"] = ex["statKey"]
                    out["explanation"] = ex["explanation"]
                    out["dataProvenance"] = ch["dataProvenance"]["kind"]
                exs.append(out)
            lessons.append({"id": lesson["id"], "title": lesson["title"], "icon": lesson["icon"],
                            "type": LESSON_TYPE[lesson["kind"]], "xpReward": lesson["xpReward"], "exercises": exs})
            g = lesson["guide"]
            guides[lesson["id"]] = {
                "summary": g["summary"],
                "rules": list(g["rules"]),
                "invalidation": " ".join(g["invalidation"]),
                "sourceLabel": g["link"]["label"],
                "sourceUrl": by_id[g["link"]["source"]]["url"],
                "sources": list(g["sources"]),
            }
        units.append({"id": u["id"], "number": u["number"], "title": u["title"], "level": u["level"],
                      "color": u["color"], **unit_classes(u["color"]), "description": u["description"],
                      "lessons": lessons})
    pol = index["policy"]
    return {
        "units": units,
        "guides": guides,
        "badges": [{k: b[k] for k in ("id", "icon", "title", "desc")} for b in index["badges"]],
        "notices": copy.deepcopy(index["notices"]["items"]),
        "policy": {
            "risk": {"min_rr": pol["risk"]["minRR"], "min_rr_label": pol["risk"]["minRRLabel"],
                     "applies_to": list(pol["risk"]["appliesTo"]), "notes": pol["risk"]["notes"]},
            "instruments": copy.deepcopy(pol["instruments"]),
        },
    }


def legacy_payload(legacy: dict) -> dict:
    """The content part of the legacy documents (file wrappers such as policy/notices
    schemaVersion, status and task are file metadata, not content)."""
    return {
        "units": legacy["units"],
        "guides": legacy["guides"],
        "badges": legacy["badges"],
        "notices": legacy["notices"]["notices"],
        "policy": {"risk": legacy["policy"]["risk"], "instruments": legacy["policy"]["instruments"]},
    }


# ============================================================================ addressing

def find(v2: dict, ident: str):
    """Return the unit doc / lesson / exercise with this id (unit ids address the 'unit' block)."""
    if ident == "policy":
        return v2["index"]["policy"]
    if ident in v2["units"]:
        return v2["units"][ident]["unit"]
    for doc in v2["units"].values():
        for lesson in doc["lessons"]:
            if lesson["id"] == ident:
                return lesson
            for ex in lesson["exercises"]:
                if ex["id"] == ident:
                    return ex
    raise KeyError(ident)


_TOKEN = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)(?:\[([^\]]+)\])?")


def resolve(v2: dict, ref: str):
    """'u2_l4_e2.options[c].why' -> (container, key). Option lists are indexed by option id."""
    ident, _, rest = ref.partition(".")
    node = find(v2, ident)
    parts = rest.split(".")
    for i, part in enumerate(parts):
        m = _TOKEN.fullmatch(part)
        if not m:
            raise KeyError(f"{ref}: bad path segment {part!r}")
        name, idx = m.groups()
        last = i == len(parts) - 1
        if idx is None:
            if last:
                return node, name
            node = node[name]
            continue
        seq = node[name]
        if idx.isdigit():
            pos = int(idx)
        else:
            pos = next(j for j, o in enumerate(seq) if o.get("id") == idx)
        if last:
            return seq, pos
        node = seq[pos]
    raise KeyError(ref)


def get(v2: dict, ref: str):
    container, key = resolve(v2, ref)
    if isinstance(container, dict):
        return container.get(key, MISSING)
    return container[key]


# ============================================================================ P3-10 fixes

class Edit:
    """One declared edit: the value at ``ref`` must equal ``old`` (MISSING = key absent)."""

    def __init__(self, ledger: str, ref: str, old, new):
        self.ledger, self.ref, self.old, self.new = ledger, ref, old, new

    def apply(self, v2: dict, log: list):
        container, key = resolve(v2, self.ref)
        current = container.get(key, MISSING) if isinstance(container, dict) else container[key]
        if current is not self.old and current != self.old:
            raise ValueError(f"{self.ledger} {self.ref}: expected {self.old!r}, found {current!r}")
        container[key] = copy.deepcopy(self.new)
        log.append((self.ledger, self.ref))


OTE_POLICY = {
    "low": 0.62,
    "high": 0.79,
    "sweetSpot": 0.705,
    "sources": ["S4", "S5", "S6"],
    "note": ("ICT's Optimal Trade Entry band as the app's cited third-party sources give it "
             "(retracement of the dealing-range leg). An ICT convention, not evidence of an edge "
             "(backtest claim T6). Content that states an OTE band or level uses these values."),
}

ETL = "ET (New York)"

EDITS: list[Edit] = [
    # ---------------------------------------------------------------- CU-14: OTE 0.62-0.79
    Edit("CU-14", "policy.ote", MISSING, OTE_POLICY),
    Edit("CU-14", "unit_2.description",
         "Master Fair Value Gaps (BISI/SIBI), 50% Consequent Encroachment, Inversion FVGs, Order vs. Breaker Blocks, and the 0.618–0.786 OTE zone.",
         "Learn the ICT vocabulary for Fair Value Gaps (BISI/SIBI), 50% Consequent Encroachment, Inversion FVGs, Order vs. Breaker Blocks, and the 0.62–0.79 OTE zone."),
    Edit("CU-14", "u2_l4.title", "Premium, Discount & OTE (0.618–0.786)", "Premium, Discount & OTE (0.62–0.79)"),
    Edit("CU-14", "u2_l4.guide.summary",
         "Anchor a Fibonacci retracement across an impulse dealing range (0.0 at impulse end, 1.0 at origin). 50% is Equilibrium: buy only in Discount (<50%) and sell only in Premium (>50%). Optimal Trade Entry (OTE) sits at 0.618–0.786 (sweet spot 0.705).",
         "Anchor a Fibonacci retracement across an impulse dealing range (0.0 at impulse end, 1.0 at origin). 50% is Equilibrium: ICT teaches buying only in Discount (<50%) and selling only in Premium (>50%). Optimal Trade Entry (OTE) is the 0.62–0.79 retracement band (sweet spot 0.705), as the cited third-party sources give it. It is a convention, not a tested edge."),
    Edit("CU-14", "u2_l4.guide.rules[0]", "Bullish OTE = Discount (<50%) between 0.618 and 0.786.",
         "Bullish OTE = Discount (<50%) between the 0.62 and 0.79 retracements."),
    Edit("CU-14", "u2_l4.guide.rules[1]", "Stop-loss belongs beyond the 1.0 swing origin, not inside 0.786.",
         "Stop-loss belongs beyond the 1.0 swing origin, not inside the 0.62–0.79 band."),
    Edit("CU-14", "u2_boss.guide.summary",
         "Combine Order Blocks, BISI/SIBI, and 0.618–0.786 OTE in Discount/Premium to build high R:R trade setups with structural invalidation.",
         "Combine Order Blocks, BISI/SIBI, and the 0.62–0.79 OTE band in Discount/Premium to plan practice trade setups with structural invalidation and at least the app's 1:2 minimum R:R."),
    Edit("CU-14", "u2_l4_e1.options[a].text",
         "In Discount (below 50% Equilibrium), specifically inside the 0.618–0.786 retracement (sweet spot 0.705)",
         "In Discount (below 50% Equilibrium), specifically inside the 0.62–0.79 retracement (sweet spot 0.705)"),
    Edit("CU-14", "u2_l4_e1.options[a].why",
         "Correct! Smart Money buys in Discount (<50%), with OTE concentrated between 0.618 and 0.786.",
         "Correct in ICT terms: ICT teaches buying in Discount (<50%), with the OTE band between the 0.62 and 0.79 retracements (S4, S5, S6). A convention, not a tested edge."),
    Edit("CU-14", "u2_l4_e1.options[c].why",
         "0.500 is the boundary of Discount/Premium; OTE is deeper at 0.618–0.786, and SL belongs beyond 1.0.",
         "0.500 is the boundary of Discount/Premium; OTE is deeper at 0.62–0.79, and SL belongs beyond 1.0."),
    Edit("CU-14", "u2_l4_e2.options[d].why",
         "Placing SL inside the 0.786 OTE zone (1.08214) cuts the trade short before full mitigation.",
         "A stop at 1.0825 sits inside the OTE band (the 0.79 level is 1.0821) and above the 1.0800 origin, so an ordinary retracement through the band can stop you out before the setup is invalidated."),
    Edit("CU-14", "u2_b1.prompt",
         "Place a LONG Trade Setup: 1) Entry inside the BISI, from its edge up to its 50% CE (20,020–20,040); the OTE band (0.618–0.786 of the 20,000→20,100 leg) is 20,038.2 down to 20,021.4, so entries at 20,038.2 or lower sit in both, 2) Stop-Loss below the 20,000 Bullish OB origin, 3) Take Profit at/above the 20,100 Swing High (min 1:2 R:R).",
         "Place a LONG Trade Setup: 1) Entry inside the BISI, from its edge up to its 50% CE (20,020–20,040); the OTE band (0.62–0.79 of the 20,000→20,100 leg) is 20,038 down to 20,021, so entries at 20,038 or lower sit in both, 2) Stop-Loss below the 20,000 Bullish OB origin, 3) Take Profit at/above the 20,100 Swing High (min 1:2 R:R)."),

    # ---------------------------------------------------------------- CU-15: the 5-pip stop
    Edit("CU-15", "u2_l4_e2.options[c].why",
         "1.08500 is 50% Equilibrium, and a 5-pip stop above the origin is easily wicked.",
         "1.08500 is the 50% Equilibrium, not the OTE, and a stop at 1.0845 sits only 5 pips below that entry: inside the retracement and 45 pips above the 1.0800 origin, so ordinary noise can stop you out before the origin is ever tested."),

    # ---------------------------------------------------------------- CU-16: standard vs mini lots
    Edit("CU-16", "u4_l4_e1.options[c].text", "0.10 mini lots ($20 risk)",
         "0.10 standard lots (= 1 mini lot, $1/pip, $20 risk)"),
    Edit("CU-16", "u4_l4_e1.options[c].why", "0.10 lots only risks $20 (0.2%).",
         "0.10 standard lots (1 mini lot) at $1/pip × 20 pips risks only $20 (0.2% of the account), a fifth of the planned $100."),

    # ---------------------------------------------------------------- CU-17: 1.67 contracts
    Edit("CU-17", "u5_l1_e2.options[a].why",
         "Correct! $400 / (12 × $20 = $240) = 1.66 contracts. Always round down (1 NQ) or use Micros (MNQ) so you never exceed max risk.",
         "Correct! $400 / (12 × $20 = $240) = 1.67 contracts (1.666…). Always round down (1 NQ) or use Micros (MNQ) so you never exceed max risk."),

    # ---------------------------------------------------------------- CU-19: breaker vs mitigation
    Edit("CU-19", "u2_l3_e2.prompt",
         "What is the critical difference between a Breaker Block and a Mitigation Block?",
         "In the definition this app uses (educators define these terms differently), what separates a Breaker Block from a Mitigation Block?"),
    Edit("CU-19", "u2_l3_e2.options[a].text",
         "A Breaker Block sweeps liquidity first before failing and shifting structure; a Mitigation Block fails without sweeping liquidity",
         "A Breaker Block forms after price sweeps liquidity beyond the prior swing and then shifts structure; a Mitigation Block forms from a failed swing that did not sweep liquidity"),
    Edit("CU-19", "u2_l3_e2.options[a].why",
         "Spot on! Because a Breaker sweeps stops first, it carries significantly higher institutional probability than a Mitigation Block.",
         "Correct for this app's definition. It is a naming convention, not a quality ranking: whether breakers react better than mitigation blocks has not been tested (it is on this project's list of claims to backtest). Other definitions exist: S9 describes a mitigation block as an old order block retested for continuation, and S28 calls a breaker an order block that failed and flipped direction."),
    Edit("CU-19", "u2_l3_e2.options[c].text",
         "Mitigation Blocks are higher probability than Breaker Blocks",
         "A Mitigation Block is proven to react more reliably than a Breaker Block"),
    Edit("CU-19", "u2_l3_e2.options[c].why",
         "Breaker Blocks are higher probability because they include a liquidity sweep.",
         "No such proof exists for either block. The opposite claim common in ICT teaching (breakers are higher probability) is untested too. In this app's definition the difference is whether liquidity was swept."),
    Edit("CU-19", "u2_l3_e2.options[d].why",
         "The presence or absence of a liquidity sweep distinguishes them.",
         "In this app's definition, the presence or absence of a prior liquidity sweep distinguishes them (definitions vary between educators)."),
    Edit("CU-19", "u1_b2.options[c].why",
         "Mitigation blocks are failed order blocks without a sweep.",
         "A mitigation block is an order-block term (educators define it differently), not the name for a wick above a high that closes back below it."),
    Edit("CU-19", "u2_l3.guide.summary",
         "An Order Block (OB) is the final opposing candle before energetic displacement that breaks structure. A Breaker Block is a failed OB that swept liquidity first before reversing; a Mitigation Block failed without sweeping liquidity.",
         "In ICT terminology, an Order Block (OB) is the final opposing candle before energetic displacement that breaks structure. In this app's definition, a Breaker Block is a failed OB whose swing swept liquidity first; a Mitigation Block is a failed swing that did not sweep liquidity. Educators define these terms differently: S9 calls a mitigation block an old order block retested for continuation, and S28 calls a breaker an order block that failed and flipped direction."),
    Edit("CU-19", "u2_l3.guide.rules[1]",
         "Breaker Blocks (with sweep) carry higher probability than Mitigation Blocks (no sweep).",
         "ICT teaching often ranks Breaker Blocks (with a sweep) above Mitigation Blocks (no sweep). That ranking is untested, so treat both as vocabulary for describing a chart, not as signals."),

    # ---------------------------------------------------------------- CU-21: killzones convention + variants
    Edit("CU-21", "u3_l1.guide.summary",
         "ICT anchors its windows to New York local time, shown here as ET (New York) (UTC−5 in winter, UTC−4 while US daylight saving time is in effect). This app's killzone convention: Asian Range (20:00–00:00), London Open (02:00–05:00), NY AM (07:00–11:00), London Close (10:00–12:00), NY PM (13:30–16:00). Sources list variants, e.g. Asian 19:00–22:00 or 20:00–02:00, NY AM 07:00–10:00.",
         "ICT anchors its windows to New York local time, shown here as ET (New York) (UTC−5 in winter, UTC−4 while US daylight saving time is in effect). This app's killzone convention (app convention; variants exist): Asian Range (20:00–00:00), London Open (02:00–05:00), NY AM (07:00–11:00), London Close (10:00–12:00), NY PM (13:30–16:00). Other sources list variants: Asian 19:00–22:00 or 20:00–02:00, NY AM 07:00–10:00 or 07:00–09:00."),
    Edit("CU-21", "u3_l1.guide.rules[1]",
         "Many ICT educators avoid the New York lunch period (this app uses 12:00–13:30 ET (New York); no source located for these exact times).",
         "Some educators avoid the New York lunch period (this app uses 12:00–13:30 ET (New York); no source located for these exact times)."),
    Edit("CU-21", "u3_l1_e2.prompt",
         "You spot a textbook FVG + MSS on ES at 12:35 ET (New York), during the New York lunch period. What does ICT's time-first convention say?",
         "Some educators avoid the New York lunch period (this app shows it as 12:00–13:30 ET (New York); no source located for these exact times). You spot a textbook FVG + MSS on ES at 12:35 ET (New York). What does a trader who follows that time filter do?"),
    Edit("CU-21", "u3_l1_e2.options[a].text",
         "Skip it: the convention treats the NY lunch period (12:00–13:30 ET (New York) in this app) as a no-trade window",
         "Skip it: the setup falls inside the lunch window that their time filter excludes"),
    Edit("CU-21", "u3_l1_e2.options[a].why",
         "That is what the convention says, but it is a teaching rule, not a tested fact. Intraday volume and volatility do follow time-of-day patterns (S18), yet this app's own ES/NQ backtests of killzone timing found no measurable edge.",
         "That is what the filter says, but it is a teaching rule, not a tested fact, and no source was located for the exact 12:00–13:30 window. Intraday volume and volatility do follow time-of-day patterns (S18), yet this app's own ES/NQ backtests of killzone timing found no measurable edge."),

    # ---------------------------------------------------------------- CU-22: 2022 model step 1
    Edit("CU-22", "u4_l3_e1.prompt", "Sequence the 4 mandatory steps of a Bearish ICT 2022 Model:",
         "Sequence the 4 steps of a Bearish ICT 2022 Model, as it is commonly described:"),
    Edit("CU-22", "u4_l3_e1.correctOrder[0]", "HTF Buy-Side Liquidity (BSL) Sweep during a Killzone",
         "Sweep of session/short-term Buy-Side Liquidity (BSL) during a Killzone, in line with a bearish HTF bias"),
    Edit("CU-22", "u4_l3_e1.explanation",
         "All 4 steps must align: Sweep BSL → Displacement + MSS → SIBI entry in Premium → Target SSL.",
         "As the model is commonly described: sweep of short-term BSL (with a bearish higher-timeframe bias) → Displacement + MSS → SIBI entry in Premium → Target SSL. It is a checklist for describing a setup, not a tested edge."),
    Edit("CU-22", "u4_l3.guide.summary",
         "The ICT 2022 Model unifies four mandatory steps: (1) HTF Liquidity Sweep inside a Killzone → (2) LTF Displacement + MSS → (3) Retracement into FVG in Premium/Discount → (4) Target opposing ERL.",
         "The ICT 2022 Model, as commonly described, combines four steps: (1) a sweep of session/short-term liquidity inside a Killzone, taken in line with the higher-timeframe (HTF) bias → (2) LTF Displacement + MSS → (3) Retracement into FVG in Premium/Discount → (4) Target opposing ERL."),
    Edit("CU-22", "u4_l3.guide.rules[0]", "All 4 steps must be present.",
         "In the model as described, all 4 steps must be present. It is a checklist, not a tested edge."),

    # ---------------------------------------------------------------- CU-26: one dataset per scenario
    Edit("CU-26", "u2_b1.chart.candles[4].l", 20030, 20028),
    Edit("CU-26", "u2_l1_e2.chart.scenario", MISSING, "nq_5m_bisi_20020"),
    Edit("CU-26", "u2_b1.chart.scenario", MISSING, "nq_5m_bisi_20020"),

    # ---------------------------------------------------------------- CU-27: candle windowing
    Edit("CU-27", "u2_l1_e2.prompt",
         "Tap the middle displacement candle (C3) that creates the BISI between C2 High (20,020) and C4 Low (20,060).",
         "The 3-candle FVG rule compares candle 1's high with candle 3's low. On this chart the three candles that form the gap are C2, C3 and C4, so candle 1 = C2 and candle 3 = C4. Tap the middle displacement candle (C3) that creates the BISI between C2 High (20,020) and C4 Low (20,060)."),
    Edit("CU-27", "u2_l1_e2.explanation",
         "C3 creates the 40-point BISI between C2 High (20,020) and C4 Low (20,060). Its 50% Consequent Encroachment (CE) is 20,040, which C5 respects by closing at 20,042.",
         "C3 creates the 40-point BISI between C2 High (20,020) and C4 Low (20,060): here C2 plays the role of candle 1 and C4 of candle 3. Its 50% Consequent Encroachment (CE) is 20,040, which C5 respects by closing at 20,042."),

    # ---------------------------------------------------------------- policy wording for v2
    Edit("P3-10", "policy.risk.appliesTo",
         ["trade_setup grading: every validRanges.minRR in content/legacy/units.json",
          "the Vault 2022-model checklist text ('1:2+ R:R')",
          "the precision_rr badge check (bestSetupRR >= min_rr), badge renamed 'Setup Builder'"],
         ["trade_setup grading: v2 trade setups carry no per-item minRR; the grader reads this value",
          "the Vault 2022-model checklist text ('1:2+ R:R')",
          "the precision_rr badge rule ({\"policy\": \"minRR\"} in badges[].rule), badge 'Setup Builder'"]),
]

CITATION = re.compile(r"\bS(\d{1,3})\b")


def _strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k not in ("sources", "id", "correct", "statKey", "type"):
                yield from _strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _strings(v)


def derive_exercise_sources(v2: dict, log: list, known: set[str]):
    """G1 step (no new attributions): an exercise whose text cites registry ids inline, e.g.
    '(S7)', lists exactly those ids in ``sources``."""
    for doc in v2["units"].values():
        for lesson in doc["lessons"]:
            for ex in lesson["exercises"]:
                ids = sorted({f"S{n}" for s in _strings(ex) for n in CITATION.findall(s)}, key=lambda x: int(x[1:]))
                unknown = [i for i in ids if i not in known]
                if unknown:
                    raise ValueError(f"{ex['id']}: cites unregistered sources {unknown}")
                if ids:
                    ex["sources"] = ids
                    log.append(("G1", f"{ex['id']}.sources"))


def _det_shuffle(items: list, seed: str) -> list:
    """Deterministic Fisher-Yates driven by sha256(seed:counter) (independent of Python's RNG)."""
    out = list(items)
    for i in range(len(out) - 1, 0, -1):
        h = int.from_bytes(hashlib.sha256(f"{seed}:{i}".encode()).digest()[:8], "big")
        j = h % (i + 1)
        out[i], out[j] = out[j], out[i]
    return out


REBALANCE_SEED = "ict-lingo-p3-10-mc-positions"


def rebalance_mc_positions(v2: dict, log: list):
    """CA-M3 (data part): move each MC item's correct option to a target position so the
    positions are spread evenly (no position above 40%), keeping the other options in their
    order, then re-letter option ids a, b, c, ... to match the new order. Option texts and
    whys are unchanged; the app also shuffles at runtime (P2-14)."""
    items = [ex for doc in v2["units"].values() for lesson in doc["lessons"]
             for ex in lesson["exercises"] if ex["type"] == "multiple_choice"]
    targets = _det_shuffle([i % 4 for i in range(len(items))], REBALANCE_SEED)
    for ex, target in zip(items, targets):
        opts = ex["options"]
        target = target % len(opts)
        right = next(o for o in opts if o["id"] == ex["correct"])
        others = [o for o in opts if o is not right]
        others.insert(target, right)
        letters = "abcdefghijklmnopqrstuvwxyz"
        ex["options"] = [{"id": letters[i], "text": o["text"], "why": o["why"]} for i, o in enumerate(others)]
        ex["correct"] = letters[target]
        log.append(("CA-M3", f"{ex['id']}.options"))
        log.append(("CA-M3", f"{ex['id']}.correct"))


def apply_fixes(v2: dict, sources: dict) -> tuple[dict, list]:
    """Return (fixed copy, change log [(ledger id, ref)])."""
    out = copy.deepcopy(v2)
    log: list = []
    for edit in EDITS:
        edit.apply(out, log)
    derive_exercise_sources(out, log, {s["id"] for s in sources["sources"]})
    rebalance_mc_positions(out, log)
    return out, log


def build(root: Path = ROOT) -> tuple[dict, list]:
    legacy = load_legacy(root)
    return apply_fixes(convert(legacy), legacy["sources"])


# ============================================================================ output

def _compact(obj) -> bool:
    if isinstance(obj, dict):
        return all(not isinstance(v, (dict, list)) for v in obj.values())
    if isinstance(obj, list):
        return all(not isinstance(v, (dict, list)) for v in obj) and all(not isinstance(v, str) for v in obj)
    return True


def dumps(obj, indent: int = 0) -> str:
    """JSON with short scalar-only objects/arrays (candles, overlays, ranges) on one line."""
    pad, inner = "  " * indent, "  " * (indent + 1)
    if isinstance(obj, (dict, list)) and obj and _compact(obj):
        one = json.dumps(obj, ensure_ascii=False, separators=(", ", ": "))
        if len(one) + len(inner) <= 110:
            return one
    if isinstance(obj, dict):
        if not obj:
            return "{}"
        items = [f"{inner}{json.dumps(k, ensure_ascii=False)}: {dumps(v, indent + 1)}" for k, v in obj.items()]
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(obj, list):
        if not obj:
            return "[]"
        return "[\n" + ",\n".join(inner + dumps(v, indent + 1) for v in obj) + "\n" + pad + "]"
    return json.dumps(obj, ensure_ascii=False)


def rendered_files(v2: dict) -> dict[Path, str]:
    files = {INDEX_FILE: dumps(v2["index"]) + "\n"}
    for entry in v2["index"]["units"]:
        files[CONTENT / entry["file"]] = dumps(v2["units"][entry["id"]]) + "\n"
    return files


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--check", action="store_true", help="exit 1 if the v2 files on disk differ from the build")
    ap.add_argument("--changes", action="store_true", help="print every field changed by the P3-10 fixes")
    args = ap.parse_args(argv)
    v2, log = build()
    if args.changes:
        for ledger, ref in log:
            print(f"{ledger:6} {ref}")
        return 0
    files = rendered_files(v2)
    if args.check:
        stale = [p for p, text in files.items() if not p.exists() or p.read_text(encoding="utf-8") != text]
        extra = sorted(set(UNITS_DIR.glob("*.json")) - set(files)) if UNITS_DIR.exists() else []
        for p in stale:
            print(f"out of date: {p.relative_to(ROOT).as_posix()}")
        for p in extra:
            print(f"not produced by the converter: {p.relative_to(ROOT).as_posix()}")
        return 1 if stale or extra else 0
    UNITS_DIR.mkdir(parents=True, exist_ok=True)
    for p, text in files.items():
        p.write_text(text, encoding="utf-8", newline="\n")
        print(f"wrote {p.relative_to(ROOT).as_posix()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
