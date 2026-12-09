"""tools/convert_content_v2.py: legacy -> schemaVersion 2 loses nothing (task P3-10).

* Round trip: to_legacy(convert(legacy)) == legacy, deep-equal (guide URLs compared without a
  trailing slash, because the registry stores S14 with one).
* Item by item: every legacy unit, lesson, guide, exercise, option, why, explanation, candle,
  overlay, target, range, badge, notice and policy value is present and equal in the v2 base
  conversion. Counts come from the legacy files, never typed here.
* The committed v2 files are exactly what the converter builds (same check as --check).
* The P3-10 fixes change only what they declare: every edit is old -> new on one field with a
  ledger id; reverting the declared edits restores the base conversion; the G1 step only adds
  'sources'; the CA-M3 rebalance only reorders options (same texts, whys and correct answer).

Skipped once content/legacy/ is deleted (the v2 files are then the source of truth).
"""
from __future__ import annotations

import collections
import copy

import jsonschema
import pytest
from referencing import Registry, Resource

import contentlib as C

pytestmark = pytest.mark.skipif(not (C.LEGACY / "units.json").exists(),
                                reason="content/legacy removed: the converter is retired")

CV = C.converter()


@pytest.fixture(scope="module")
def legacy():
    return CV.load_legacy(C.REPO)


@pytest.fixture(scope="module")
def base(legacy):
    return CV.convert(legacy)


def _norm_guides(guides):
    out = copy.deepcopy(guides)
    for g in out.values():
        g["sourceUrl"] = C.norm_url(g["sourceUrl"])
    return out


# =============================================================================== round trip

def test_round_trip_is_deep_equal(legacy, base):
    want = CV.legacy_payload(legacy)
    got = CV.to_legacy(base, legacy["sources"])
    assert got["units"] == want["units"]
    assert _norm_guides(got["guides"]) == _norm_guides(want["guides"])
    assert got["badges"] == want["badges"]
    assert got["notices"] == want["notices"]
    assert got["policy"] == want["policy"]


def test_converter_is_deterministic(legacy):
    a, log_a = CV.apply_fixes(CV.convert(legacy), legacy["sources"])
    b, log_b = CV.apply_fixes(CV.convert(copy.deepcopy(legacy)), legacy["sources"])
    assert a == b and log_a == log_b


# =============================================================================== item by item

def _v2_index(base):
    lessons, exercises = {}, {}
    for doc in base["units"].values():
        for lesson in doc["lessons"]:
            lessons[lesson["id"]] = lesson
            for ex in lesson["exercises"]:
                exercises[ex["id"]] = ex
    return lessons, exercises


def test_every_legacy_unit_lesson_and_guide_is_present_and_equal(legacy, base):
    lessons, _ = _v2_index(base)
    registry = {s["id"]: s for s in legacy["sources"]["sources"]}
    assert list(base["units"]) == [u["id"] for u in legacy["units"]]
    for unit in legacy["units"]:
        v2 = base["units"][unit["id"]]
        meta = v2["unit"]
        assert (meta["number"], meta["title"], meta["level"], meta["description"], meta["color"]) == (
            unit["number"], unit["title"], unit["level"], unit["description"], unit["color"])
        assert CV.unit_classes(meta["color"]) == {"bannerBg": unit["bannerBg"], "badgeColor": unit["badgeColor"]}
        assert [lesson["id"] for lesson in v2["lessons"]] == [lesson["id"] for lesson in unit["lessons"]]
        for lesson in unit["lessons"]:
            got = lessons[lesson["id"]]
            assert (got["title"], got["icon"], got["xpReward"]) == (lesson["title"], lesson["icon"], lesson["xpReward"])
            assert got["kind"] == {"standard": "standard", "boss": "checkpoint"}[lesson["type"]]
            assert [ex["id"] for ex in got["exercises"]] == [ex["id"] for ex in lesson["exercises"]]
            g, lg = got["guide"], legacy["guides"][lesson["id"]]
            assert (g["summary"], g["rules"], g["invalidation"], g["sources"]) == (
                lg["summary"], lg["rules"], [lg["invalidation"]], lg["sources"])
            assert g["link"]["label"] == lg["sourceLabel"]
            assert C.norm_url(registry[g["link"]["source"]]["url"]) == C.norm_url(lg["sourceUrl"])
    assert sum(len(d["lessons"]) for d in base["units"].values()) == len(legacy["guides"])


def test_every_legacy_exercise_option_and_explanation_is_present_and_equal(legacy, base):
    _, exercises = _v2_index(base)
    min_rr = base["index"]["policy"]["risk"]["minRR"]
    seen = collections.Counter()
    for unit in legacy["units"]:
        for lesson in unit["lessons"]:
            for ex in lesson["exercises"]:
                got = exercises[ex["id"]]
                seen[ex["type"]] += 1
                assert (got["type"], got["prompt"]) == (ex["type"], ex["prompt"]), ex["id"]
                if ex["type"] == "multiple_choice":
                    assert [(o["id"], o["text"], o["why"], o["id"] == got["correct"]) for o in got["options"]] == [
                        (o["id"], o["text"], o["why"], o["isCorrect"]) for o in ex["options"]], ex["id"]
                    continue
                assert got["explanation"] == ex["explanation"], ex["id"]
                if ex["type"] == "sequence":
                    assert got["correctOrder"] == ex["correctOrder"], ex["id"]
                    continue
                chart = got["chart"]
                assert (chart["symbol"], chart["candles"], chart["overlays"]) == (
                    ex["symbol"], ex["candles"], ex["overlays"]), ex["id"]
                assert chart["dataProvenance"]["kind"] == ex["dataProvenance"], ex["id"]
                assert got.get("statKey") == ex.get("statKey"), ex["id"]
                if ex["type"] == "chart_spotter":
                    assert got["target"] == ex["target"], ex["id"]
                else:
                    vr = ex["validRanges"]
                    assert (got["direction"], got["uiStep"]) == (ex["direction"], ex["tickSize"]), ex["id"]
                    assert got["validRanges"] == {"entry": vr["entry"], "sl": vr["sl"], "tp": vr["tp"]}, ex["id"]
                    assert vr["minRR"] == min_rr, f"{ex['id']}: per-item minRR differs from the policy"
                    assert got["instrument"] == ex["symbol"].split()[0]
    want = collections.Counter(ex["type"] for u in legacy["units"] for lesson in u["lessons"] for ex in lesson["exercises"])
    assert seen == want and sum(seen.values()) == len(exercises)


def test_badges_notices_and_policy_are_carried_over(legacy, base):
    ix = base["index"]
    assert [{k: b[k] for k in ("id", "icon", "title", "desc")} for b in ix["badges"]] == legacy["badges"]
    assert ix["notices"]["items"] == legacy["notices"]["notices"]
    assert ix["notices"]["rules"] == legacy["notices"]["description"]
    risk = legacy["policy"]["risk"]
    assert (ix["policy"]["risk"]["minRR"], ix["policy"]["risk"]["minRRLabel"]) == (risk["min_rr"], risk["min_rr_label"])
    assert ix["policy"]["instruments"] == legacy["policy"]["instruments"]


# =============================================================================== committed files

def test_committed_v2_files_equal_the_converter_build():
    v2, _ = CV.build(C.REPO)
    files = CV.rendered_files(v2)
    stale = [p.relative_to(C.REPO).as_posix() for p, text in files.items()
             if not p.exists() or p.read_text(encoding="utf-8") != text]
    assert stale == [], "run: py -3.12 tools/convert_content_v2.py"
    extra = sorted(set((C.CONTENT / "units").glob("*.json")) - set(files))
    assert extra == []


def test_final_v2_converts_back_to_a_valid_legacy_document(legacy):
    """to_legacy() doubles as an adapter: the fixed v2 content still fits the legacy schema."""
    v2, _ = CV.build(C.REPO)
    back = CV.to_legacy(v2, legacy["sources"])
    root = C.schema("legacy-units.schema.json")
    registry = Registry().with_resource(root["$id"], Resource.from_contents(root))
    v = jsonschema.Draft202012Validator(root, registry=registry)
    assert [e.message for e in v.iter_errors(back["units"])] == []


# =============================================================================== the fixes change only what they declare

LEDGER = {i["id"]: i for i in C.ledger()["issues"]}


def test_every_declared_edit_names_a_ledger_issue_or_the_task():
    bad = [(e.ledger, e.ref) for e in CV.EDITS if e.ledger not in LEDGER and e.ledger != "P3-10"]
    assert bad == []


def test_every_edit_changes_its_value():
    assert [e.ref for e in CV.EDITS if e.old == e.new] == []


def test_reverting_the_declared_edits_restores_the_base_conversion(base):
    work = copy.deepcopy(base)
    log = []
    for e in CV.EDITS:
        e.apply(work, log)
    assert [ref for _, ref in log] == [e.ref for e in CV.EDITS]
    for e in reversed(CV.EDITS):
        container, key = CV.resolve(work, e.ref)
        if e.old is CV.MISSING:
            del container[key]
        else:
            container[key] = copy.deepcopy(e.old)
    assert work == base


def test_an_edit_refuses_text_it_was_not_written_for(base):
    work = copy.deepcopy(base)
    edit = next(e for e in CV.EDITS if isinstance(e.old, str))
    container, key = CV.resolve(work, edit.ref)
    container[key] = edit.old + " (changed upstream)"
    with pytest.raises(ValueError):
        edit.apply(work, [])


def test_g1_step_only_adds_inline_cited_source_ids(base, legacy):
    before = copy.deepcopy(base)
    for e in CV.EDITS:
        e.apply(before, [])
    after = copy.deepcopy(before)
    log = []
    CV.derive_exercise_sources(after, log, C.source_ids())
    assert {ref.rsplit(".", 1)[1] for _, ref in log} <= {"sources"}
    for _, ref in log:
        container, key = CV.resolve(after, ref)
        del container[key]
    assert after == before


def test_rebalance_only_reorders_options_and_keeps_the_answer(base):
    before = copy.deepcopy(base)
    for e in CV.EDITS:
        e.apply(before, [])
    CV.derive_exercise_sources(before, [], C.source_ids())
    after = copy.deepcopy(before)
    log = []
    CV.rebalance_mc_positions(after, log)
    _, ex_before = _v2_index(before)
    _, ex_after = _v2_index(after)

    def bag(ex):
        return sorted((o["text"], o["why"], o["id"] == ex["correct"]) for o in ex["options"])

    changed = {ref.split(".")[0] for _, ref in log}
    for ex_id, ex in ex_after.items():
        old = ex_before[ex_id]
        if ex["type"] != "multiple_choice":
            assert ex == old
            continue
        assert ex_id in changed
        assert bag(ex) == bag(old), ex_id
        assert {k: v for k, v in ex.items() if k not in ("options", "correct")} == {
            k: v for k, v in old.items() if k not in ("options", "correct")}
        # the non-correct options keep their relative order
        assert [o["text"] for o in ex["options"] if o["id"] != ex["correct"]] == [
            o["text"] for o in old["options"] if o["id"] != old["correct"]]
    # nothing outside the exercises moved
    for uid in before["units"]:
        assert after["units"][uid]["unit"] == before["units"][uid]["unit"]
    assert after["index"] == before["index"]


def test_change_log_names_exactly_the_issues_this_task_fixes(legacy):
    _, log = CV.apply_fixes(CV.convert(legacy), legacy["sources"])
    assert {i for i, _ in log} == {"CU-14", "CU-15", "CU-16", "CU-17", "CU-19", "CU-21", "CU-22", "CU-26",
                                   "CU-27", "CA-M3", "G1", "P3-10"}
