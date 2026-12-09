"""JSON Schema validation of every content file (P2-09; v2 added in P3-10).

* content/curriculum.json     -> content/schemas/curriculum-v2.schema.json (strict, schemaVersion 2)
* content/units/unit_N.json   -> curriculum-v2.schema.json#/$defs/unitDocument
* content/legacy/units.json   -> content/schemas/legacy-units.schema.json (still served until the
                                 loader switches to v2)
* content/legacy/guides.json  -> legacy-units.schema.json#/$defs/guidesDocument
* content/legacy/badges.json  -> legacy-units.schema.json#/$defs/badgesDocument
* content/windows.json        -> content/schemas/windows.schema.json
* content/sources.json        -> content/schemas/sources.schema.json

The schemas themselves are checked against the draft 2020-12 metaschema, and a few
negative cases prove the legacy and v2 schemas actually reject broken shapes.
"""
import copy

import jsonschema
import pytest
from referencing import Registry, Resource

import contentlib as C
from known_violations import param

SCHEMA_FILES = ["curriculum-v2.schema.json", "legacy-units.schema.json", "windows.schema.json", "sources.schema.json"]


def validator(schema_name: str, pointer: str = ""):
    root = C.schema(schema_name)
    registry = Registry().with_resource(root["$id"], Resource.from_contents(root))
    target = {"$ref": f"{root['$id']}#{pointer}"} if pointer else root
    return jsonschema.Draft202012Validator(target, registry=registry,
                                           format_checker=jsonschema.FormatChecker())


def errors(v, doc):
    return [f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}"
            for e in sorted(v.iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))]


@pytest.mark.parametrize("name", SCHEMA_FILES)
def test_schema_is_valid_draft_2020_12(name):
    jsonschema.Draft202012Validator.check_schema(C.schema(name))


V2 = "curriculum-v2.schema.json"
CASES = {
    "curriculum.json": (lambda: C.curriculum(), V2, ""),
    **{f"units/{p.name}": ((lambda p=p: C.read_json(p)), V2, "/$defs/unitDocument") for p in C.unit_files()},
    "legacy/units.json": (lambda: C.legacy_units(), "legacy-units.schema.json", ""),
    "legacy/guides.json": (lambda: C.legacy_guides(), "legacy-units.schema.json", "/$defs/guidesDocument"),
    "legacy/badges.json": (lambda: C.legacy_badges(), "legacy-units.schema.json", "/$defs/badgesDocument"),
    "windows.json": (lambda: C.windows(), "windows.schema.json", ""),
    "sources.json": (lambda: C.sources(), "sources.schema.json", ""),
}


@pytest.mark.parametrize("name", [param("content_file_matches_schema", n, n) for n in CASES])
def test_content_file_matches_schema(name):
    load, schema_name, pointer = CASES[name]
    assert errors(validator(schema_name, pointer), load()) == []


# --- the legacy schema must reject broken shapes (guards against a schema that accepts anything)

def _first(kind):
    units = copy.deepcopy(C.legacy_units())
    for unit in units:
        for lesson in unit["lessons"]:
            for ex in lesson["exercises"]:
                if ex["type"] == kind:
                    return units, ex
    raise AssertionError(f"no {kind} exercise in units.json")


def _mutations():
    def unknown_type(ex): ex["type"] = "drag_drop"
    def mc_missing_is_correct(ex): del ex["options"][0]["isCorrect"]
    def mc_extra_key(ex): ex["correct"] = "a"
    def chart_target_negative(ex): ex["target"]["index"] = -1
    def chart_bad_overlay_style(ex): ex["overlays"][0]["style"] = "purple"
    def candle_string_price(ex): ex["candles"][0]["h"] = "1.0838"
    def sequence_duplicate_step(ex): ex["correctOrder"][1] = ex["correctOrder"][0]
    def sequence_too_long(ex): ex["correctOrder"] = [f"step {i}" for i in range(7)]
    def trade_missing_min_rr(ex): del ex["validRanges"]["minRR"]
    def trade_bad_direction(ex): ex["direction"] = "up"
    return [
        ("multiple_choice", unknown_type), ("multiple_choice", mc_missing_is_correct),
        ("multiple_choice", mc_extra_key), ("chart_spotter", chart_target_negative),
        ("chart_spotter", chart_bad_overlay_style), ("chart_spotter", candle_string_price),
        ("sequence", sequence_duplicate_step), ("sequence", sequence_too_long),
        ("trade_setup", trade_missing_min_rr), ("trade_setup", trade_bad_direction),
    ]


@pytest.mark.parametrize("kind,mutate", _mutations(), ids=[m.__name__ for _, m in _mutations()])
def test_legacy_schema_rejects(kind, mutate):
    units, ex = _first(kind)
    mutate(ex)
    assert errors(validator("legacy-units.schema.json"), units), f"schema accepted {mutate.__name__}"


def test_guides_schema_rejects_unknown_lesson_key_and_bad_source_id():
    v = validator("legacy-units.schema.json", "/$defs/guidesDocument")
    guides = copy.deepcopy(C.legacy_guides())
    first = next(iter(guides.values()))
    guides["not_a_lesson"] = copy.deepcopy(first)
    assert errors(v, guides)
    guides = copy.deepcopy(C.legacy_guides())
    next(iter(guides.values()))["sources"] = ["Smith2020"]
    assert errors(v, guides)


# --- the v2 schema is strict: it must reject broken or legacy-shaped content

def _first_v2(kind):
    docs = [copy.deepcopy(d) for d in C.units()]
    for doc in docs:
        for lesson in doc["lessons"]:
            for ex in lesson["exercises"]:
                if ex["type"] == kind:
                    return doc, lesson, ex
    raise AssertionError(f"no {kind} exercise in the v2 units")


def _v2_mutations():
    def unknown_type(doc, lesson, ex): ex["type"] = "drag_drop"
    def mc_legacy_is_correct_flag(doc, lesson, ex): ex["options"][0]["isCorrect"] = True
    def mc_missing_correct(doc, lesson, ex): del ex["correct"]
    def mc_correct_not_a_letter(doc, lesson, ex): ex["correct"] = "A"
    def unknown_exercise_field(doc, lesson, ex): ex["hint"] = "x"
    def chart_target_negative(doc, lesson, ex): ex["target"]["index"] = -1
    def chart_bad_overlay_style(doc, lesson, ex): ex["chart"]["overlays"][0]["style"] = "purple"
    def chart_string_price(doc, lesson, ex): ex["chart"]["candles"][0]["h"] = "1.0838"
    def chart_without_provenance(doc, lesson, ex): del ex["chart"]["dataProvenance"]
    def chart_legacy_provenance_string(doc, lesson, ex): ex["chart"]["dataProvenance"] = "illustrative"
    def chart_real_without_episode(doc, lesson, ex): ex["chart"]["dataProvenance"] = {"kind": "real"}
    def chart_legacy_flat_candles(doc, lesson, ex): ex["candles"] = ex["chart"]["candles"]
    def sequence_duplicate_step(doc, lesson, ex): ex["correctOrder"][1] = ex["correctOrder"][0]
    def trade_per_item_min_rr(doc, lesson, ex): ex["validRanges"]["minRR"] = 2
    def trade_legacy_tick_size(doc, lesson, ex): ex["tickSize"] = ex.pop("uiStep")
    def trade_missing_instrument(doc, lesson, ex): del ex["instrument"]
    def lesson_legacy_type_boss(doc, lesson, ex): lesson["kind"] = "boss"
    def lesson_without_guide(doc, lesson, ex): del lesson["guide"]
    def guide_legacy_source_url(doc, lesson, ex): lesson["guide"]["sourceUrl"] = "https://example.com"
    def guide_bad_source_id(doc, lesson, ex): lesson["guide"]["sources"] = ["Smith2020"]
    def guide_invalidation_string(doc, lesson, ex): lesson["guide"]["invalidation"] = "text"
    def unit_tailwind_classes(doc, lesson, ex): doc["unit"]["bannerBg"] = "from-sky-600/25"
    def unit_unknown_color_token(doc, lesson, ex): doc["unit"]["color"] = "text-sky-400"
    def ex_bad_evidence_level(doc, lesson, ex): ex["evidence"] = "proven"
    return [
        ("multiple_choice", unknown_type), ("multiple_choice", mc_legacy_is_correct_flag),
        ("multiple_choice", mc_missing_correct), ("multiple_choice", mc_correct_not_a_letter),
        ("multiple_choice", unknown_exercise_field), ("chart_spotter", chart_target_negative),
        ("chart_spotter", chart_bad_overlay_style), ("chart_spotter", chart_string_price),
        ("chart_spotter", chart_without_provenance), ("chart_spotter", chart_legacy_provenance_string),
        ("chart_spotter", chart_real_without_episode), ("chart_spotter", chart_legacy_flat_candles),
        ("sequence", sequence_duplicate_step), ("trade_setup", trade_per_item_min_rr),
        ("trade_setup", trade_legacy_tick_size), ("trade_setup", trade_missing_instrument),
        ("multiple_choice", lesson_legacy_type_boss), ("multiple_choice", lesson_without_guide),
        ("multiple_choice", guide_legacy_source_url), ("multiple_choice", guide_bad_source_id),
        ("multiple_choice", guide_invalidation_string), ("multiple_choice", unit_tailwind_classes),
        ("multiple_choice", unit_unknown_color_token), ("multiple_choice", ex_bad_evidence_level),
    ]


@pytest.mark.parametrize("kind,mutate", _v2_mutations(), ids=[m.__name__ for _, m in _v2_mutations()])
def test_v2_unit_schema_rejects(kind, mutate):
    doc, lesson, ex = _first_v2(kind)
    assert errors(validator(V2, "/$defs/unitDocument"), doc) == [], "fixture must start valid"
    mutate(doc, lesson, ex)
    assert errors(validator(V2, "/$defs/unitDocument"), doc), f"schema accepted {mutate.__name__}"


def _index_mutations():
    def wrong_schema_version(ix): ix["schemaVersion"] = 1
    def unknown_top_level_key(ix): ix["guides"] = {}
    def policy_without_min_rr(ix): del ix["policy"]["risk"]["minRR"]
    def policy_bad_min_rr_label(ix): ix["policy"]["risk"]["minRRLabel"] = "two to one"
    def pass_threshold_above_one(ix): ix["policy"]["pass"]["checkpoint"] = 80
    def ote_without_sources(ix): del ix["policy"]["ote"]["sources"]
    def badge_without_rule(ix): del ix["badges"][0]["rule"]
    def badge_rule_both_comparators(ix): ix["badges"][1]["rule"]["all"][0]["countGte"] = 1
    def badge_rule_unknown_policy(ix): ix["badges"][3]["rule"]["all"][1]["gte"] = {"policy": "maxRR"}
    def notice_missing_footer(ix): del ix["notices"]["items"]["footer"]
    def index_unit_bad_file(ix): ix["units"][0]["file"] = "legacy/units.json"
    return [wrong_schema_version, unknown_top_level_key, policy_without_min_rr, policy_bad_min_rr_label,
            pass_threshold_above_one, ote_without_sources, badge_without_rule, badge_rule_both_comparators,
            badge_rule_unknown_policy, notice_missing_footer, index_unit_bad_file]


@pytest.mark.parametrize("mutate", _index_mutations(), ids=[m.__name__ for m in _index_mutations()])
def test_v2_index_schema_rejects(mutate):
    ix = copy.deepcopy(C.curriculum())
    mutate(ix)
    assert errors(validator(V2), ix), f"schema accepted {mutate.__name__}"
