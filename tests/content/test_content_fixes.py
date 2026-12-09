"""Regression tests for the P2-18 content fixes (CU #1-#13, #18, #20, #23, #24), the P2-16
illustrative-chart provenance field and the P2-19 honesty-notice copy. Since P3-10 they run
against the schemaVersion 2 curriculum (content/curriculum.json + content/units/*.json), so
every Phase 2 fix is proven to have survived the conversion.

Like the rest of tests/content, nothing here hand-types a number from the content: chart
levels come from the candles and overlays, window times from content/windows.json, the
minimum R:R, OTE band and instrument ticks from content/curriculum.json policy, and every statistic a
lesson states (expectancy, confidence intervals, streak odds, the Turtle rule) is parsed
out of the text and recomputed here.
"""
from __future__ import annotations

import copy
import math
import re
from fractions import Fraction

import jsonschema
import pytest
from referencing import Registry, Resource

import contentlib as C

UNITS, GUIDES, BADGES = C.units(), C.guides(), C.badges()
EX = {ex["id"]: ex for ex in C.exercises()}
WIN, NOTICES, POLICY = C.windows(), C.notices(), C.policy()
ETL = WIN["time_basis"]["display_label"]
# learner-facing v2 content (policy notes and file descriptions are not shown to learners)
DOCS = {**{f"units/{p.name}": C.read_json(p) for p in C.unit_files()},
        "curriculum.json#badges": BADGES, "curriculum.json#notices": NOTICES}
CLOCK_RANGE = re.compile(r"(?<!\d)(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})(?!\d)")
MINUS = "−"


def strings(obj, path="$"):
    """(json_path, text) for every string value in obj."""
    if isinstance(obj, str):
        yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from strings(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from strings(v, f"{path}[{i}]")


def doc_strings():
    for name, doc in DOCS.items():
        for path, text in strings(doc):
            yield f"{name}{path[1:]}", text


def ex_text(ex, include_wrong_options=True):
    """All user-facing strings of an exercise except candle labels."""
    out = [ex["prompt"], ex.get("explanation", ""), C.symbol(ex) if "chart" in ex else ""]
    out += ex.get("correctOrder", [])
    out += [o["label"] for o in C.overlays(ex)] if "chart" in ex else []
    for o in ex.get("options", []):
        if include_wrong_options or C.is_correct(ex, o):
            out += [o["text"], o["why"]]
    return [s for s in out if s]


def guide_text(g):
    return [g["summary"], *g["rules"], *g["invalidation"], g["link"]["label"]]


def correct(ex):
    return C.correct_option(ex)


def fmt_signed(x: float) -> str:
    return (f"+{x:.2f}" if x >= 0 else f"{MINUS}{-x:.2f}") + "R"


def window_ranges(kind="all"):
    kz = WIN["killzones"]
    groups = {
        "killzones": kz["convention"] + kz["variants"] + kz.get("unsourced_legacy_windows", []),
        "macros": WIN["macros"]["list"],
        "silver_bullet": WIN["silver_bullet"]["list"],
        "reference": WIN.get("related_reference_times", []),
    }
    picked = groups.values() if kind == "all" else [groups[kind]]
    return {(w["start"], w["end"]) for g in picked for w in g}


# =============================================================================== CU #2 time labels

@pytest.mark.ledger("CU-02")
def test_no_est_or_edt_labels_anywhere_in_content():
    bad = [(p, t) for p, t in doc_strings() if re.search(r"\b(EST|EDT)\b", t)]
    assert bad == []


@pytest.mark.ledger("CU-02")
def test_every_item_with_clock_windows_says_et_new_york():
    missing = [ex["id"] for ex in EX.values()
               if any(CLOCK_RANGE.search(s) for s in ex_text(ex)) and not any(ETL in s for s in ex_text(ex))]
    missing += [k for k, g in GUIDES.items()
                if any(CLOCK_RANGE.search(s) for s in guide_text(g)) and not any(ETL in s for s in guide_text(g))]
    assert missing == []


# =============================================================================== CU #1 macros, windows.json

@pytest.mark.ledger("CU-01")
@pytest.mark.ledger("CU-21")
def test_clock_windows_in_guides_and_correct_answers_come_from_windows_json():
    """Distractor options may show any time; guides, prompts, explanations and correct
    answers may only show windows listed in content/windows.json."""
    known = window_ranges()
    bad = []
    for k, g in GUIDES.items():
        bad += [(k, r) for s in guide_text(g) for r in CLOCK_RANGE.findall(s) if r not in known]
    for ex in EX.values():
        bad += [(ex["id"], r) for s in ex_text(ex, include_wrong_options=False)
                for r in CLOCK_RANGE.findall(s) if r not in known]
    assert bad == []


@pytest.mark.ledger("CU-01")
def test_macro_question_has_exactly_one_listed_window_and_it_is_the_answer():
    macros = window_ranges("macros")
    items = [ex for ex in C.exercises("multiple_choice")
             if "macro" in ex["prompt"].lower() and sum(bool(CLOCK_RANGE.search(o["text"])) for o in ex["options"]) >= 2]
    assert items, "no macro-window question found"
    for ex in items:
        listed = [o["id"] for o in ex["options"] if set(CLOCK_RANGE.findall(o["text"])) & macros]
        assert listed == [correct(ex)["id"]], f"{ex['id']}: options in the macro list {listed}"


@pytest.mark.ledger("CU-01")
def test_no_hourly_macro_rule_and_guide_lists_every_macro():
    hourly = re.compile(r"XX:|(?i:hourly macro|macros? (?:repeat|occur)s? every hour|every hour.{0,20}macro)")
    assert [(p, t) for p, t in doc_strings() if hourly.search(t)] == []
    guide = " ".join(guide_text(GUIDES["u3_l3"]))
    missing = [f"{s}–{e}" for s, e in sorted(window_ranges("macros")) if f"{s}–{e}" not in guide]
    assert missing == []


@pytest.mark.ledger("CU-21")
def test_killzone_guide_lists_the_windows_json_convention():
    guide = " ".join(guide_text(GUIDES["u3_l1"]))
    conv = WIN["killzones"]["convention"]
    assert [w["id"] for w in conv if f"{w['start']}–{w['end']}" not in guide] == []


# =============================================================================== chart items (app rules)
# Same rules as detectLabPatterns in src/app/app.js: strict 3-bar swings, strict
# 3-candle FVGs; plus the app's Unit 1 definition "Sweep = wick pierces the level, body
# closes back inside".

def swing_lows(c):
    return [i for i in range(1, len(c) - 1) if c[i]["l"] < c[i - 1]["l"] and c[i]["l"] < c[i + 1]["l"]]


def fvgs(c):
    out = []
    for i in range(2, len(c)):
        if c[i - 2]["h"] < c[i]["l"]:
            out.append(("BISI", i - 1, c[i - 2]["h"], c[i]["l"]))
        elif c[i - 2]["l"] > c[i]["h"]:
            out.append(("SIBI", i - 1, c[i]["h"], c[i - 2]["l"]))
    return out


def sweeps(c, level, side):
    if side == "ssl":
        return [i for i, b in enumerate(c) if b["l"] < level <= b["c"]]
    return [i for i, b in enumerate(c) if b["h"] > level >= b["c"]]


@pytest.mark.ledger("CU-03")
def test_u4_l3_e2_target_delivers_the_mss_close_and_is_the_middle_of_the_unique_sibi():
    ex = EX["u4_l3_e2"]
    c, target = C.candles(ex), ex["target"]["index"]
    level = c[0]["l"]                                     # "C1's low"
    assert f"{level:.2f}" in ex["prompt"]
    first_close_below = next(i for i, b in enumerate(c) if b["c"] < level)
    assert target == first_close_below
    sibis = [f for f in fvgs(c) if f[0] == "SIBI"]
    assert len(sibis) == 1 and sibis[0][1] == target, f"SIBIs {sibis}"


@pytest.mark.ledger("CU-04")
def test_u1_l2_e2_inducement_is_a_real_swing_low_just_above_the_ob_zone():
    ex = EX["u1_l2_e2"]
    c, target = C.candles(ex), ex["target"]["index"]
    ob = sorted(o["price"] for o in C.overlays(ex) if o["style"] == "ob")
    assert len(ob) == 2, "the OB must be drawn as a zone (top and bottom)"
    bottom, top = ob
    assert f"{bottom:.4f}–{top:.4f}" in ex["prompt"]
    above_zone = [i for i in swing_lows(c) if c[i]["l"] > top]
    assert above_zone == [target], f"swing lows above the zone: {above_zone}"
    idm = c[target]["l"]
    sweepers = [i for i in range(target + 1, len(c)) if c[i]["l"] < idm and c[i]["l"] <= top and c[i]["c"] > idm]
    assert sweepers, "no later candle sweeps the IDM low into the OB zone and closes back above it"
    # The POI is only valid once the IDM is swept: the sweep must be the zone's FIRST touch
    # (Fixes Gate round 1: the 07:00 candle used to trade inside the zone).
    touched_before = [i for i in range(sweepers[0]) if c[i]["l"] <= top]
    assert touched_before == [], f"candles {touched_before} touch the OB zone before the IDM sweep"


def _sweep_spotters():
    word = re.compile(r"(?i)\bsweeps?\b")
    return [pytest.param(ex, id=ex["id"]) for ex in C.exercises("chart_spotter") if word.search(ex["prompt"])]


@pytest.mark.ledger("CU-05")
@pytest.mark.parametrize("ex", _sweep_spotters())
def test_sweep_target_wicks_beyond_and_closes_back_inside_uniquely(ex):
    side = "ssl" if re.search(r"SSL|Sell-Side", ex["prompt"]) else "bsl"
    levels = [o["price"] for o in C.overlays(ex) if o["style"] == side]
    assert len(levels) == 1, f"expected one {side} overlay"
    hits = sweeps(C.candles(ex), levels[0], side)
    assert hits == [ex["target"]["index"]], f"candles that sweep {levels[0]}: {hits}"


# =============================================================================== CU #6, #7 trade setups

SETUPS = C.exercises("trade_setup")
POLICY_RR = C.num(POLICY["risk"]["minRR"])


def _instrument(ex):
    sym = ex["instrument"]
    assert sym in POLICY["instruments"], f"{ex['id']}: unknown instrument {sym}"
    return POLICY["instruments"][sym]


@pytest.mark.ledger("CU-06")
@pytest.mark.ledger("CU-07")
@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_setup_prices_sit_on_the_instrument_tick(ex):
    tick = C.num(_instrument(ex)["tick"])
    assert C.ui_step(ex) == tick, "UI step must equal the instrument tick (no off-grid clicks)"
    vr = ex["validRanges"]
    prices = [*vr["entry"], *vr["sl"], *vr["tp"], *(o["price"] for o in C.overlays(ex))]
    assert [p for p in prices if C.num(p) % tick] == []


@pytest.mark.ledger("CU-06")
@pytest.mark.ledger("CU-07")
@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_setup_min_rr_is_the_single_policy_value(ex):
    assert "minRR" not in ex["validRanges"], "v2: the minimum R:R is the policy value, not a per-item field"
    assert C.stated_min_rr(ex) == POLICY_RR, "the prompt must state the policy minimum (1:N)"


RATIO = re.compile(r"(\d[\d,]*(?:\.\d+)?) / (\d[\d,]*(?:\.\d+)?) = (\d+\.\d+)R")


@pytest.mark.ledger("CU-06")
@pytest.mark.ledger("CU-07")
@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_setup_explanation_ratios_are_correct_and_use_real_levels(ex):
    """Every 'reward / risk = xR' in the explanation is arithmetically right, and its
    reward and risk are distances between accepted levels (tightest rule-abiding stop)."""
    found = RATIO.findall(ex["explanation"])
    assert found, "explanation states no 'reward / risk = xR'"
    vr, long = ex["validRanges"], ex["direction"] == "long"
    stop = C.num(vr["sl"][1] if long else vr["sl"][0])
    tick = C.ui_step(ex)
    for reward, risk, rr in found:
        reward, risk = C.num(reward), C.num(risk)
        assert round(float(reward / risk), len(rr.split(".")[1])) == float(rr), f"{reward} / {risk} != {rr}"
        entry = stop + risk if long else stop - risk
        lo, hi = C.rng(vr["entry"])
        assert lo <= entry <= hi and entry % tick == 0, f"implied entry {entry} not an accepted tick"


@pytest.mark.ledger("CU-06")
@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_setup_explanation_admits_when_the_worst_entry_misses_the_minimum(ex):
    """If the worst accepted entry cannot reach the minimum R:R with a target exactly at the
    stated level, the explanation must say which target or entry would (CU #6d)."""
    vr, long = ex["validRanges"], ex["direction"] == "long"
    stop = C.num(vr["sl"][1] if long else vr["sl"][0])
    _, level = C.stop_and_target_levels(ex)
    worst = C.num(vr["entry"][1] if long else vr["entry"][0])
    if abs(level - worst) / abs(worst - stop) >= POLICY_RR:
        return
    tick = C.ui_step(ex)
    need_tp = worst + POLICY_RR * (worst - stop)
    max_entry = (level + POLICY_RR * stop) / (1 + POLICY_RR)
    max_entry = (max_entry // tick) * tick if long else -((-max_entry) // tick) * tick

    def money(x):
        return f"{float(x):,.2f}" if x.denominator != 1 else f"{int(x):,}"
    assert money(need_tp) in ex["explanation"] and money(max_entry) in ex["explanation"], (need_tp, max_entry)


# =============================================================================== CU #8-#11 risk maths

EXPECTANCY = re.compile(r"\((\d*\.?\d+) × (\d*\.?\d+)\) − \((\d*\.?\d+) × (\d*\.?\d+)\)"
                        r"(?: = (\d*\.?\d+) − (\d*\.?\d+))? = ([+−-]?\d*\.?\d+)R")


@pytest.mark.ledger("CU-08")
def test_every_expectancy_statement_is_arithmetically_correct():
    found = [(p, m) for p, t in doc_strings() for m in EXPECTANCY.finditer(t)]
    assert len(found) >= 4
    bad = []
    for p, m in found:
        a, b, c, d = (Fraction(x) for x in m.group(1, 2, 3, 4))
        stated = m.group(7).replace(MINUS, "-")
        value = a * b - c * d
        if round(float(value), len(stated.split(".")[1])) != float(stated):
            bad.append((p, m.group(0)))
        if m.group(5) and (Fraction(m.group(5)) != a * b or Fraction(m.group(6)) != c * d):
            bad.append((p, m.group(0)))
    assert bad == []


@pytest.mark.ledger("CU-08")
def test_u5_l2_e1_break_even_loss_is_derived_from_trader_a():
    ex = EX["u5_l2_e1"]
    a_text = next(o["text"] for o in ex["options"] if o["text"].startswith("Trader A"))
    win, avg_win = re.search(r"(\d+)% Win Rate, (\d*\.?\d+)R Avg Win", a_text).groups()
    p, w = Fraction(int(win), 100), Fraction(avg_win)
    why = correct(ex)["why"]
    assert "negative" not in why.lower()
    stated = re.search(r"about (\d+\.\d+)R \((\d*\.?\d+) / (\d*\.?\d+)\)", why)
    assert stated, "break-even average loss not stated"
    assert (Fraction(stated.group(2)), Fraction(stated.group(3))) == (p * w, 1 - p)
    assert f"{float(p * w / (1 - p)):.2f}" == stated.group(1)


@pytest.mark.ledger("CU-09")
def test_no_van_tharp_attribution_and_benchmark_is_a_sourced_rule_of_thumb():
    assert [(p, t) for p, t in doc_strings() if "Van Tharp" in t] == []
    bench = [(p, t) for p, t in doc_strings() if re.search(r"0\.2R(?: to |–)\+?0\.8R", t)]
    assert bench, "the 0.2R-0.8R rule of thumb should still be taught (as a rule of thumb)"
    assert [p for p, t in bench if "rule of thumb" not in t or "S14" not in t] == []


def _ci(mean, sd, n):
    h = 1.96 * sd / math.sqrt(n)
    return mean - h, mean + h


@pytest.mark.ledger("CU-10")
def test_u5_b2_states_the_recomputed_confidence_interval():
    ex = EX["u5_b2"]
    w, aw, l, al = re.search(r"(\d+) wins averaging \+(\d*\.?\d+)R and (\d+) losses averaging -(\d*\.?\d+)R",
                             ex["prompt"]).groups()
    xs = [float(aw)] * int(w) + [-float(al)] * int(l)
    n, m = len(xs), sum(xs) / len(xs)
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1))
    lo, hi = _ci(m, sd, n)
    why = correct(ex)["why"]
    assert f"{fmt_signed(lo)} to {fmt_signed(hi)}" in why, (lo, hi)
    assert "strong positive edge" not in correct(ex)["text"].lower()


@pytest.mark.ledger("CU-10")
def test_u5_l2_e2_sample_size_claim_is_recomputed():
    why = next(o["why"] for o in EX["u5_l2_e2"]["options"] if "trades" in o["why"] and "confidence" in o["why"])
    m = re.search(r"(\d+)%-win, \+(\d*\.?\d+)R/−(\d*\.?\d+)R system .*? at (\d+) trades is about (\S+) to (\S+),"
                  r".*? about (\d+) trades", why)
    assert m, why
    p, W, L, n = int(m.group(1)) / 100, float(m.group(2)), float(m.group(3)), int(m.group(4))
    mean = p * W - (1 - p) * L
    sd = math.sqrt(p * (1 - p)) * (W + L)
    lo, hi = _ci(mean, sd, n)
    assert (m.group(5), m.group(6)) == (fmt_signed(lo), fmt_signed(hi))
    assert int(m.group(7)) == math.ceil((1.96 * sd / mean) ** 2)
    assert [(p_, t) for p_, t in doc_strings() if re.search(r"30\s*[–-]\s*50", t)] == []


def _p_run(n, q, k):
    """Exact P(at least one run of >= k losses in n trades), loss probability q."""
    state = [1.0] + [0.0] * (k - 1)
    hit = 0.0
    for _ in range(n):
        new = [0.0] * k
        for r, pr in enumerate(state):
            new[0] += pr * (1 - q)
            if r + 1 >= k:
                hit += pr * q
            else:
                new[r + 1] += pr * q
        state = new
    return hit


STREAK = re.compile(r"about (?:a )?(\d+)%(?: chance)?(?: of (?:at least one|a) \d+-loss streak)? within ([\d,]+)")


@pytest.mark.ledger("CU-11")
@pytest.mark.parametrize("where", ["u5_l3_e2", "guide:u5_l3"])
def test_streak_probabilities_are_exact(where):
    if where.startswith("guide:"):
        text = " ".join(guide_text(GUIDES[where.split(":")[1]]))
        q = int(re.search(r"(\d+)% loss rate", text).group(1)) / 100
    else:
        ex = EX[where]
        text = " ".join(ex_text(ex))
        q = 1 - int(re.search(r"(\d+)% win-rate", text).group(1)) / 100
    k = int(re.search(r"(\d+)-loss streak", text).group(1))
    claims = STREAK.findall(text)
    assert len(claims) >= 2, text
    bad = [(pct, n) for pct, n in claims if round(100 * _p_run(int(n.replace(",", "")), q, k)) != int(pct)]
    assert bad == []
    assert "will hit" not in text


@pytest.mark.ledger("CU-11")
def test_u5_l3_e2_drawdown_figures_still_match_the_formula():
    a = correct(EX["u5_l3_e2"])["text"]
    for risk in re.findall(r"(\d+)% risk = ", a):
        dd = 1 - (1 - int(risk) / 100) ** 10
        assert f"{100 * dd:.1f}% drawdown" in a


# =============================================================================== CU #12, #13, #18, #20, #23

@pytest.mark.ledger("CU-12")
def test_no_invented_time_filter_statistic():
    assert [(p, t) for p, t in doc_strings() if "80%" in t or re.search(r"(?i)filters? out", t)] == []


COUNT_WORDS = {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6}


@pytest.mark.ledger("CU-13")
def test_stated_counts_match_the_answer():
    pat = re.compile(r"\b(\d+|two|three|four|five|six)\b(?: \w+)? (elements|steps|phases)\b", re.I)
    bad = []
    for ex in EX.values():
        m = pat.search(ex["prompt"])
        if not m:
            continue
        n = int(m.group(1)) if m.group(1).isdigit() else COUNT_WORDS[m.group(1).lower()]
        if ex["type"] == "sequence":
            have = len(ex["correctOrder"])
        else:
            have = len([x for x in re.split(r",\s*|\s+&\s+|\s+and\s+", correct(ex)["text"]) if x.strip()])
        if n != have:
            bad.append((ex["id"], n, have))
    assert bad == []


@pytest.mark.ledger("CU-18")
def test_turtle_rule_is_applied_as_documented():
    s13 = next(s for s in C.sources()["sources"] if s["id"] == "S13")
    step, cut = (int(x) for x in re.search(r"For every (\d+)% drawdown, they reduced their trading unit by (\d+)%",
                                            s13["reliability_note"]).groups())
    ex = EX["u5_b1"]
    base = Fraction(re.search(r"risk (\d+)% per trade", ex["prompt"]).group(1))
    dd = int(re.search(r"(\d+)% drawdown", ex["prompt"]).group(1))
    expected = base * (1 - Fraction(cut, 100)) ** (dd // step)
    assert f"about {float(expected):g}% per trade" in correct(ex)["text"]
    assert "institutional" not in ex["prompt"].lower()
    guide = " ".join(guide_text(GUIDES["u5_boss"]))
    for k in (1, 2):
        assert re.search(rf"{float(base * (1 - Fraction(cut, 100)) ** k):g}% after (?:a )?{k * step}%", guide), k


BANNED = ["authentic", "verified institutional", "trusted risk tool", "institutional risk desk",
          "dramatically", "official ict", "will hit a 10-loss"]


@pytest.mark.ledger("CU-20")
@pytest.mark.ledger("CU-23")
def test_no_overclaim_phrases_in_content():
    bad = [(p, w) for p, t in doc_strings() for w in BANNED if w in t.lower()]
    assert bad == []


# =============================================================================== CU #24 guide sources

@pytest.mark.ledger("CU-24")
@pytest.mark.parametrize("lesson", list(GUIDES))
def test_guide_links_registered_sources_and_labels_third_party_sites(lesson):
    g = GUIDES[lesson]
    registry = {s["id"]: s for s in C.sources()["sources"]}
    assert g.get("sources"), "guide lists no source ids"
    assert [i for i in g["sources"] if i not in registry] == []
    link_id = g["link"]["source"]
    assert link_id in g["sources"], f"link source {link_id} not in {g['sources']}"
    if registry[link_id]["kind"] == "third-party":
        assert "not affiliated" in g["link"]["label"]
    assert "medium.com" not in registry[link_id]["url"]


# =============================================================================== P2-16 provenance

@pytest.mark.ledger("CA-M9")
@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in C.charted_exercises()])
def test_every_hand_authored_chart_is_labelled_illustrative(ex):
    assert ex["chart"]["dataProvenance"] == {"kind": "illustrative"}


@pytest.mark.ledger("CA-M9")
def test_illustrative_label_copy_exists():
    assert "not real market data" in NOTICES["illustrative_chart_label"]["text"]


def test_units_validate_once_the_requested_schema_patch_is_applied():
    """Applies the P2-18 schema patch request in memory (dataProvenance on chartSpotter and
    tradeSetup) and proves it is the only schema change legacy units.json needs. A no-op once
    the patch has landed. (Legacy file: still served until the loader switches to v2.)"""
    root = copy.deepcopy(C.schema("legacy-units.schema.json"))
    for name in ("chartSpotter", "tradeSetup"):
        root["$defs"][name]["properties"].setdefault("dataProvenance", {"enum": ["illustrative", "real"]})
    registry = Registry().with_resource(root["$id"], Resource.from_contents(root))
    v = jsonschema.Draft202012Validator(root, registry=registry)
    assert [f"{'/'.join(map(str, e.absolute_path))}: {e.message}" for e in v.iter_errors(C.legacy_units())] == []


# =============================================================================== P2-19 honesty notice

ONBOARD = {p["id"]: p for p in NOTICES["onboarding_honesty"]["points"]}


@pytest.mark.parametrize("pid,needles,source", [
    ("not_advice", ["financial", "advice"], None),
    ("not_affiliated", ["not affiliated", "Michael J. Huddleston", "The Inner Circle Trader"], None),
    ("not_proven", ["not peer-reviewed", "preprint", "no evidence"], "S15"),
    ("most_lose", ["lost money"], "S16"),
    ("own_backtests", ["ES", "NQ", "None showed a measurable edge"], None),
])
def test_onboarding_notice_covers_the_required_points(pid, needles, source):
    point = ONBOARD[pid]
    assert [n for n in needles if n not in point["text"] + point["heading"]] == []
    if source:
        assert source in point["sources"]


def test_notice_sources_resolve():
    known = C.source_ids()
    assert [(p, i) for p, ids in C.walk_key(NOTICES, "sources") for i in ids if i not in known] == []


def test_quoted_source_text_is_copied_verbatim_from_the_registry():
    registry = {s["id"]: " ".join(t for _, t in strings(s)) for s in C.sources()["sources"]}
    bad = []
    for path, item in [(p, v) for p, v in _notice_items()]:
        for quote in re.findall(r'"([^"]+)"', item.get("text", "")):
            if not any(quote in registry[i] for i in item.get("sources", [])):
                bad.append((path, quote))
    assert bad == []


def _notice_items():
    for key, n in NOTICES.items():
        yield key, n
        for p in n.get("points", []):
            yield f"{key}.{p['id']}", p


def test_own_backtest_claims_are_qualitative_and_exclude_eurusd():
    texts = [ONBOARD["own_backtests"]["text"], NOTICES["vault_banner"]["text"],
             NOTICES["footer"]["text"]]
    assert [t for t in texts if re.search(r"\d", t)] == []
    assert [t for t in texts if re.search(r"(?i)eur\s*/?\s*usd", t)] == []


def test_footer_and_vault_banner_carry_the_disclaimers():
    for key in ("footer", "vault_banner"):
        t = NOTICES[key]["text"]
        assert "not financial advice" in t.lower() and "not affiliated" in t.lower()


# =============================================================================== one min-R:R policy (content side)

@pytest.mark.ledger("CU-07")
def test_badge_copy_follows_the_policy():
    b = next(b for b in BADGES if b["id"] == "precision_rr")
    assert POLICY["risk"]["minRRLabel"] in b["desc"]
    assert "2022" not in b["title"], "the badge can be earned on a non-2022-model setup (CU #7)"


# =============================================================================== Fixes Gate round 1 (QA findings)

def _fmt_price(x: float) -> str:
    return f"{x:,.1f}" if round(x, 1) != round(x) else f"{round(x):,}"


@pytest.mark.ledger("CU-06")
@pytest.mark.ledger("CU-14")
def test_u2_b1_ote_band_is_computed_from_the_drawn_leg_and_not_merged_with_the_ce():
    """OTE = the policy OTE band (0.62-0.79 since CU #14) of the drawn leg (OB origin -> BSL
    target). The CE overlay must not be called OTE unless its price is inside that band (CU #6b)."""
    ex = EX["u2_b1"]
    by_style = {o["style"]: o for o in C.overlays(ex)}
    low, high = by_style["ob"]["price"], by_style["bsl"]["price"]
    band = POLICY["ote"]
    ote_hi, ote_lo = high - band["low"] * (high - low), high - band["high"] * (high - low)
    assert _fmt_price(ote_hi) in ex["prompt"] and _fmt_price(ote_lo) in ex["prompt"], (ote_hi, ote_lo)
    for o in C.overlays(ex):
        if "OTE" in o["label"]:
            assert ote_lo <= o["price"] <= ote_hi, f"overlay {o['label']!r} is outside the OTE band"
    assert "BISI / OTE zone" not in ex["prompt"]


@pytest.mark.ledger("CU-05")
def test_u3_l2_e2_asian_high_named_in_the_explanation_is_the_range_top():
    ex = EX["u3_l2_e2"]
    lo, hi = C.stated_entry_zone(ex)        # first range in the prompt: the Asian Range
    named = re.findall(r"Asian High \((\d+\.\d+)\)", ex["explanation"])
    assert named and all(C.num(x) == hi for x in named), (named, hi)
    named_low = re.findall(r"Asian Low \((\d+\.\d+)\)", ex["explanation"])
    assert all(C.num(x) == lo for x in named_low), (named_low, lo)


@pytest.mark.ledger("CU-10")
def test_guide_u5_l2_sample_size_claim_is_tied_to_a_computed_system():
    t = " ".join(GUIDES["u5_l2"]["invalidation"])
    assert "usually" not in t, "no general claim that was not computed"
    m = re.search(r"(\d+)%-win, \+(\d*\.?\d+)R/−(\d*\.?\d+)R system.*? (\d+) trades .*?includes zero", t)
    assert m, t
    p, W, L, n = int(m.group(1)) / 100, float(m.group(2)), float(m.group(3)), int(m.group(4))
    mean = p * W - (1 - p) * L
    sd = math.sqrt(p * (1 - p)) * (W + L)
    lo, hi = _ci(mean, sd, n)
    assert lo < 0 < hi, (lo, hi)
