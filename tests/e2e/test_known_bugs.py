"""Strict-xfail reproductions of the code-audit bugs (docs/audit/code_audit.md).

Each test asserts the CORRECT behaviour, so it fails today (XFAIL). When a fix
lands, the test XPASSes, strict mode turns that into a failure, and the fixer
removes the ``@known_bug`` decorator in the same change. ``raises=AssertionError``
means a broken test (timeout, missing selector) shows up as FAILED, not XFAIL.

Phase 2 scope: B1, B2, B3, B4, B5, M1-M6, M13, all fixed (now regular tests, still
tagged with their ``ca`` marker): B1 (P2-12), B2 (P2-13), B3 and M4 (P2-10), B4 and M13
(P2-06), B5 and M6 (P2-15), M1, M2, M3, M5 (P2-14; M2 hardened in Fixes Gate round 1, see
test_qa_gate_findings.py).
Phase 3 fixed M11 (P3-06), M7 (P3-07), M8 (P3-08) and the chart half of M10 (P3-04); those
are regular tests now too. P4-01 fixed m14 (favicon); every repro in this file is now a
regular test.
"""
import datetime as dt
import json
import re
from pathlib import Path

import pytest

from helpers import (REFILL_ALL_CORRECT, REFILL_ALL_WRONG, U1_BOSS_ALL_WRONG, U1_BOSS_TWO_OF_THREE,
                     U1_L1_CORRECT, U1_L1_ONE_OF_THREE, U1_L1_TO_L4_DONE, U1_L1_XP_PERFECT,
                     U1_L1_XP_REWARD, known_bug, play)

FIX = Path(__file__).resolve().parent / "fixtures"

UNIT1_DONE_STATE = {"profile": {"sandboxUnlockAll": False},
                    "progression": {"unlockedUnitIds": ["unit_1"], "completedLessons": U1_L1_TO_L4_DONE,
                                    "bossClearedUnitIds": []}}


def finish_modal_or_none(app):
    app.page.wait_for_timeout(300)
    return app.modal_text()


# =========================================================================== B1
# Fixed in P2-12 (was a strict xfail: a boss cleared at 0% accuracy unlocks the next unit and awards boss_slayer).
@pytest.mark.ca("B1")
def test_b1_failed_boss_does_not_unlock_next_unit(app):
    app.goto(UNIT1_DONE_STATE)
    app.open_lesson("u1_boss")
    play(app, U1_BOSS_ALL_WRONG)
    finish_modal_or_none(app)
    s = app.state()
    assert "unit_2" not in s["progression"]["unlockedUnitIds"]
    assert "unit_1" not in s["progression"]["bossClearedUnitIds"]
    assert "boss_slayer" not in s["badges"]
    assert "u1_boss" not in s["progression"]["completedLessons"]


# Fixed in P2-12 (was a strict xfail: a boss at 67% (below the 80% boss threshold) still counts as cleared).
@pytest.mark.ca("B1")
def test_b1_boss_below_80_percent_does_not_clear(app):
    app.goto(UNIT1_DONE_STATE)
    app.open_lesson("u1_boss")
    play(app, U1_BOSS_TWO_OF_THREE)
    finish_modal_or_none(app)
    s = app.state()
    assert "unit_2" not in s["progression"]["unlockedUnitIds"]
    assert "boss_slayer" not in s["badges"]


# Fixed in P2-12 (was a strict xfail: a standard lesson at 33% (below the 60% threshold) completes and pays lesson XP).
@pytest.mark.ca("B1")
def test_b1_standard_lesson_below_60_percent_not_completed(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_ONE_OF_THREE)
    finish_modal_or_none(app)
    s = app.state()
    assert "u1_l1" not in s["progression"]["completedLessons"]
    assert s["profile"]["xp"] < U1_L1_XP_REWARD, "lesson-completion XP was paid below threshold"
    assert "first_lesson" not in s["badges"]


# =========================================================================== B2
# Fixed in P2-13 (was a strict xfail: (a) Enter after a mouse-clicked lesson node re-activates the node and restarts the lesson).
@pytest.mark.ca("B2")
def test_b2a_enter_after_mouse_click_does_not_restart_lesson(app):
    app.goto()
    app.open_lesson("u1_l1")          # legacy: focus stayed on the node behind the overlay
    # Options are shuffled per attempt (M3 fix) and the correct id is content-driven: press the
    # digit of an option that is not the correct one.
    correct = U1_L1_CORRECT[0][1]
    wrong_key = app.page.eval_on_selector_all(
        ".mc-opt-btn", "(els, c) => String(els.findIndex(e => e.dataset.optId !== c) + 1)", correct)
    app.page.keyboard.press(wrong_key)  # select a wrong option
    app.page.keyboard.press("Enter")    # submit
    app.page.wait_for_timeout(200)
    assert app.state()["profile"]["hearts"] == 4
    assert app.page.locator("#lesson-continue-btn").is_visible(), "answer feedback vanished: lesson restarted"
    assert app.page.locator("#lesson-feedback-box").is_visible()


# Fixed in P2-13 (was a strict xfail: (b) Enter on a focused Continue button advances twice and skips an exercise).
@pytest.mark.ca("B2")
def test_b2b_enter_on_focused_continue_advances_once(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.page.evaluate("document.activeElement && document.activeElement.blur()")
    app.page.keyboard.press("1")
    app.page.keyboard.press("Enter")
    assert app.question_label() == "1/3"
    app.page.locator("#lesson-continue-btn").focus()
    app.page.keyboard.press("Enter")
    app.page.wait_for_timeout(200)
    assert app.question_label() == "2/3"


# Fixed in P2-13 (was a strict xfail: (b) finishing via Enter on a focused Continue runs finishLesson twice (double XP, attempts 2)).
@pytest.mark.ca("B2")
def test_b2b_finish_via_keyboard_awards_xp_once(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.page.evaluate("document.activeElement && document.activeElement.blur()")
    play(app, U1_L1_CORRECT[:2])
    app.pick_option(U1_L1_CORRECT[2][1])
    app.submit()
    app.page.locator("#lesson-continue-btn").focus()
    app.page.keyboard.press("Enter")
    app.page.wait_for_timeout(300)
    s = app.state()
    assert s["profile"]["xp"] == U1_L1_XP_PERFECT
    assert s["progression"]["completedLessons"]["u1_l1"]["attempts"] == 1


# Fixed in P2-13 (was a strict xfail: (c) a keypress while the completion modal is open throws a TypeError).
@pytest.mark.ca("B2")
def test_b2c_keypress_with_completion_modal_open_throws_nothing(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.clear_errors()
    app.page.keyboard.press("1")
    app.page.keyboard.press("Enter")
    app.page.wait_for_timeout(200)
    assert app.page_errors == []


# =========================================================================== B3
XSS = '<img src=x onerror="window.__xss=1">'


# Fixed in P2-10 (was a strict xfail: (a) stored XSS: profile.xp from localStorage is rendered with innerHTML).
@pytest.mark.ca("B3")
def test_b3a_saved_state_xss_does_not_execute(app):
    app.goto({"profile": {"xp": XSS}, "progression": {}})
    app.tab("badges")
    app.page.wait_for_timeout(300)
    assert app.page.evaluate("window.__xss") is None


# Fixed in P2-10 (was a strict xfail: (a) stored XSS through Import Save (only truthiness is checked)).
@pytest.mark.ca("B3")
def test_b3a_imported_save_xss_does_not_execute(app, tmp_path):
    evil = tmp_path / "evil-save.json"
    evil.write_text(json.dumps({"profile": {"xp": XSS}, "progression": {}}), encoding="utf-8")
    app.goto()
    app.tab("badges")
    app.page.set_input_files("#import-save-input", str(evil))
    app.page.wait_for_timeout(400)
    app.tab("badges")
    app.page.wait_for_timeout(200)
    assert app.page.evaluate("window.__xss") is None


# Fixed in P2-10 (was a strict xfail: (b) progression.unlockedUnitIds:null bricks the app on every boot).
@pytest.mark.ca("B3")
def test_b3b_null_unlocked_units_does_not_brick_the_app(app):
    app.goto({"profile": {}, "progression": {"unlockedUnitIds": None}})
    app.page.wait_for_timeout(200)
    assert app.page_errors == []
    assert app.page.locator("[data-lesson-id]").count() == 24


# Fixed in P2-10 (was a strict xfail: (c) xp saved as the string "100" concatenates to "10065").
@pytest.mark.ca("B3")
def test_b3c_string_xp_is_coerced_to_a_number(app):
    app.goto({"profile": {"xp": "100"}, "progression": {}})
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert app.state()["profile"]["xp"] == 100 + U1_L1_XP_PERFECT


# Fixed in P2-10 (was a strict xfail: (e) Import Save has no size limit: a 6 MB file is reported as restored although it cannot even be persisted (code_audit.md table row 'Save import validation')).
@pytest.mark.ca("B3")
def test_b3e_oversized_import_is_rejected(app, tmp_path):
    # 6 MB: far above any sane save size and above the usual ~5 MB localStorage quota.
    # No exact limit is asserted here; P2-10 picks it.
    huge = tmp_path / "huge-save.json"
    huge.write_text(json.dumps({"profile": {"xp": 777}, "progression": {}, "pad": "x" * (6 * 1024 * 1024)}),
                    encoding="utf-8")
    app.goto()
    app.tab("badges")
    app.page.set_input_files("#import-save-input", str(huge))
    app.page.wait_for_timeout(1500)
    toast = app.toast_text()
    hud_xp = app.page.locator("#hud-xp").inner_text().strip()
    assert "restored successfully" not in toast.lower() and hud_xp == "0", {"toast": toast, "hud_xp": hud_xp}


# =========================================================================== B4
def _visit_everything(app):
    for tab in ("vault", "lab", "detective", "badges", "path"):
        app.tab(tab)
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)          # finishLesson() fires confetti
    app.wait_modal("Lesson Complete!")


# Fixed in P2-06 (CSS prebuilt with the Tailwind CLI, fonts + confetti self-hosted): now a regular test.
@pytest.mark.ca("B4")
def test_b4_no_third_party_requests(app):
    app.goto()
    _visit_everything(app)
    assert app.net.third_party == []


@pytest.mark.ca("B4")
def test_b4_app_is_usable_with_third_party_hosts_blocked(app):
    app.net.block_all_third_party = True
    app.goto()
    app.page.wait_for_timeout(300)
    display = app.page.evaluate("getComputedStyle(document.getElementById('lesson-overlay')).display")
    max_w = app.page.evaluate("getComputedStyle(document.getElementById('app-main')).maxWidth")
    assert display == "none", f"#lesson-overlay display is {display!r} (Tailwind .hidden missing)"
    assert max_w == "1152px", f"#app-main max-width {max_w!r} (max-w-6xl missing)"
    assert app.page_errors == []


# =========================================================================== B5
# Fixed in P2-15 (was a strict xfail: Fetch Live calls api.binance.com (HTTP 451 here, no CORS); data-api.binance.vision works).
@pytest.mark.ca("B5")
def test_b5_live_feed_uses_data_api_binance_vision(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.wait_for_timeout(800)
    assert any("data-api.binance.vision" in u for u in app.net.feed_requests), app.net.feed_requests
    assert app.page.locator("#detective-svg .det-candle").count() >= 31  # fixture has 32 bars
    assert not re.search(r"unavailable", app.main_text(), re.I)


# =========================================================================== M1
# Fixed in P2-14 (was a strict xfail: the refill drill restores a heart and pays XP with every answer wrong).
@pytest.mark.ca("M1")
def test_m1_refill_drill_cannot_be_passed_with_wrong_answers(app):
    app.goto({"profile": {"hearts": 2, "xp": 0}, "progression": {}})
    app.page.locator("#hud-hearts-btn").click()
    play(app, REFILL_ALL_WRONG)
    app.page.wait_for_timeout(500)
    s = app.state()
    assert s["profile"]["hearts"] <= 2
    assert s["profile"]["xp"] == 0


# Fixed in P2-14 (was a strict xfail: the refill drill can be farmed for +15 XP at full hearts).
@pytest.mark.ca("M1")
def test_m1_refill_drill_pays_no_xp_at_full_hearts(app):
    app.goto({"profile": {"hearts": 5, "xp": 0}, "progression": {}})
    app.page.locator("#hud-hearts-btn").click()
    if app.overlay_visible():          # a fix may simply refuse to open the drill
        play(app, REFILL_ALL_CORRECT)
        app.page.wait_for_timeout(300)
    s = app.state() or {"profile": {"xp": 0}}
    assert s["profile"]["xp"] == 0


# =========================================================================== M2
# Fixed in P2-14 (was a strict xfail: Detective quiz XP can be farmed by re-clicking the correct option).
@pytest.mark.ca("M2")
def test_m2_detective_quiz_pays_xp_at_most_once(app):
    app.goto()
    app.tab("detective")
    app.page.locator("#det-challenge-btn").click()
    xp0 = int(app.page.locator("#hud-xp").inner_text())
    for _ in range(3):
        for i in range(4):
            opt = app.page.locator(".det-quiz-opt").nth(i)
            if opt.count() and opt.is_enabled():
                opt.click()
    xp1 = int(app.page.locator("#hud-xp").inner_text())
    assert xp1 - xp0 <= 15, f"quiz paid {xp1 - xp0} XP for one bar"


# =========================================================================== M3
# Fixed in P2-14 (was a strict xfail: MC options are never shuffled; always picking option 1 passes almost every question).
@pytest.mark.ca("M3")
def test_m3_always_pressing_option_one_does_not_pass(app):
    """Opens every lesson whose first exercise is multiple choice (all 4-option,
    19 of 24 lessons), always picks the FIRST rendered option, and counts how
    often that is correct. Legacy: 19/19. Uniform shuffling gives ~25%; the
    bound 60% is far outside chance for 19 items (p < 1e-3)."""
    hits = total = 0
    for lid in _lesson_ids(app):
        app.goto({"profile": {"sandboxUnlockAll": True, "hearts": 5}, "progression": {}})
        app.open_lesson(lid)
        opts = app.page.locator(".mc-opt-btn")
        if opts.count() == 0:
            continue
        total += 1
        opts.first.click()
        app.submit()
        hits += "Exact Read" in app.page.locator("#feedback-title").inner_text()
    assert total >= 15, f"only {total} MC-first lessons found"
    assert hits / total <= 0.6, f"option 1 was correct {hits}/{total} times"


def _lesson_ids(app):
    app.goto({"profile": {"sandboxUnlockAll": True}, "progression": {}})
    return app.page.eval_on_selector_all("[data-lesson-id]", "els => els.map(e => e.dataset.lessonId)")


# =========================================================================== M4
# Fixed in P2-10 (was a strict xfail: Reset does not reset when the save lacked progression arrays (DEFAULT_STATE mutated)).
@pytest.mark.ca("M4")
def test_m4_reset_really_resets_after_partial_save(app):
    app.goto({"profile": {}, "progression": {}})
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.page.locator("#modal-finish-btn").click()
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    app.page.locator("#modal-confirm-reset").click()
    s = app.state()
    assert s["progression"]["completedLessons"] == {}
    assert re.search(r"Lessons Done\s*0/24", app.main_text())


# =========================================================================== M5
# Fixed in P2-14 (was a strict xfail: (a) a new user's streak starts at 1 on boot, so a first lesson the next day makes it 2).
@pytest.mark.ca("M5")
def test_m5_first_lesson_the_day_after_install_gives_streak_1(app):
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 7, 10, 0, 0))
    app.goto()
    app.page.locator("#sound-toggle-btn").click()   # any action that persists the default state
    app.page.locator("#sound-toggle-btn").click()
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 8, 10, 0, 0))
    app.reload()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert app.state()["profile"]["streakDays"] == 1


# Fixed in P2-14 (was a strict xfail: (b) the HUD shows a long-dead streak (12 days after two months idle)).
@pytest.mark.ca("M5")
def test_m5_stale_streak_is_not_displayed(app):
    app.page.clock.set_fixed_time(dt.datetime(2026, 12, 8, 10, 0, 0))
    app.goto({"profile": {"streakDays": 12, "lastActiveDate": "2026-10-01"}, "progression": {}})
    assert app.page.locator("#hud-streak").inner_text() == "0"


# =========================================================================== M6
def _hold_feed(app):
    pending = []
    app.net.feed_handler = pending.append
    return pending


def _wait_for(app, cond, ms=3000):
    for _ in range(ms // 50):
        if cond():
            return True
        app.page.wait_for_timeout(50)
    return cond()


# Fixed in P2-15 (was a strict xfail: a slow Fetch Live response re-renders Detective over the tab the user switched to).
@pytest.mark.ca("M6")
def test_m6_late_feed_response_does_not_overwrite_other_tab(app):
    pending = _hold_feed(app)
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    assert _wait_for(app, lambda: pending), "no feed request was made"
    app.tab("path")
    pending[0].fulfill(status=200, content_type="application/json", headers=app.net.CORS,
                       body=(FIX / "klines_btcusdt_15m.json").read_text(encoding="utf-8"))
    app.page.wait_for_timeout(500)
    assert "emerald" in (app.page.locator("#nav-path").get_attribute("class") or "")
    assert app.page.locator("#app-main #det-fetch-live").count() == 0, "Detective rendered over Learn"
    assert app.page.locator("#app-main [data-lesson-id]").count() == 24


# Fixed in P2-15 (was a strict xfail: an empty kline array crashes the Detective render (selBar undefined)).
@pytest.mark.ca("M6")
def test_m6_empty_feed_response_does_not_crash(app):
    app.net.feed_handler = lambda route: route.fulfill(status=200, content_type="application/json",
                                                       headers=app.net.CORS, body="[]")
    app.goto()
    app.tab("detective")
    app.page.locator("#det-fetch-live").click()
    app.page.wait_for_timeout(600)
    assert app.page_errors == []
    assert app.page.locator("#app-main #det-fetch-live").count() == 1


# =========================================================================== M11
# Fixed in P3-06 (was a strict xfail: the header overflowed a 390 px phone, document ~657 px
# wide). Below sm the tabs are a bottom tab bar and the HUD is compact. More widths and the
# reachability of every tab: tests/e2e/test_mobile_layout.py.
@pytest.mark.ca("M11")
def test_m11_no_horizontal_overflow_on_390px_phone(make_app):
    app = make_app(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                   is_mobile=True, has_touch=True)
    app.goto()
    dims = app.page.evaluate("({sw: document.documentElement.scrollWidth, iw: innerWidth})")
    # With is_mobile the layout viewport grows to the content, so innerWidth alone
    # would hide the overflow; compare against the device width as well.
    assert dims["sw"] <= 390 and dims["sw"] <= dims["iw"], dims


# =========================================================================== M13
# Fixed in P2-06 (bg-[#131822]/98 -> /95, PLAN P2-06): now a regular test.
@pytest.mark.ca("M13")
def test_m13_lesson_footer_background_is_opaque(app):
    app.goto()
    app.open_lesson("u1_l1")
    bg = app.page.evaluate("getComputedStyle(document.getElementById('lesson-footer')).backgroundColor")
    m = re.match(r"rgba?\(([^)]*)\)", bg)
    parts = [float(x) for x in m.group(1).replace("/", ",").split(",")] if m else []
    alpha = parts[3] if len(parts) == 4 else (1.0 if parts else 0.0)
    assert alpha >= 0.9, f"footer background {bg}"


# =========================================================================== deferred (after Phase 2)
# Fixed in P3-07 (was a strict xfail: companion-script CSV timestamps rendered as '00-05:00').
@pytest.mark.ca("M7")
def test_m7_yfinance_csv_time_labels(app):
    app.goto()
    app.tab("lab")
    app.page.set_input_files("#lab-csv-file", str(FIX / "yfinance_tz_10bars.csv"))
    app.page.get_by_text("yfinance_tz_10bars.csv").first.wait_for()
    assert "00-05:00" not in app.main_text()


# Fixed in P3-08 (was a strict xfail: a limit entry far from price was filled immediately).
@pytest.mark.ca("M8")
def test_m8_unreached_limit_entry_is_not_filled(app):
    app.goto()
    app.tab("lab")
    app.page.locator("#lab-dir").select_option("long")
    app.page.locator("#lab-entry").fill("7200")
    app.page.locator("#lab-sl").fill("7190")
    app.page.locator("#lab-tp").fill("7325")
    app.page.locator("#lab-place-trade").click()
    app.page.locator("#lab-step-btn").click()
    assert re.search(r"\b0 Trades", app.main_text()), "unfilled limit order produced a closed trade"


# Dialog/live-region half of M10 fixed in P3-05 (was a strict xfail: no dialog semantics,
# feedback and toasts not announced). The chart half (focusable candles) is still open, below.
@pytest.mark.ca("M10")
def test_m10_dialog_and_live_region_semantics(app):
    app.goto()
    app.open_lesson("u1_l1")
    a11y = app.page.evaluate("""() => {
      const ov = document.getElementById('lesson-overlay');
      const live = (id) => { const e = document.getElementById(id);
        return e && (e.getAttribute('aria-live') || ['status', 'alert'].includes(e.getAttribute('role'))); };
      return { dialog: ov.tagName === 'DIALOG' || ov.getAttribute('role') === 'dialog',
               feedbackLive: Boolean(live('lesson-feedback-box')), toastLive: Boolean(live('toast-container')) };
    }""")
    assert a11y == {"dialog": True, "feedbackLive": True, "toastLive": True}, a11y


# Fixed in P3-04 (was a strict xfail: chart-spotter candles had no keyboard-focusable element).
@pytest.mark.ca("M10")
def test_m10_chart_spotter_candles_are_keyboard_focusable(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.answer("mc", "a")              # exercise 2 is the chart spotter
    n = app.page.evaluate("""() => Array.from(document.querySelectorAll('#exercise-chart-svg *'))
        .filter(e => e.tabIndex >= 0).length""")
    assert n > 0


# Fixed in P4-01 (was a strict xfail: no favicon).
@pytest.mark.ca("m14")
def test_m14_favicon_resolves(app):
    app.goto()
    hrefs = app.page.eval_on_selector_all("link[rel~='icon']", "els => els.map(e => e.href)")
    candidates = hrefs or [f"{app.url}/favicon.ico"]
    statuses = [app.page.request.get(h).status for h in candidates]
    assert any(s == 200 for s in statuses), dict(zip(candidates, statuses))
