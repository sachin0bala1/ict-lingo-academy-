"""Characterization: Validation Lab (bar stepping, paper trade, CSV import)."""
import re
from pathlib import Path

FIX = Path(__file__).resolve().parent / "fixtures"


def current_bar_label(app):
    m = re.search(r"Current Bar \(([^)]*)\)", app.main_text())
    return m.group(1) if m else None


def trades_count(app):
    m = re.search(r"(\d+) Trades", app.main_text())
    return int(m.group(1)) if m else None


def test_step_reveals_next_bar_until_end(app):
    app.goto()
    app.tab("lab")
    first = current_bar_label(app)
    assert first is not None
    step = app.page.locator("#lab-step-btn")
    step.click()
    assert current_bar_label(app) != first
    for _ in range(10):
        if step.is_disabled():
            break
        step.click()
    assert step.is_disabled(), "replay never reached the end of the data"
    assert app.errors() == []


def test_paper_long_trade_stopped_out(app):
    """Long at the last visible close (7321.50), SL 7315, TP 7340. The next bars
    trade down through 7315 before any rally to 7340, so the result is -1R under
    both the legacy same-bar rule and a next-bar fill rule (M8 fix)."""
    app.goto()
    app.tab("lab")
    assert trades_count(app) == 0
    app.page.locator("#lab-dir").select_option("long")
    app.page.locator("#lab-entry").fill("7321.5")
    app.page.locator("#lab-sl").fill("7315")
    app.page.locator("#lab-tp").fill("7340")
    app.page.locator("#lab-place-trade").click()
    step = app.page.locator("#lab-step-btn")
    for _ in range(4):
        if trades_count(app) == 1 or step.is_disabled():
            break
        step.click()
    assert trades_count(app) == 1
    assert re.search(r"Expectancy\s*-1\.00R", app.main_text())
    assert app.errors() == []


def test_invalid_long_levels_are_rejected(app):
    app.goto()
    app.tab("lab")
    app.page.locator("#lab-dir").select_option("long")
    app.page.locator("#lab-entry").fill("7300")
    app.page.locator("#lab-sl").fill("7310")   # stop above entry on a long
    app.page.locator("#lab-tp").fill("7340")
    app.page.locator("#lab-place-trade").click()
    assert "Invalid LONG levels" in app.toast_text()
    assert trades_count(app) == 0


def test_csv_import_replaces_replay_data(app):
    app.goto()
    app.tab("lab")
    app.page.set_input_files("#lab-csv-file", str(FIX / "synthetic_5m_12bars.csv"))
    app.page.get_by_text("synthetic_5m_12bars.csv").first.wait_for()
    assert "Loaded 12 bars" in app.toast_text()
    assert app.page.locator("#lab-step-btn").is_enabled()
    assert app.errors() == []
