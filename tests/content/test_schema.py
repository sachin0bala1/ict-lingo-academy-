"""JSON Schema validation of every content file (P2-09).

* content/legacy/units.json   -> content/schemas/legacy-units.schema.json
* content/legacy/guides.json  -> legacy-units.schema.json#/$defs/guidesDocument
* content/legacy/badges.json  -> legacy-units.schema.json#/$defs/badgesDocument
* content/windows.json        -> content/schemas/windows.schema.json
* content/sources.json        -> content/schemas/sources.schema.json

The schemas themselves are checked against the draft 2020-12 metaschema, and a few
negative cases prove the legacy schema actually rejects broken shapes.
"""
import copy

import jsonschema
import pytest
from referencing import Registry, Resource

import contentlib as C
from known_violations import param

SCHEMA_FILES = ["legacy-units.schema.json", "windows.schema.json", "sources.schema.json"]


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


CASES = {
    "legacy/units.json": (lambda: C.units(), "legacy-units.schema.json", ""),
    "legacy/guides.json": (lambda: C.guides(), "legacy-units.schema.json", "/$defs/guidesDocument"),
    "legacy/badges.json": (lambda: C.badges(), "legacy-units.schema.json", "/$defs/badgesDocument"),
    "windows.json": (lambda: C.windows(), "windows.schema.json", ""),
    "sources.json": (lambda: C.sources(), "sources.schema.json", ""),
}


@pytest.mark.parametrize("name", [param("content_file_matches_schema", n, n) for n in CASES])
def test_content_file_matches_schema(name):
    load, schema_name, pointer = CASES[name]
    assert errors(validator(schema_name, pointer), load()) == []


# --- the legacy schema must reject broken shapes (guards against a schema that accepts anything)

def _first(kind):
    units = copy.deepcopy(C.units())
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
    guides = copy.deepcopy(C.guides())
    first = next(iter(guides.values()))
    guides["not_a_lesson"] = copy.deepcopy(first)
    assert errors(v, guides)
    guides = copy.deepcopy(C.guides())
    next(iter(guides.values()))["sources"] = ["Smith2020"]
    assert errors(v, guides)
