"""Characterization: Chart Detective (default bars, candle selection, CSV, feed fallback)."""
import re
from pathlib import Path

FIX = Path(__file__).resolve().parent / "fixtures"


def test_default_session_renders_and_candle_selection_updates_panel(app):
    app.goto()
    app.tab("detective")
    candles = app.page.locator("#detective-svg .det-candle")
    assert candles.count() == 10  # hand-made default session (CU-25 / CA-M9 label issue)
    candles.nth(2).click()
    assert re.search(r"Bar #3\b", app.main_text())
    assert app.errors() == []


def test_csv_fixture_import(app):
    app.goto()
    app.tab("detective")
    app.page.set_input_files("#det-csv-input", str(FIX / "synthetic_5m_12bars.csv"))
    app.page.locator("#detective-svg .det-candle").nth(11).wait_for(state="attached")
    assert app.page.locator("#detective-svg .det-candle").count() == 12
    assert "synthetic_5m_12bars.csv" in app.main_text()
    assert re.search(r"Bar #12\b", app.main_text())  # last bar auto-selected
    assert "Loaded 12 bars" in app.toast_text()
    assert app.errors() == []


def test_xray_toggle_and_quick_ask(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-xray-toggle").uncheck()
    app.page.locator('.det-qa-btn[data-qa="fvgs"]').click()
    assert app.page.locator("#det-xray-toggle").is_checked() is False
    assert app.errors() == []


def test_quiz_mode_shows_four_options_and_a_verdict(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    opts = app.page.locator(".det-quiz-opt")
    assert opts.count() == 4
    opts.first.click()
    assert re.search(r"Exact read|Not quite", app.main_text())
    assert app.errors() == []


def test_live_fetch_falls_back_when_every_feed_fails(app):
    """Both Binance hosts down: the view keeps its bars and shows a warning."""
    app.net.feed_handler = lambda route: route.abort("internetdisconnected")
    app.goto()
    app.tab("detective")
    before = app.page.locator("#detective-svg .det-candle").count()
    app.page.locator("#det-fetch-live").click()
    app.page.get_by_text(re.compile(r"unavailable|offline", re.I)).first.wait_for()
    assert app.page.locator("#detective-svg .det-candle").count() == before
    assert app.page_errors == []
    assert app.net.feed_requests, "Fetch Live made no request"
