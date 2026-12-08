"""P2-08: the curriculum JSON in content/legacy/ is a mechanical copy of the v0-legacy literals.

* deep equality: content/legacy/{units,guides,badges}.json == UNITS / LESSON_GUIDES /
  BADGES evaluated from ``git show v0-legacy:index.html`` in headless Edge (same code
  path as tools/extract_content.py), and every BADGES ``check`` function is present
  verbatim in src/legacy/app.js;
* counts: 24 lessons / 53 exercises (37 multiple_choice, 9 chart_spotter, 5 sequence,
  2 trade_setup);
* the running app renders the lessons from the JSON.

When content fixes land in content/legacy/ (P2-18), the deep-equality test is expected
to fail for the changed entries: replace it then with a list of intended differences.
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


@pytest.mark.parametrize("name", ["units", "guides", "badges"])
def test_json_equals_v0_legacy_literal(legacy, name):
    assert load(name) == legacy["data"][name]


def test_badge_check_functions_copied_verbatim(legacy):
    app_js = (REPO / "src" / "legacy" / "app.js").read_text(encoding="utf-8")
    assert [bid for bid, _ in legacy["checks"]] == [b["id"] for b in load("badges")]
    assert extract_content.missing_checks(legacy["checks"], app_js) == []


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
    for name in ("units", "guides", "badges"):
        assert any(u.endswith(f"/content/legacy/{name}.json") for u in requested), name
    ids = app.page.eval_on_selector_all("[data-lesson-id]", "els => els.map(e => e.dataset.lessonId)")
    assert ids == [lesson["id"] for unit in load("units") for lesson in unit["lessons"]]
    assert app.errors() == []


def test_app_shows_message_when_content_fails_to_load(app):
    app.page.route("**/content/legacy/units.json", lambda route: route.fulfill(status=404, body=""))
    app.goto()
    assert app.page.evaluate("document.documentElement.dataset.appBoot") == "error"
    assert "Could not load the lesson content" in app.main_text()
