"""Regression tests for the Phase 2 fixes P2-10 .. P2-16 (beyond the flipped xfails in
test_known_bugs.py). Each test names the code-audit / curriculum-audit id it guards.

Correct answers are read from content/legacy/units.json at run time (never hand-typed), so
these tests survive content edits that keep the lesson structure.
"""
import datetime as dt
import json
import re
from pathlib import Path

import pytest

from helpers import REFILL_ALL_CORRECT, U1_L1_CORRECT, U1_L1_ONE_OF_THREE, play

REPO = Path(__file__).resolve().parents[2]
FIX = Path(__file__).resolve().parent / "fixtures"
V2_KEY = "ictlingo:v2:state"
V1_KEY = "ict_lingo_v1"
BACKUP_KEY = "ictlingo:v2:unreadable-backup"
# Single source of the hand-made-chart label: content/curriculum.json notices (v2).
ILLUSTRATIVE = json.loads((REPO / "content" / "curriculum.json").read_text(encoding="utf-8"))[
    "notices"]["items"]["illustrative_chart_label"]["text"]
XSS_IMG = '<img src=x onerror="window.__xss=1">'

CSP_RECORDER = """
window.__csp = [];
document.addEventListener('securitypolicyviolation', (e) => {
  window.__csp.push([e.violatedDirective, e.blockedURI, e.sourceFile, e.lineNumber, e.sample].join(' | '));
});
"""


def units():
    index = json.loads((REPO / "content" / "curriculum.json").read_text(encoding="utf-8"))
    return [json.loads((REPO / "content" / entry["file"]).read_text(encoding="utf-8")) for entry in index["units"]]


def first_all_mc_lesson():
    for unit in units():
        for lesson in unit["lessons"]:
            if lesson["exercises"] and all(e["type"] == "multiple_choice" for e in lesson["exercises"]):
                return lesson
    pytest.skip("no lesson made only of multiple-choice exercises")


def correct_option(ex):
    if "correct" in ex:                     # v2 shape
        return ex["correct"]
    return next(o["id"] for o in ex["options"] if o.get("isCorrect"))


def raw_key(app, key):
    return app.page.evaluate("k => localStorage.getItem(k)", key)


def displayed_index(app, opt_id):
    return app.page.eval_on_selector_all(".mc-opt-btn", "(els, id) => els.findIndex(e => e.dataset.optId === id)", opt_id)


# =========================================================================== P2-10 state
@pytest.mark.ca("B3")
def test_v1_save_is_migrated_to_the_v2_key_and_v1_is_left_untouched(app):
    v1 = {"schemaVersion": 1, "profile": {"xp": "120", "hearts": 4}, "progression": {}, "badges": ["nope"]}
    app.goto(v1)
    stored_v1 = raw_key(app, V1_KEY)
    v2 = json.loads(raw_key(app, V2_KEY))
    assert json.loads(stored_v1) == v1, "the legacy key must stay read-only"
    assert v2["schemaVersion"] == 2
    assert v2["profile"]["xp"] == 120 and v2["profile"]["hearts"] == 4
    assert v2["badges"] == []
    assert app.page.locator("#hud-xp").inner_text() == "120"
    assert app.errors() == []


@pytest.mark.ca("B3")
def test_loaded_and_imported_saves_keep_only_earned_badges(app, tmp_path):
    """QA Fixes Gate round 1: a known badge id in a hand-edited save is kept only when its
    condition holds on the validated state (xp_250 needs 250 XP)."""
    save = {"schemaVersion": 1, "profile": {"xp": 50}, "progression": {}, "badges": ["xp_250"]}
    app.goto(save)
    assert json.loads(raw_key(app, V2_KEY))["badges"] == []
    f = tmp_path / "edited.json"
    f.write_text(json.dumps({**save, "profile": {"xp": 60}}), encoding="utf-8")
    app.tab("badges")
    app.page.set_input_files("#import-save-input", str(f))
    app.page.get_by_text("Progress restored").first.wait_for()
    assert app.page.locator("#hud-xp").inner_text() == "60"
    assert json.loads(raw_key(app, V2_KEY))["badges"] == []
    earned = {**save, "profile": {"xp": 300}}
    app.goto(earned)
    assert json.loads(raw_key(app, V2_KEY))["badges"] == ["xp_250"]
    assert app.errors() == []


@pytest.mark.ca("B3")
def test_unreadable_save_boots_fresh_and_keeps_a_backup(app):
    app.page.goto(f"{app.url}/tests/e2e/fixtures/blank.html")
    app.page.evaluate("([k]) => { localStorage.clear(); localStorage.setItem(k, '{\"profile\": broken'); }", [V2_KEY])
    app.page.goto(app.index)
    app.wait_booted()
    assert app.page.locator("[data-lesson-id]").count() == 24
    assert raw_key(app, BACKUP_KEY) == '{"profile": broken'
    assert json.loads(raw_key(app, V2_KEY))["profile"]["xp"] == 0
    assert "could not be read" in app.toast_text()
    assert app.page_errors == []


@pytest.mark.ca("B3")
def test_import_of_a_newer_schema_version_is_rejected(app, tmp_path):
    f = tmp_path / "future.json"
    f.write_text(json.dumps({"schemaVersion": 99, "profile": {"xp": 500}, "progression": {}}), encoding="utf-8")
    app.goto()
    app.tab("badges")
    app.page.set_input_files("#import-save-input", str(f))
    app.page.get_by_text("Could not read save file").first.wait_for()
    assert app.page.locator("#hud-xp").inner_text() == "0"


# =========================================================================== P2-11 escaping + CSP
@pytest.mark.ca("M12")
def test_csv_file_name_renders_as_text_in_detective_and_lab(app):
    """The untrusted file name is the string the CSV path renders (P3-07 now rejects bad
    time cells before they can reach the DOM, so the file name carries the payload)."""
    rows = ["Date,Open,High,Low,Close"]
    rows += [f"2026-12-07 09:{i * 5:02d}:00,{100 + i},{102 + i},{99 + i},{101 + i}" for i in range(6)]
    payload = {"name": f"{XSS_IMG}.csv", "mimeType": "text/csv", "buffer": "\n".join(rows).encode()}
    app.goto()
    app.tab("detective")
    app.page.set_input_files("#det-csv-input", files=[payload])
    app.page.get_by_text("Imported CSV:").first.wait_for()
    assert XSS_IMG in app.main_text(), "file name should be shown literally"
    assert app.page.locator("#app-main img, #app-main i").count() == 0

    app.tab("lab")
    app.page.set_input_files("#lab-csv-file", files=[payload])
    app.page.locator("#lab-data-label", has_text="Imported CSV:").wait_for()
    assert XSS_IMG in app.page.locator("#lab-data-label").inner_text()
    assert app.page.locator("#app-main img, #app-main i").count() == 0
    assert app.page.evaluate("window.__xss") is None
    assert app.errors() == []


@pytest.mark.ca("M12")
def test_invalid_csv_is_rejected_with_a_friendly_message(app):
    bad = {"name": "bad.csv", "mimeType": "text/csv",
           "buffer": b"Date,Open,High,Low,Close\n<i>a</i>,100,102,99,101\n"}
    app.goto()
    app.tab("lab")
    app.page.set_input_files("#lab-csv-file", files=[bad])
    app.page.get_by_text("Could not parse CSV").first.wait_for()
    assert app.page.locator("#app-main img, #app-main i").count() == 0
    assert app.errors() == []


@pytest.mark.ca("M12")
def test_csp_meta_is_present_and_nothing_violates_it(app):
    app.page.add_init_script(CSP_RECORDER)
    app.goto()
    csp = app.page.eval_on_selector('meta[http-equiv="Content-Security-Policy"]', "m => m.content")
    assert "default-src 'self'" in csp and "style-src 'self'" in csp
    for tab in ("vault", "lab", "detective", "badges", "path"):
        app.tab(tab)
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.locator("#det-source-label", has_text="Binance").wait_for()
    app.tab("path")
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)          # confetti runs here
    app.wait_modal("Lesson Complete!")
    app.page.wait_for_timeout(300)
    assert app.page.evaluate("window.__csp") == []
    assert app.errors() == []


def test_rendered_text_shows_no_html_entities_or_markup(app):
    """Escaping happens exactly once: no '&amp;', '&lt;' or raw tags in visible text."""
    app.goto({"profile": {"sandboxUnlockAll": True}, "progression": {}})
    texts = []
    for tab in ("path", "vault", "lab", "detective", "badges"):
        app.tab(tab)
        texts.append(app.main_text())
    app.tab("path")
    app.open_lesson("u1_l1")
    app.page.locator("#toggle-concept-guide-btn").click()
    texts.append(app.stage_text())
    blob = "\n".join(texts)
    for bad in ("&amp;", "&lt;", "&gt;", "&quot;", "&#39;", "<div", "<span", "class=\""):
        assert bad not in blob, f"{bad!r} visible in rendered text"


# =========================================================================== P2-12 thresholds
@pytest.mark.ca("B1")
def test_failed_lesson_shows_try_again_and_retry_restarts_the_lesson(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_ONE_OF_THREE)
    app.wait_modal("Not Passed Yet")
    text = app.modal_text()
    assert "60%" in text and "33%" in text
    assert "2 of 3 answers correct" in text, "the requirement is also stated in answers (QA gate)"
    assert "Lesson Complete" not in text
    app.page.locator("#modal-retry-btn").click()
    assert app.overlay_visible()
    assert app.question_label() == "1/3"
    s = app.state()
    assert s["progression"]["attemptLog"][-1]["passed"] is False
    assert "u1_l1" not in s["progression"]["completedLessons"]
    assert app.errors() == []


@pytest.mark.ca("B1")
def test_passed_attempt_is_logged_with_passed_true(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    log = app.state()["progression"]["attemptLog"]
    assert [(a["lessonId"], a["passed"], a["score"]) for a in log] == [("u1_l1", True, 1)]


# =========================================================================== P2-13 keyboard
@pytest.mark.ca("B2")
def test_keyboard_only_lesson_from_node_to_path(app):
    """Open a lesson, answer every question and return to the path with the keyboard only."""
    lesson = first_all_mc_lesson()
    app.goto({"profile": {"sandboxUnlockAll": True}, "progression": {}})
    app.page.locator(f'[data-lesson-id="{lesson["id"]}"]').focus()
    app.page.keyboard.press("Enter")                      # native button activation
    assert app.overlay_visible()
    assert app.page.evaluate("document.getElementById('lesson-overlay').contains(document.activeElement)")
    total = len(lesson["exercises"])
    for i, ex in enumerate(lesson["exercises"]):
        assert app.question_label() == f"{i + 1}/{total}"
        app.page.keyboard.press(str(displayed_index(app, correct_option(ex)) + 1))
        app.page.keyboard.press("Enter")                  # submit (focus is on the stage)
        assert "Exact Read" in app.page.locator("#feedback-title").inner_text()
        assert app.page.evaluate("document.activeElement.id") == "lesson-continue-btn"
        app.page.keyboard.press("Enter")                  # continue (native activation, once)
    app.wait_modal("Lesson Complete!")
    assert app.page.evaluate("document.activeElement.id") == "modal-finish-btn"
    app.page.keyboard.press("Enter")
    assert not app.overlay_visible()
    s = app.state()
    assert s["progression"]["completedLessons"][lesson["id"]]["attempts"] == 1
    assert app.page.evaluate("document.activeElement.dataset.lessonId") == lesson["id"]
    assert app.errors() == []


@pytest.mark.ca("B2")
def test_background_is_inert_while_the_lesson_or_a_modal_is_open(app):
    app.goto()
    inert = "() => [document.getElementById('top-hud').inert, document.getElementById('app-main').inert," \
            " document.getElementById('lesson-overlay').inert]"
    assert app.page.evaluate(inert) == [False, False, False]
    app.open_lesson("u1_l1")
    assert app.page.evaluate(inert) == [True, True, False]
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert app.page.evaluate(inert) == [True, True, True]
    app.page.locator("#modal-finish-btn").click()
    assert app.page.evaluate(inert) == [False, False, False]


@pytest.mark.ca("B2")
def test_held_enter_key_repeat_does_not_skip_questions(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.pick_option("a")
    app.page.evaluate("document.activeElement && document.activeElement.blur()")
    app.page.keyboard.down("Enter")
    for _ in range(5):                                    # auto-repeat keydowns
        app.page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', repeat: true, bubbles: true}))")
    app.page.keyboard.up("Enter")
    assert app.question_label() == "1/3"
    assert app.page.locator("#lesson-continue-btn").is_visible()


# =========================================================================== P2-14 exploits
@pytest.mark.ca("M1")
def test_failed_refill_drill_says_so_and_offers_a_retry(app):
    app.goto({"profile": {"hearts": 2}, "progression": {}})
    app.page.locator("#hud-hearts-btn").click()
    play(app, [("mc", "b"), ("mc", "a")])
    app.wait_modal("Drill Not Passed")
    assert app.state()["profile"]["hearts"] == 2
    app.page.locator("#modal-retry-btn").click()
    assert app.overlay_visible() and app.question_label() == "1/2"


@pytest.mark.ca("M1")
def test_refill_at_full_hearts_is_practice_only(app):
    app.goto({"profile": {"hearts": 5, "xp": 30}, "progression": {}})
    app.page.locator("#hud-hearts-btn").click()
    play(app, REFILL_ALL_CORRECT)
    app.wait_modal("Practice Complete")
    s = app.state()
    assert s["profile"]["xp"] == 30 and s["profile"]["hearts"] == 5


@pytest.mark.ca("M2")
def test_detective_quiz_locks_after_one_answer_and_next_rerolls(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    app.page.locator(".det-quiz-opt").first.click()
    assert app.page.locator(".det-quiz-opt:enabled").count() == 0
    app.page.locator("#det-quiz-next").click()
    assert app.page.locator(".det-quiz-opt:enabled").count() == 4
    assert app.errors() == []


@pytest.mark.ca("M3")
def test_option_order_is_stable_within_an_attempt(app):
    app.goto()
    app.open_lesson("u1_l1")
    order = app.page.eval_on_selector_all(".mc-opt-btn", "els => els.map(e => e.dataset.optId)")
    app.pick_option("c")                                  # re-renders the exercise
    app.page.locator("#toggle-concept-guide-btn").click()  # and again
    assert app.page.eval_on_selector_all(".mc-opt-btn", "els => els.map(e => e.dataset.optId)") == order


@pytest.mark.ca("M5")
def test_new_user_starts_with_streak_0_and_null_date(app):
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 8, 10, 0, 0))
    app.goto()
    assert app.page.locator("#hud-streak").inner_text() == "0"
    app.page.locator("#sound-toggle-btn").click()
    s = app.state()
    assert s["profile"]["streakDays"] == 0 and s["profile"]["lastActiveDate"] is None


# =========================================================================== P2-15 market feed
@pytest.mark.ca("m11")
def test_feed_drops_the_forming_candle_and_labels_times_in_new_york(app):
    # fixture: 32 x 15m klines opening 2026-12-08 15:00 UTC (10:00 ET); the last closes 23:00 UTC
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 8, 22, 50, tzinfo=dt.timezone.utc))
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    label = app.page.locator("#det-source-label", has_text="Binance")
    label.wait_for()
    assert "ET (New York)" in label.inner_text()
    assert "forming" in label.inner_text()
    assert app.page.locator("#detective-svg .det-candle").count() == 31
    assert "10:00" in app.page.locator("#detective-svg").text_content()
    assert not re.search(r"\bLIVE\b", label.inner_text())


@pytest.mark.ca("m11")
def test_feed_keeps_all_candles_once_they_have_closed(app):
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 9, 12, 0, tzinfo=dt.timezone.utc))
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.locator("#det-source-label", has_text="Binance").wait_for()
    assert app.page.locator("#detective-svg .det-candle").count() == 32
    assert "forming" not in app.page.locator("#det-source-label").inner_text()


@pytest.mark.ca("B5")
def test_feed_falls_back_to_api_binance_com(app):
    def handler(route):
        if "data-api.binance.vision" in route.request.url:
            route.fulfill(status=503, body="")
        else:
            route.fulfill(status=200, content_type="application/json", headers=app.net.CORS,
                          body=(FIX / "klines_btcusdt_15m.json").read_text(encoding="utf-8"))
    app.net.feed_handler = handler
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.locator("#det-source-label", has_text="api.binance.com").wait_for()
    assert [u.split("/")[2] for u in app.net.feed_requests] == ["data-api.binance.vision", "api.binance.com"]


@pytest.mark.ca("M6")
def test_feed_error_shows_both_hosts_and_keeps_the_bars(app):
    app.net.feed_handler = lambda route: route.fulfill(status=200, content_type="application/json",
                                                       headers=app.net.CORS, body='{"code": -1}')
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.get_by_text("Live feed unavailable").wait_for()
    text = app.main_text()
    assert "data-api.binance.vision" in text and "api.binance.com" in text
    assert app.page.locator("#detective-svg .det-candle").count() == 10


# =========================================================================== P2-16 honesty labels
@pytest.mark.ca("M9")
def test_static_data_is_not_called_live_and_hand_made_charts_say_so(app):
    app.goto()
    app.tab("lab")
    lab = app.main_text()
    assert "CME Live" not in lab and not re.search(r"Live Reference", lab)
    assert lab.count("Not Live") >= 2 or lab.upper().count("NOT LIVE") >= 2
    assert ILLUSTRATIVE in app.page.locator("#lab-data-label").inner_text()

    app.tab("detective")
    label = app.page.locator("#det-source-label").inner_text()
    assert ILLUSTRATIVE in label
    assert "ESZ6 Reference Session" not in app.main_text()

    app.tab("path")
    app.open_lesson("u1_l1")
    app.answer("mc", "a")                                  # exercise 2 is the chart spotter
    assert ILLUSTRATIVE in app.stage_text()
