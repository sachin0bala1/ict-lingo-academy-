"""Content invariants for the schemaVersion 2 curriculum (PLAN gate G3; P2-09, ported to v2 in P3-10).

Ids, index consistency, multiple choice, candles, chart targets, sequences, guides and trade
setups. Known violations are strict xfails from known_violations.py (ledger ids).
All prices, levels and thresholds are read from content/curriculum.json, content/units/*.json,
the prompts, or src/app/app.js; nothing is hand-typed here.
"""
import collections
import math
from fractions import Fraction

import pytest

import contentlib as C
from known_violations import param, xfail_if_known

INDEX = C.curriculum()
UNITS = C.units()
LESSONS = C.lessons()
EXERCISES = C.exercises()
MC = C.exercises("multiple_choice")
CHARTED = C.charted_exercises()
SPOTTERS = C.exercises("chart_spotter")
SEQUENCES = C.exercises("sequence")
SETUPS = C.exercises("trade_setup")


def dupes(values):
    return sorted(v for v, n in collections.Counter(values).items() if n > 1)


# =============================================================================== index and ids

def test_index_lists_every_unit_file_in_order_with_its_lessons():
    """CA-m8 (content side): curriculum.json is a complete index of unit and lesson ids, so
    the app can count progress against known ids only."""
    on_disk = sorted(p.name for p in (C.CONTENT / "units").glob("*.json"))
    assert sorted(p.name for p in C.unit_files()) == on_disk
    for entry, doc in zip(INDEX["units"], UNITS):
        assert entry["id"] == doc["unit"]["id"] and entry["number"] == doc["unit"]["number"]
        assert entry["file"] == f"units/{doc['unit']['id']}.json"
        assert entry["lessons"] == [lesson["id"] for lesson in doc["lessons"]]


def test_unit_ids_and_numbers_are_unique_and_sequential():
    meta = [doc["unit"] for doc in UNITS]
    assert dupes(u["id"] for u in meta) == []
    assert [u["number"] for u in meta] == list(range(1, len(meta) + 1))
    assert [u["id"] for u in meta] == [f"unit_{u['number']}" for u in meta]


def test_every_unit_file_is_schema_version_2():
    assert INDEX["schemaVersion"] == 2
    assert [doc["unit"]["id"] for doc in UNITS if doc["schemaVersion"] != 2] == []


def test_lesson_ids_unique():
    assert dupes(lesson["id"] for lesson in LESSONS) == []


def test_exercise_ids_unique():
    assert dupes(ex["id"] for ex in EXERCISES) == []


def test_ids_unique_across_units_lessons_and_exercises():
    every = [d["unit"]["id"] for d in UNITS] + [lesson["id"] for lesson in LESSONS] + [ex["id"] for ex in EXERCISES]
    assert dupes(every) == []


def test_lesson_and_exercise_ids_carry_their_unit_number():
    wrong = [item["id"] for doc in UNITS for lesson in doc["lessons"]
             for item in [lesson, *lesson["exercises"]]
             if not item["id"].startswith(f"u{doc['unit']['number']}_")]
    assert wrong == []


def test_badge_ids_unique():
    assert dupes(b["id"] for b in C.badges()) == []


def test_each_unit_has_exactly_one_checkpoint_and_it_is_last():
    bad = [d["unit"]["id"] for d in UNITS
           if [lesson["kind"] for lesson in d["lessons"]].count("checkpoint") != 1
           or d["lessons"][-1]["kind"] != "checkpoint"]
    assert bad == []


def test_every_lesson_embeds_a_guide_with_a_summary_rules_and_invalidation():
    bad = [lesson["id"] for lesson in LESSONS
           if not (lesson["guide"]["summary"] and lesson["guide"]["rules"] and lesson["guide"]["invalidation"])]
    assert bad == []


def test_stat_keys_exist_in_legacy_default_state():
    keys = C.default_stats_keys()
    bad = [(ex["id"], ex["statKey"]) for ex in EXERCISES if "statKey" in ex and ex["statKey"] not in keys]
    assert bad == []


def test_content_has_no_styling_classes():
    """PLAN §3.1: content is data only; colours are tokens, not Tailwind class strings."""
    import re
    cls = re.compile(r"\b(?:from|to|border|text|bg)-[a-z]+-\d{2,3}(?:/\d+)?\b")
    texts = [p.read_text(encoding="utf-8") for p in [C.CURRICULUM, *C.unit_files()]]
    assert [m.group(0) for t in texts for m in cls.finditer(t)] == []


# =============================================================================== multiple choice

@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in MC])
def test_mc_correct_id_names_exactly_one_option(ex):
    assert [o["id"] for o in ex["options"]].count(ex["correct"]) == 1


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in MC])
def test_mc_option_ids_and_texts_unique(ex):
    assert dupes(o["id"] for o in ex["options"]) == []
    assert dupes(o["text"].strip().lower() for o in ex["options"]) == []


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in MC])
def test_mc_option_ids_follow_the_stored_order(ex):
    """Ids are a, b, c, ... in data order, so 'correct' also names the stored position."""
    assert [o["id"] for o in ex["options"]] == list("abcdef"[:len(ex["options"])])


MAX_POSITION_SHARE = Fraction(2, 5)  # G3: no answer position correct more than 40% of the time


@pytest.mark.ledger("CA-M3")
@xfail_if_known("mc_answer_position_balance")
def test_mc_answer_position_balance():
    positions = collections.Counter(
        next(i for i, o in enumerate(ex["options"]) if C.is_correct(ex, o)) for ex in MC)
    worst, count = positions.most_common(1)[0]
    share = Fraction(count, len(MC))
    assert share <= MAX_POSITION_SHARE, (
        f"position {'abcdefgh'[worst]!r} is correct in {count}/{len(MC)} MC items "
        f"({float(share):.0%} > {float(MAX_POSITION_SHARE):.0%}); distribution {dict(sorted(positions.items()))}")


@pytest.mark.ledger("CA-M3")
def test_mc_answer_position_balance_within_each_unit_is_not_degenerate():
    """No unit has every correct answer in the same position (a learner reading one unit's
    data, or a renderer that forgets to shuffle, would see the pattern)."""
    bad = []
    for doc in UNITS:
        pos = [next(i for i, o in enumerate(ex["options"]) if C.is_correct(ex, o))
               for lesson in doc["lessons"] for ex in lesson["exercises"] if ex["type"] == "multiple_choice"]
        if len(pos) >= 3 and len(set(pos)) == 1:
            bad.append(doc["unit"]["id"])
    assert bad == []


# =============================================================================== candles

def _candle_cases():
    return [pytest.param(ex, id=ex["id"]) for ex in CHARTED]


@pytest.mark.parametrize("ex", _candle_cases())
def test_candle_ohlc_sanity(ex):
    bad = []
    for i, c in enumerate(C.candles(ex)):
        vals = [c[k] for k in "ohlc"]
        if not all(isinstance(v, (int, float)) and math.isfinite(v) and v > 0 for v in vals):
            bad.append((i, c["t"], "non-finite or non-positive price"))
            continue
        if c["h"] < max(c["o"], c["c"]):
            bad.append((i, c["t"], "high below max(open, close)"))
        if c["l"] > min(c["o"], c["c"]):
            bad.append((i, c["t"], "low above min(open, close)"))
    assert bad == []


@pytest.mark.parametrize("ex", _candle_cases())
def test_candle_labels_unique(ex):
    assert dupes(c["t"] for c in C.candles(ex)) == []


@pytest.mark.parametrize("ex", _candle_cases())
def test_every_chart_declares_its_data_provenance(ex):
    assert ex["chart"]["dataProvenance"]["kind"] in {"illustrative", "real"}


def test_charts_sharing_a_scenario_show_the_same_bars():
    """CU #26: one dataset per scenario. Charts tagged with the same scenario id agree on
    every bar label they share (one may show fewer bars than the other)."""
    groups = collections.defaultdict(list)
    for ex in CHARTED:
        if "scenario" in ex["chart"]:
            groups[ex["chart"]["scenario"]].append(ex)
    assert groups, "no scenario-tagged charts"
    bad = []
    for sid, exs in groups.items():
        assert len(exs) >= 2, f"scenario {sid} is used by one chart only"
        ref = {c["t"]: c for c in C.candles(exs[0])}
        for ex in exs[1:]:
            bad += [(sid, ex["id"], c["t"]) for c in C.candles(ex) if c["t"] in ref and ref[c["t"]] != c]
            shared = [c["t"] for c in C.candles(ex) if c["t"] in ref]
            assert shared, f"{ex['id']} shares no bar with {exs[0]['id']}"
    assert bad == []


# =============================================================================== chart spotter

@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SPOTTERS])
def test_chart_spotter_target_index_in_range(ex):
    t = ex["target"]
    assert t["kind"] == "candle"
    assert isinstance(t["index"], int) and not isinstance(t["index"], bool)
    assert 0 <= t["index"] < len(C.candles(ex)), f"target {t['index']} outside 0..{len(C.candles(ex)) - 1}"


# =============================================================================== sequence

@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SEQUENCES])
def test_sequence_has_2_to_6_unique_non_empty_steps(ex):
    steps = ex["correctOrder"]
    assert 2 <= len(steps) <= 6
    assert all(isinstance(s, str) and s.strip() for s in steps)
    # unique after trimming: the grader compares strings, so twins are ambiguous (CA-m5)
    assert dupes(s.strip() for s in steps) == []


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SEQUENCES])
def test_sequence_fits_legacy_renderer_slots(ex):
    """The legacy renderer hard-codes its answer slots (CA-m5); a longer sequence would be
    impossible to answer. Becomes a no-op once the renderer stops using a fixed list."""
    slots = C.legacy_sequence_slots()
    if slots is not None:
        assert len(ex["correctOrder"]) <= slots


# =============================================================================== trade setup

def _setup_cases(check):
    return [param(check, ex["id"], ex) for ex in SETUPS]


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_instrument_is_in_the_policy_and_ui_step_is_a_tick_multiple(ex):
    instruments = C.policy()["instruments"]
    assert ex["instrument"] in instruments
    assert ex["instrument"] == C.symbol(ex).split()[0], "chart symbol and instrument disagree"
    tick = C.num(instruments[ex["instrument"]]["tick"])
    assert C.ui_step(ex) % tick == 0


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_ranges_well_formed_and_ordered_for_direction(ex):
    vr = ex["validRanges"]
    e, s, t = C.rng(vr["entry"]), C.rng(vr["sl"]), C.rng(vr["tp"])
    assert all(lo <= hi for lo, hi in (e, s, t))
    if ex["direction"] == "long":
        assert s[1] < e[0] and e[1] < t[0], "long needs every SL < every entry < every TP"
    else:
        assert t[1] < e[0] and e[1] < s[0], "short needs every TP < every entry < every SL"


@pytest.mark.parametrize("ex", [pytest.param(ex, id=ex["id"]) for ex in SETUPS])
def test_trade_stated_levels_are_derivable(ex):
    """Sanity for the derivations below: the prompt states an entry zone, and the stop and
    target levels read from the overlays are numbers the prompt itself mentions."""
    assert C.stated_entry_zone(ex) is not None, "prompt states no entry zone"
    stop, target = C.stop_and_target_levels(ex)
    assert stop is not None and target is not None
    nums = C.prompt_numbers(ex["prompt"])
    assert stop in nums, f"derived stop level {stop} not mentioned in the prompt"
    assert target in nums, f"derived target level {target} not mentioned in the prompt"


@pytest.mark.parametrize("ex", _setup_cases("trade_stop_beyond_stated_level"))
def test_trade_stop_beyond_stated_level(ex):
    stop, _ = C.stop_and_target_levels(ex)
    lo, hi = C.rng(ex["validRanges"]["sl"])
    if ex["direction"] == "long":
        assert hi < stop, f"accepted SL up to {hi} is not below the stated level {stop}"
    else:
        assert lo > stop, f"accepted SL from {lo} is not above the stated level {stop}"


@pytest.mark.parametrize("ex", _setup_cases("trade_target_at_or_beyond_stated_level"))
def test_trade_target_at_or_beyond_stated_level(ex):
    _, target = C.stop_and_target_levels(ex)
    lo, hi = C.rng(ex["validRanges"]["tp"])
    if ex["direction"] == "long":
        assert lo >= target, f"accepted TP from {lo} is below the stated target {target}"
    else:
        assert hi <= target, f"accepted TP up to {hi} is above the stated target {target}"


@pytest.mark.parametrize("ex", _setup_cases("trade_entry_inside_stated_zone"))
def test_trade_entry_inside_stated_zone(ex):
    zlo, zhi = C.stated_entry_zone(ex)
    lo, hi = C.rng(ex["validRanges"]["entry"])
    assert zlo <= lo and hi <= zhi, f"accepted entry {lo}..{hi} not inside the stated zone {zlo}..{zhi}"


@pytest.mark.parametrize("ex", [param("trade_minrr_matches_prompt", ex["id"], ex)
                                for ex in SETUPS if C.stated_min_rr(ex) is not None])
def test_trade_minrr_matches_prompt(ex):
    assert C.min_rr() == C.stated_min_rr(ex), (
        f"policy minRR {float(C.min_rr())} vs prompt 1:{C.stated_min_rr(ex)}")


@pytest.mark.parametrize("ex", _setup_cases("trade_min_rr_reachable_across_entry_range"))
def test_trade_min_rr_reachable_across_entry_range(ex):
    """G3: the required minimum R:R (policy minRR, or the prompt's if stricter) is reachable
    from EVERY entry the UI accepts, using a stop strictly beyond the stated level and a
    target at/beyond the stated level, all inside the accepted ranges and on the UI grid."""
    required = max(C.min_rr(), C.stated_min_rr(ex) or 0)
    short = [(str(e), None if rr is None else round(float(rr), 3))
             for e, rr in C.best_rr_per_entry(ex) if rr is None or rr < required]
    assert short == [], f"entries that cannot reach 1:{float(required)} (entry, best R:R): {short}"


@xfail_if_known("trade_single_min_rr_policy")
def test_trade_single_min_rr_policy():
    """G3: one consistent minimum R:R policy. v2 trade setups carry no per-item minRR, the
    precision_rr badge rule points at the policy, and the running legacy app's badge
    literal equals the policy value."""
    assert [ex["id"] for ex in SETUPS if "minRR" in ex["validRanges"]] == []
    rule = next(b["rule"] for b in C.badges() if b["id"] == "precision_rr")
    assert {"path": "stats.bestSetupRR", "gte": {"policy": "minRR"}} in rule["all"]
    assert C.precision_rr_badge_threshold() == C.min_rr()
