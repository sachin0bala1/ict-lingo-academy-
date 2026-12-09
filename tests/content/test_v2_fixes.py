"""Regression tests for the P3-10 content fixes in the schemaVersion 2 curriculum:
CU #14, #15, #16, #17, #19, #21, #22, #26, #27, the content side of CA-m8/m9, the G1
inline-citation ids, and the v2 policy (minimum R:R, pass thresholds, OTE band, badge rules)
agreeing with the running app.

Nothing is hand-typed from the content: prices come from candles, overlays and prompts, the
OTE band from content/curriculum.json policy.ote, window ranges from content/windows.json,
thresholds from src/config.js / src/app/app.js. The only constants are unit definitions
(pip size of a 4-decimal FX quote, the size of a mini lot), named below.
"""
from __future__ import annotations

import re
from fractions import Fraction

import pytest

import contentlib as C

EX = {ex["id"]: ex for ex in C.exercises()}
GUIDES = C.guides()
LESSONS = {lesson["id"]: lesson for lesson in C.lessons()}
POLICY = C.policy()
WIN = C.windows()

PIP_4DP = Fraction(1, 10_000)       # definition: one pip of a 4-decimal FX quote (EUR/USD)
MINI_LOT_IN_STANDARD = Fraction(1, 10)  # definition: a mini lot is 10,000 units = 0.10 standard lot


def unit_strings():
    """(where, text) for every learner-facing string in the unit files."""
    def walk(obj, path):
        if isinstance(obj, str):
            yield path, obj
        elif isinstance(obj, dict):
            for k, v in obj.items():
                if k not in ("id", "type", "correct", "statKey", "sources", "source", "kind", "scenario"):
                    yield from walk(v, f"{path}.{k}")
        elif isinstance(obj, list):
            for i, v in enumerate(obj):
                yield from walk(v, f"{path}[{i}]")
    for p in C.unit_files():
        yield from walk(C.read_json(p), p.name)


def ex_strings(ex):
    out = [ex["prompt"], ex.get("explanation", ""), *ex.get("correctOrder", [])]
    if "chart" in ex:
        out += [C.symbol(ex), *(o["label"] for o in C.overlays(ex))]
    for o in ex.get("options", []):
        out += [o["text"], o["why"]]
    return [s for s in out if s]


def guide_strings(g):
    return [g["summary"], *g["rules"], *g["invalidation"], g["link"]["label"]]


def frac(x) -> Fraction:
    return Fraction(str(x).replace(",", ""))


# =============================================================================== CU-14 OTE 0.62-0.79

OTE = POLICY["ote"]
BAND = re.compile(r"(0\.\d{2,3})\s*(?:–|-|and(?: the)?)\s*(0\.\d{2,3})")


@pytest.mark.ledger("CU-14")
def test_ote_policy_band_matches_its_sources():
    assert OTE["low"] < OTE["sweetSpot"] < OTE["high"]
    registry = {s["id"]: s for s in C.sources()["sources"]}
    for sid in OTE["sources"]:
        used = " ".join(registry[sid]["used_for"])
        assert f"{OTE['low']}-{OTE['high']}" in used and str(OTE["sweetSpot"]) in used, sid


@pytest.mark.ledger("CU-14")
def test_no_generic_fibonacci_levels_presented_as_the_ote():
    assert [(w, t) for w, t in unit_strings() if re.search(r"0\.618|0\.786|\.618|\.786", t)] == []


@pytest.mark.ledger("CU-14")
def test_every_stated_ote_band_is_the_policy_band():
    stated = [(w, m.groups()) for w, t in unit_strings() if re.search(r"OTE|Optimal Trade Entry", t)
              for m in BAND.finditer(t)]
    assert len(stated) >= 5, stated
    want = (f"{OTE['low']}", f"{OTE['high']}")
    assert [(w, g) for w, g in stated if g != want] == []
    sweet = [(w, m.group(1)) for w, t in unit_strings() for m in re.finditer(r"sweet spot (0\.\d+)", t)]
    assert sweet and all(v == str(OTE["sweetSpot"]) for _, v in sweet), sweet


LEG = re.compile(r"from (\d\.\d{4}) \(1\.0 origin\) to (\d\.\d{4}) \(0\.0 high\)")


@pytest.mark.ledger("CU-14")
def test_u2_l4_e2_prices_are_computed_from_the_leg_and_the_policy_band():
    ex = EX["u2_l4_e2"]
    origin, high = (frac(x) for x in LEG.search(ex["prompt"]).groups())
    rng = high - origin
    sweet = high - frac(OTE["sweetSpot"]) * rng
    deep = high - frac(OTE["high"]) * rng
    shallow = high - frac(OTE["low"]) * rng
    right = C.correct_option(ex)
    assert f"{float(sweet):.5f}" in right["text"] and f"{float(sweet):.5f}" in right["why"]
    d = next(o for o in ex["options"] if "inside the OTE band" in o["why"])
    stop = frac(re.search(r"Stop-Loss: at (\d\.\d+)", d["text"]).group(1))
    level = re.search(r"the (0\.\d+) level is (\d\.\d+)", d["why"])
    assert level.group(1) == str(OTE["high"]) and frac(level.group(2)) == deep
    assert deep <= stop <= shallow, "the option-d stop must really be inside the band"


@pytest.mark.ledger("CU-14")
def test_u2_l4_lesson_and_unit_name_the_policy_band():
    band = f"{OTE['low']}–{OTE['high']}"
    assert band in LESSONS["u2_l4"]["title"]
    unit2 = next(d for d in C.units() if d["unit"]["id"] == "unit_2")
    assert band in unit2["unit"]["description"]
    assert set(OTE["sources"]) <= set(GUIDES["u2_l4"]["sources"])


# =============================================================================== CU-15 the stop in u2_l4_e2 option c

@pytest.mark.ledger("CU-15")
def test_u2_l4_e2_stop_distance_wording_is_recomputed():
    ex = EX["u2_l4_e2"]
    origin, _ = (frac(x) for x in LEG.search(ex["prompt"]).groups())
    opt = next(o for o in ex["options"] if re.search(r"pips below that entry", o["why"]))
    entry, stop = (frac(x) for x in re.search(r"Entry: (\d\.\d+) \| Stop-Loss: at (\d\.\d+)", opt["text"]).groups())
    below = re.search(r"only (\d+) pips below that entry", opt["why"])
    above = re.search(r"(\d+) pips above the (\d\.\d+) origin", opt["why"])
    assert int(below.group(1)) == (entry - stop) / PIP_4DP
    assert int(above.group(1)) == (stop - origin) / PIP_4DP and frac(above.group(2)) == origin
    assert "above the origin is easily wicked" not in opt["why"]


# =============================================================================== CU-16 lots

@pytest.mark.ledger("CU-16")
def test_u4_l4_e1_lot_sizes_and_risks_are_recomputed():
    ex = EX["u4_l4_e1"]
    account = frac(re.search(r"\$([\d,]+) account", ex["prompt"]).group(1))
    pip_per_lot = frac(re.search(r"\$(\d+)/pip per 1\.00 standard lot", ex["prompt"]).group(1))
    stop_pips = frac(re.search(r"(\d+)-pip Stop-Loss", ex["prompt"]).group(1))
    for o in ex["options"]:
        assert "mini lots" not in o["text"] and "mini lots" not in o["why"], "lot units must be standard lots"
        m = re.match(r"(\d+\.\d+) standard lots? \(= (\d+) mini lots?, \$(\d+)/pip, \$(\d+) risk\)", o["text"])
        if not m:
            continue
        lots, minis, per_pip, risk = (frac(x) for x in m.groups())
        assert minis == lots / MINI_LOT_IN_STANDARD
        assert per_pip == lots * pip_per_lot and risk == per_pip * stop_pips
        pct = re.search(r"\$(\d+) \((\d+\.\d+)% of the account\)", o["why"])
        assert frac(pct.group(1)) == risk and frac(pct.group(2)) == risk / account * 100
        break
    else:
        pytest.fail("no option states standard lots with their mini-lot equivalent")


# =============================================================================== CU-17 contracts

CONTRACTS = re.compile(r"\$([\d,]+) / \((\d+) × \$(\d+) = \$([\d,]+)\) = (\d+\.\d+) contracts")


@pytest.mark.ledger("CU-17")
def test_every_contract_division_is_rounded_correctly():
    found = [(w, m) for w, t in unit_strings() for m in CONTRACTS.finditer(t)]
    assert found
    for w, m in found:
        budget, pts, per_pt, risk, stated = m.groups()
        assert frac(risk) == frac(pts) * frac(per_pt), w
        assert f"{float(frac(budget) / frac(risk)):.2f}" == stated, (w, stated)


# =============================================================================== CU-19 breaker vs mitigation

OVERCLAIM_19 = re.compile(r"(?i)significantly higher|higher institutional probability|carr(?:y|ies) higher probability"
                          r"|are higher probability because")


@pytest.mark.ledger("CU-19")
def test_no_untested_breaker_probability_claim():
    assert [(w, t) for w, t in unit_strings() if OVERCLAIM_19.search(t)] == []


@pytest.mark.ledger("CU-19")
def test_breaker_mitigation_items_say_which_definition_and_name_the_variant():
    ex = EX["u2_l3_e2"]
    assert "definition" in ex["prompt"]
    why = C.correct_option(ex)["why"]
    assert "not been tested" in why and "S9" in why and "S9" in ex["sources"]
    g = " ".join(guide_strings(GUIDES["u2_l3"]))
    assert "S9" in g and "untested" in g and "S9" in GUIDES["u2_l3"]["sources"]
    b2c = next(o for o in EX["u1_b2"]["options"] if "itigation" in o["text"])
    assert "differently" in b2c["why"]


# =============================================================================== CU-21 killzones

NO_SOURCE = re.compile(r"(?i)no source (?:was )?located")


@pytest.mark.ledger("CU-21")
def test_killzone_guide_is_labelled_app_convention_and_lists_every_variant():
    g = " ".join(guide_strings(GUIDES["u3_l1"]))
    assert WIN["killzones"]["label"] in g
    missing = [f"{v['start']}–{v['end']}" for v in WIN["killzones"]["variants"] if f"{v['start']}–{v['end']}" not in g]
    assert missing == []


@pytest.mark.ledger("CU-21")
def test_unsourced_lunch_window_is_always_labelled_no_source_located():
    lunch = [f"{w['start']}–{w['end']}" for w in WIN["killzones"]["unsourced_legacy_windows"]]
    items = [(ex["id"], ex_strings(ex)) for ex in EX.values()] + [(k, guide_strings(g)) for k, g in GUIDES.items()]
    bad = []
    for item, texts in items:
        for t in texts:
            if any(r in t for r in lunch) and not NO_SOURCE.search(" ".join(texts)):
                bad.append((item, t))
    assert bad == []
    assert [(w, t) for w, t in unit_strings() if "Many ICT educators avoid" in t] == []


@pytest.mark.ledger("CU-21")
def test_lunch_question_no_longer_presents_the_unsourced_window_as_the_convention():
    ex = EX["u3_l1_e2"]
    right = C.correct_option(ex)
    assert "convention treats" not in right["text"]
    assert NO_SOURCE.search(ex["prompt"]) and NO_SOURCE.search(right["why"])


# =============================================================================== CU-22 2022 model

@pytest.mark.ledger("CU-22")
def test_2022_model_step_one_is_a_session_sweep_aligned_with_htf_bias():
    banned = re.compile(r"HTF Buy-Side Liquidity \(BSL\) Sweep|HTF Liquidity Sweep|mandatory steps")
    assert [(w, t) for w, t in unit_strings() if banned.search(t)] == []
    step1 = EX["u4_l3_e1"]["correctOrder"][0]
    assert "session/short-term" in step1 and "HTF bias" in step1
    g = " ".join(guide_strings(GUIDES["u4_l3"]))
    assert "session/short-term liquidity" in g and "(HTF) bias" in g
    assert "not a tested edge" in EX["u4_l3_e1"]["explanation"]


# =============================================================================== CU-26 one dataset per scenario

@pytest.mark.ledger("CU-26")
def test_u2_fvg_lesson_and_boss_share_one_scenario():
    a, b = EX["u2_l1_e2"]["chart"], EX["u2_b1"]["chart"]
    assert a["scenario"] == b["scenario"]
    shared = min(len(a["candles"]), len(b["candles"]))
    assert a["candles"][:shared] == b["candles"][:shared]


@pytest.mark.ledger("CU-26")
def test_u2_b1_example_entry_is_traded_through_after_the_leg_high():
    """The worked example's limit entry must be reached by a later bar (the boss chart's
    pullback low is now the same bar as in the lesson chart)."""
    ex = EX["u2_b1"]
    entry = frac(re.search(r"Example: entry ([\d,]+)", ex["explanation"]).group(1))
    candles = C.candles(ex)
    top = max(range(len(candles)), key=lambda i: candles[i]["h"])
    assert any(frac(c["l"]) < entry for c in candles[top:]), "no bar after the leg high trades through the entry"


# =============================================================================== CU-27 candle windowing

@pytest.mark.ledger("CU-27")
def test_u2_l1_e2_explains_which_bars_are_candle_1_and_3():
    ex = EX["u2_l1_e2"]
    c = C.candles(ex)
    m = re.search(r"candle 1 = C(\d) and candle 3 = C(\d)", ex["prompt"])
    assert m, "the prompt must map the 3-candle rule onto the chart's labels"
    first, third = (int(x) - 1 for x in m.groups())
    assert third == first + 2 and ex["target"]["index"] == first + 1
    assert c[first]["t"] == f"C{first + 1}" and c[third]["t"] == f"C{third + 1}"
    hi = re.search(rf"C{first + 1} High \(([\d,]+)\)", ex["prompt"])
    lo = re.search(rf"C{third + 1} Low \(([\d,]+)\)", ex["prompt"])
    assert frac(hi.group(1)) == frac(c[first]["h"]) and frac(lo.group(1)) == frac(c[third]["l"])
    assert c[first]["h"] < c[third]["l"], "the named bars must form a BISI"
    assert "candle 1" in ex["explanation"] and "candle 3" in ex["explanation"]


# =============================================================================== CA-m8 / CA-m9 content side

@pytest.mark.ledger("CA-m9")
def test_stat_badges_stay_earnable_when_stats_count_unique_exercises():
    """CA-m9 asks the app to count stats per unique exercise id (no replay farming). Then a
    stat badge is only earnable if enough distinct exercises carry its statKey."""
    have = {}
    for ex in EX.values():
        if "statKey" in ex:
            have[ex["statKey"]] = have.get(ex["statKey"], 0) + 1
    bad = []
    for b in C.badges():
        for cond in b["rule"]["all"]:
            key = cond["path"].split(".", 1)[1]
            if cond["path"].startswith("stats.") and key in have and isinstance(cond.get("gte"), (int, float)):
                if have[key] < cond["gte"]:
                    bad.append((b["id"], key, have[key], cond["gte"]))
    assert bad == []


@pytest.mark.ledger("CA-m8")
def test_index_lesson_count_matches_the_units():
    assert sum(len(u["lessons"]) for u in C.curriculum()["units"]) == len(LESSONS)


# =============================================================================== v2 policy == running app

CHECK_LINE = re.compile(r"^\s*(\w+): \(s\) => (.*?),\s*(?://.*)?$", re.M)
COND = re.compile(r"(?:Object\.keys\(s\.([\w.]+)\)\.length|s\.([\w.]+?)(\.length)?)\s*>=\s*([0-9.]+)")


def _app_badge_checks():
    block = re.search(r"const BADGE_CHECKS = \{(.*?)\n\s*\};", C.app_js(), re.S).group(1)
    out = {}
    for name, body in CHECK_LINE.findall(block):
        conds = []
        for keys_path, path, length, value in COND.findall(body):
            if keys_path or length:
                conds.append({"path": keys_path or path, "countGte": int(value)})
            else:
                conds.append({"path": path, "gte": float(value)})
        out[name] = conds
    return out


def test_badge_rules_match_the_running_app():
    app = _app_badge_checks()
    rr = POLICY["risk"]["minRR"]
    v2 = {}
    for b in C.badges():
        conds = []
        for c in b["rule"]["all"]:
            c = dict(c)
            if isinstance(c.get("gte"), dict):
                c["gte"] = rr
            if "gte" in c:
                c["gte"] = float(c["gte"])
            conds.append(c)
        v2[b["id"]] = conds
    assert v2 == app


def test_pass_thresholds_match_src_config():
    text = C.CONFIG_JS.read_text(encoding="utf-8")
    block = re.search(r"PASS_THRESHOLDS = Object\.freeze\(\{(.*?)\}\)", text, re.S).group(1)
    cfg = {k: float(v) for k, v in re.findall(r"(\w+):\s*([0-9.]+)", block)}
    assert {"checkpoint": cfg["boss"], "standard": cfg["standard"]} == {
        "checkpoint": POLICY["pass"]["checkpoint"], "standard": POLICY["pass"]["standard"]}


def test_min_rr_label_matches_the_value():
    assert POLICY["risk"]["minRRLabel"] == f"1:{POLICY['risk']['minRR']:g}"


# =============================================================================== G1 inline citations

CITE = re.compile(r"\bS(\d{1,3})\b")


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in EX.values()])
def test_exercise_sources_equal_the_ids_cited_in_its_text(ex):
    cited = {f"S{n}" for t in ex_strings(ex) for n in CITE.findall(t)}
    assert set(ex.get("sources", [])) == cited
