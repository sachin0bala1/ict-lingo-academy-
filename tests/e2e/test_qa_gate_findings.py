"""Regression tests for problems found by QA at the Phase 2 Fixes Gate (round 1).

Each test started as a strict xfail (``known_bug``) while the problem was open and lost
its decorator in the change that fixed it. Both CA-M2 findings were fixed in fix round 1.
"""
import re


def _quiz_bar(app) -> int:
    """0-based index of the bar the Detective challenge is asking about."""
    return int(re.search(r"Look at Bar #(\d+)", app.main_text()).group(1)) - 1


def _answer_until_right(app, bar: int) -> int:
    """Try the options one by one; after a wrong answer, re-select the same bar.
    Returns how many answers were accepted for this one question."""
    answered = 0
    for k in range(4):
        opt = app.page.locator(".det-quiz-opt").nth(k)
        if not opt.is_enabled():
            break
        opt.click()
        answered += 1
        if "Exact read" in app.main_text():
            break
        app.page.locator(f'#detective-svg .det-candle[data-idx="{bar}"]').dispatch_event("click")
    return answered


def test_m2_reselecting_the_answered_bar_does_not_unlock_the_question(app):
    # The challenge picks its bar with Math.random. Pin it so the bar sequence is fixed:
    # with a random sequence the search below could land on four bars in a row where the
    # tried option happened to be right (QA Fixes Gate round 2: about 1 run in 25 failed).
    app.page.add_init_script("Math.random = () => 0;")
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    bar = _quiz_bar(app)
    # Click a wrong option first: pick the first option that is graded wrong.
    for k in range(8):
        app.page.locator(".det-quiz-opt").nth(k % 4).click()
        if "Exact read" not in app.main_text():
            break
        app.page.locator("#det-quiz-next").click()       # landed on the right one: next question
        bar = _quiz_bar(app)
    else:
        raise RuntimeError("could not find a wrong option")  # not an AssertionError: shows as FAILED
    assert app.page.locator(".det-quiz-opt:enabled").count() == 0
    app.page.locator(f'#detective-svg .det-candle[data-idx="{bar}"]').dispatch_event("click")
    assert _quiz_bar(app) == bar
    assert app.page.locator(".det-quiz-opt:enabled").count() == 0, \
        "the answered question accepts answers again after its bar is re-selected"


def test_m2_refetching_the_same_bars_does_not_pay_quiz_xp_again(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    gains = []
    for _ in range(3):
        app.page.locator("#det-fetch-live").click()       # mocked feed: identical bars every time
        app.page.locator("#det-source-label", has_text="Binance").wait_for()
        app.page.locator("#det-fetch-live:enabled").wait_for()
        bar = len(app.page.locator("#detective-svg .det-candle").all()) - 1
        app.page.locator(f'#detective-svg .det-candle[data-idx="{bar}"]').dispatch_event("click")
        xp0 = int(app.page.locator("#hud-xp").inner_text())
        _answer_until_right(app, bar)
        gains.append(int(app.page.locator("#hud-xp").inner_text()) - xp0)
    assert sum(gains) <= 15, f"the same bar of the same data paid quiz XP {gains}"


def test_m2_lock_survives_tab_switch_and_csv_reimport_under_another_name(app):
    """QA Fixes Gate round 2: the content-derived key also covers CSV imports (same bars
    under a new file name pay nothing) and the ledger outlives a tab switch."""
    rows = ["Date,Open,High,Low,Close"] + [
        f"2026-01-02 0{i}:00,{100 + i},{103 + i},{98 + i},{101 + i}" for i in range(8)]
    buf = "\n".join(rows).encode()
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    gains = []
    for name in ("first.csv", "renamed.csv"):
        app.page.set_input_files("#det-csv-input", files=[{"name": name, "mimeType": "text/csv", "buffer": buf}])
        app.page.get_by_text(f"Imported CSV: {name}").first.wait_for()
        xp0 = int(app.page.locator("#hud-xp").inner_text())
        for bar in range(2, 8):
            app.page.locator(f'#detective-svg .det-candle[data-idx="{bar}"]').dispatch_event("click")
            _answer_until_right(app, bar)
        gains.append(int(app.page.locator("#hud-xp").inner_text()) - xp0)
    assert gains[0] > 0 and gains[1] == 0, f"re-importing the same bars paid quiz XP again: {gains}"
    app.tab("path")
    app.tab("detective")
    app.page.locator('#detective-svg .det-candle[data-idx="5"]').dispatch_event("click")
    assert "Already answered" in app.main_text()
    assert app.page.locator(".det-quiz-opt:enabled").count() == 0
    assert app.errors() == []
