"""Characterization: heart-refill drill (the parts that must survive the M1 fix)."""
from helpers import REFILL_ALL_CORRECT, play


def test_refill_drill_with_correct_answers_restores_a_heart(app):
    app.goto({"profile": {"hearts": 2, "xp": 0}, "progression": {}})
    app.page.locator("#hud-hearts-btn").click()
    assert app.overlay_visible()
    assert app.question_label() == "1/2"
    play(app, REFILL_ALL_CORRECT)
    app.wait_modal("Heart Restored!")
    s = app.state()
    assert s["profile"]["hearts"] == 3
    assert s["profile"]["xp"] == 15
    app.page.locator("#modal-done-btn").click()
    assert not app.overlay_visible()
    assert app.page.locator("#hud-hearts").inner_text() == "3"
    assert app.errors() == []


def test_rail_refill_button_opens_the_same_drill(app):
    app.goto({"profile": {"hearts": 2}, "progression": {}})
    app.page.locator("#rail-refill-btn").click()
    assert app.overlay_visible()
    assert app.question_label() == "1/2"
