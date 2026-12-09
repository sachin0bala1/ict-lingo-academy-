"""P2-08: the curriculum JSON in content/legacy/ is a mechanical copy of the v0-legacy literals.

* deep equality: content/legacy/{units,guides,badges}.json == UNITS / LESSON_GUIDES /
  BADGES evaluated from ``git show v0-legacy:index.html`` in headless Edge (same code
  path as tools/extract_content.py), and every BADGES ``check`` function is present
  verbatim in src/app/app.js;
* counts: 24 lessons / 53 exercises (37 multiple_choice, 9 chart_spotter, 5 sequence,
  2 trade_setup);
* the running app renders the lessons from the JSON.

Since the P2-18 content fixes, the deep-equality test is an intended-differences test:
the JSON must keep v0-legacy's ids and order, and may differ from v0-legacy only in the
entries listed in INTENDED (each traced to a CU / CA issue in tests/content and the
ledger). Any other change, or an intended change that was reverted, fails.
"""
import collections
import json
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
CONTENT = REPO / "content" / "legacy"
sys.path.insert(0, str(REPO / "tools"))

import extract_content  # noqa: E402


def load(name):
    return json.loads((CONTENT / f"{name}.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def legacy(browser):
    try:
        html = extract_content.legacy_html("v0-legacy")
    except RuntimeError as exc:  # e.g. a shallow CI checkout without tags
        pytest.skip(f"v0-legacy not available: {exc}")
    page = browser.new_page()
    try:
        page.goto("about:blank")
        return extract_content.evaluate(page, extract_content.literal_block(html))
    finally:
        page.close()


# Entries P2-18 changed on purpose (CU #1-#13, #18, #20, #23, #24; P2-16 dataProvenance).
# "*" = every entry may differ (every guide gained registered source ids, CU #24).
INTENDED = {
    "units": {
        "unit:unit_3", "unit:unit_5", "lesson:u5_boss",
        "u1_l1_e2", "u1_l2_e2", "u1_l3_e2", "u1_l4_e2", "u1_b1",
        "u2_l1_e2", "u2_l2_e2", "u2_b1",
        "u3_l1_e1", "u3_l1_e2", "u3_l2_e1", "u3_l2_e2", "u3_l3_e1", "u3_l3_e2", "u3_b1", "u3_b2",
        "u4_l3_e2", "u4_b1", "u4_b2",
        "u5_b1", "u5_b2", "u5_l2_e1", "u5_l2_e2", "u5_l3_e2", "u5_l4_e1",
    },
    "guides": "*",
    "badges": {"precision_rr"},
}
# Badge checks that changed on purpose: precision_rr uses policy.json risk.min_rr (CU #6c, #7e).
INTENDED_CHECK_CHANGES = {"precision_rr"}


def _entries(name, doc):
    """Flatten a content document into {entry id: entry} for a per-entry comparison."""
    if name == "units":
        out = {}
        for unit in doc:
            out["unit:" + unit["id"]] = {k: v for k, v in unit.items() if k != "lessons"}
            for lesson in unit["lessons"]:
                out["lesson:" + lesson["id"]] = {k: v for k, v in lesson.items() if k != "exercises"}
                for ex in lesson["exercises"]:
                    out[ex["id"]] = ex
        return out
    if name == "guides":
        return dict(doc)
    return {b["id"]: b for b in doc}


@pytest.mark.parametrize("name", ["units", "guides", "badges"])
def test_json_differs_from_v0_legacy_only_where_intended(legacy, name):
    new, old = _entries(name, load(name)), _entries(name, legacy["data"][name])
    assert list(new) == list(old), "ids or order changed"
    changed = {k for k in new if new[k] != old[k]}
    expected = set(new) if INTENDED[name] == "*" else INTENDED[name]
    assert changed == expected, (
        f"unexpected changes: {sorted(changed - expected)}; intended but unchanged: {sorted(expected - changed)}")


def test_badge_check_functions_copied_verbatim(legacy):
    app_js = (REPO / "src" / "app" / "app.js").read_text(encoding="utf-8")
    assert [bid for bid, _ in legacy["checks"]] == [b["id"] for b in load("badges")]
    missing = extract_content.missing_checks(legacy["checks"], app_js)
    assert sorted(missing) == sorted(INTENDED_CHECK_CHANGES)


def test_lesson_and_exercise_counts():
    units = load("units")
    lessons = [lesson for unit in units for lesson in unit["lessons"]]
    exercises = [ex for lesson in lessons for ex in lesson["exercises"]]
    assert len(lessons) == 24
    assert len(exercises) == 53
    assert collections.Counter(ex["type"] for ex in exercises) == {
        "multiple_choice": 37, "chart_spotter": 9, "sequence": 5, "trade_setup": 2}
    assert set(load("guides")) == {lesson["id"] for lesson in lessons}
    assert len(load("badges")) == 6


def test_app_renders_lessons_from_json(app):
    requested = []
    app.page.on("request", lambda r: requested.append(r.url))
    app.goto()
    assert app.page.evaluate("document.documentElement.dataset.appBoot") == "done"
    assert any(u.endswith("/content/curriculum.json") for u in requested), "the v2 index was not fetched"
    assert any("/content/units/unit_" in u and u.endswith(".json") for u in requested), "no v2 unit file was fetched"
    index = json.loads((REPO / "content" / "curriculum.json").read_text(encoding="utf-8"))
    ids = app.page.eval_on_selector_all("[data-lesson-id]", "els => els.map(e => e.dataset.lessonId)")
    expected = [lid for unit in index["units"] for lid in unit["lessons"]]
    assert ids == expected
    assert app.errors() == []


def test_app_shows_message_when_content_fails_to_load(app):
    app.page.route("**/content/curriculum.json", lambda route: route.fulfill(status=404, body=""))
    app.goto()
    assert app.page.evaluate("document.documentElement.dataset.appBoot") == "error"
    assert "Could not load the lesson content" in app.main_text()
