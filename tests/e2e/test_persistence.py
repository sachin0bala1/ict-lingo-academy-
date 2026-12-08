"""Characterization: export / import round-trip, reset from a clean profile, bad file."""
import json

import pytest

from helpers import U1_L1_CORRECT, play

VALID_SAVE = {
    "schemaVersion": 1,
    "profile": {"xp": 120, "streakDays": 3, "lastActiveDate": "2026-12-07", "hearts": 4, "maxHearts": 5,
                "soundEnabled": False, "colorblindCandles": True, "sandboxUnlockAll": False},
    "progression": {"unlockedUnitIds": ["unit_1"],
                    "completedLessons": {"u1_l1": {"bestScore": 1, "attempts": 1, "masteryTier": 3}},
                    "bossClearedUnitIds": []},
    "stats": {"liquiditySpotted": 1, "fvgsSpotted": 0, "setupsCompleted": 0, "bestSetupRR": 0},
    "badges": ["first_lesson"],
}


@pytest.mark.smoke
def test_export_then_import_round_trip(make_app, tmp_path):
    a = make_app(accept_downloads=True)
    a.goto(VALID_SAVE)
    a.tab("badges")
    with a.page.expect_download() as dl:
        a.page.locator("#export-save-btn").click()
    path = tmp_path / dl.value.suggested_filename
    dl.value.save_as(path)
    assert path.name.startswith("ict-lingo-save-") and path.suffix == ".json"
    exported = json.loads(path.read_text(encoding="utf-8"))
    assert exported["profile"]["xp"] == 120
    assert exported["progression"]["completedLessons"] == VALID_SAVE["progression"]["completedLessons"]
    assert exported["badges"] == ["first_lesson"]

    b = make_app()            # brand-new browser profile
    b.goto()
    b.tab("badges")
    b.page.set_input_files("#import-save-input", str(path))
    b.page.get_by_text("Progress restored").first.wait_for()
    s = b.state()
    assert s["profile"]["xp"] == 120
    assert s["profile"]["hearts"] == 4
    assert s["progression"]["completedLessons"] == VALID_SAVE["progression"]["completedLessons"]
    assert s["badges"] == ["first_lesson"]
    assert b.page.locator("#hud-xp").inner_text() == "120"
    assert b.errors() == []


def test_import_rejects_a_non_json_file(app, tmp_path):
    bad = tmp_path / "not-a-save.json"
    bad.write_text("this is not json", encoding="utf-8")
    app.goto(VALID_SAVE)
    app.tab("badges")
    app.page.set_input_files("#import-save-input", str(bad))
    app.page.get_by_text("Could not read save file").first.wait_for()
    assert app.state()["profile"]["xp"] == 120


def test_reset_after_lesson_on_a_fresh_profile(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.page.locator("#modal-finish-btn").click()
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    app.page.locator("#modal-confirm-reset").click()
    s = app.state()
    assert s["profile"]["xp"] == 0
    assert s["progression"]["completedLessons"] == {}
    assert s["badges"] == []
    assert app.page.locator("#hud-xp").inner_text() == "0"


def test_reset_can_be_cancelled(app):
    app.goto(VALID_SAVE)
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    app.page.locator("#modal-cancel").click()
    assert app.state()["profile"]["xp"] == 120
