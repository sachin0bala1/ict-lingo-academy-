"""Characterization: lesson player happy paths (must stay green through the refactor)."""
import pytest

from helpers import (U1_L1_CORRECT, U1_L1_TWO_OF_THREE, U1_L1_XP_PERFECT, U1_L2_CORRECT, play)


@pytest.mark.smoke
def test_complete_lesson_perfect_run(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert "100%" in app.modal_text()
    assert f"+{U1_L1_XP_PERFECT}" in app.modal_text()

    s = app.state()
    assert s["profile"]["xp"] == U1_L1_XP_PERFECT
    assert s["profile"]["hearts"] == 5
    assert s["progression"]["completedLessons"]["u1_l1"]["bestScore"] == 1
    assert s["progression"]["completedLessons"]["u1_l1"]["attempts"] == 1
    assert "first_lesson" in s["badges"]
    assert s["stats"]["liquiditySpotted"] == 1  # u1_l1_e2 has statKey liquiditySpotted

    app.page.locator("#modal-finish-btn").click()
    assert not app.overlay_visible()
    # legacy refreshes the HUD when the modal closes (renderMain)
    assert app.page.locator("#hud-xp").inner_text() == str(U1_L1_XP_PERFECT)
    # next lesson is now open
    app.open_lesson("u1_l2")
    assert app.overlay_visible()
    assert app.errors() == []


def test_complete_lesson_with_sequence_exercise(app):
    app.goto({"profile": {}, "progression": {"unlockedUnitIds": ["unit_1"], "completedLessons": {
        "u1_l1": {"bestScore": 1, "attempts": 1, "masteryTier": 3}}, "bossClearedUnitIds": []}})
    app.open_lesson("u1_l2")
    play(app, U1_L2_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert "u1_l2" in app.state()["progression"]["completedLessons"]
    assert app.errors() == []


def test_standard_lesson_at_two_thirds_still_completes(app):
    """2/3 = 67 % is above the 60 % standard threshold (user decision), so this
    must keep completing after the B1 fix."""
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_TWO_OF_THREE)
    app.wait_modal("Lesson Complete!")
    s = app.state()
    assert "u1_l1" in s["progression"]["completedLessons"]
    assert s["profile"]["hearts"] == 4


def test_wrong_answer_costs_one_heart_and_shows_feedback(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.pick_option("b")
    app.submit()
    assert app.page.locator("#lesson-feedback-box").is_visible()
    assert "Not Quite" in app.page.locator("#feedback-title").inner_text()
    assert app.page.locator("#lesson-continue-btn").is_visible()
    assert app.state()["profile"]["hearts"] == 4
    assert app.page.locator("#lesson-hearts").inner_text() == "4"


def test_submit_disabled_until_an_answer_is_selected(app):
    app.goto()
    app.open_lesson("u1_l1")
    assert app.page.locator("#lesson-submit-btn").is_disabled()
    app.pick_option("c")
    assert app.page.locator("#lesson-submit-btn").is_enabled()


def test_locked_lesson_cannot_be_opened(app):
    app.goto()
    app.open_lesson("u1_l2", force=True)  # node is aria-disabled; click it anyway
    assert not app.overlay_visible()
    assert "Complete the previous lesson first" in app.toast_text()


def test_explore_mode_unlocks_every_lesson(app):
    app.goto()
    app.page.locator("#sandbox-unlock-toggle").check()
    app.open_lesson("u5_boss")
    assert app.overlay_visible()
    assert app.state()["profile"]["sandboxUnlockAll"] is True


def test_progress_survives_reload(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.reload()
    assert app.page.locator("#hud-xp").inner_text() == str(U1_L1_XP_PERFECT)
    app.open_lesson("u1_l2")
    assert app.overlay_visible()


def test_out_of_hearts_offers_practice_drill(app):
    app.goto({"profile": {"hearts": 1}, "progression": {}})
    app.open_lesson("u1_l1")
    app.pick_option("b")
    app.submit()
    app.wait_modal("Out of Hearts!")
    app.page.locator("#modal-practice-btn").click()
    assert app.overlay_visible()
    assert app.question_label() == "1/2"
    assert app.errors() == []
