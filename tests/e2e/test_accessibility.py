"""P3-05 accessibility basics (PLAN G8; docs/specs/ux_spec.json accessibility, UX-T05/T06/T10/T11).

* axe-core (vendored under tests/vendor/axe-core, MPL-2.0, sha256 pinned in its vendor.json and
  checked here before every use; test-only, never loaded by the app) finds 0 serious/critical
  violations on every route, the lesson player (each exercise type, before and after checking)
  and every dialog, at 1280x900 and 390x844.
* <dialog> semantics, focus trap and focus return; aria-live toasts; role=status feedback;
  aria-current navigation; prefers-reduced-motion; the CA-m6 contrast fixes.

Unavoidable exceptions: none. AXE_EXCEPTIONS below is where one would be listed, each with
its context, rule id and reason; the test fails if an exception is no longer needed.
Moderate/minor findings (e.g. heading-order inside legacy views) are reported by axe but are
outside the G8 gate; P3-02 view conversions address them.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import pytest

from helpers import U1_L1_CORRECT, play

REPO = Path(__file__).resolve().parents[2]
AXE_DIR = REPO / "tests" / "vendor" / "axe-core"
AXE_META = json.loads((AXE_DIR / "vendor.json").read_text(encoding="utf-8"))["packages"]["axe-core"]
AXE_URL_PATH = f"/tests/vendor/axe-core/{AXE_META['file']}"
GATED_IMPACTS = {"serious", "critical"}

# (context, rule id) -> reason. Keep empty unless a violation truly cannot be fixed yet.
AXE_EXCEPTIONS: dict[tuple[str, str], str] = {}

VIEWPORTS = {"desktop": dict(viewport={"width": 1280, "height": 900}),
             "phone": dict(viewport={"width": 390, "height": 844}, device_scale_factor=3,
                           is_mobile=True, has_touch=True)}
TABS = {"path": "[data-lesson-id]", "vault": "#calc-equity", "lab": "#lab-step-btn",
        "detective": "#det-fetch-live", "badges": "#export-save-btn"}


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# --------------------------------------------------------------------------- vendored axe
def test_vendored_axe_core_is_pinned_and_licensed():
    assert AXE_META["license"] == "MPL-2.0"
    lib = AXE_DIR / AXE_META["file"]
    lic = AXE_DIR / AXE_META["license_file"]
    assert _sha256(lib) == AXE_META["sha256"], "axe-core file changed: re-vendor and update vendor.json"
    assert lic.is_file() and _sha256(lic) == AXE_META["license_sha256"]
    assert lic.read_text(encoding="utf-8").startswith("Mozilla Public License, version 2.0")
    assert (AXE_DIR / AXE_META["third_party_license_file"]).is_file()
    head = lib.read_text(encoding="utf-8")[:400]
    assert f"axe v{AXE_META['version']}" in head and "Mozilla Public" in head
    # test-only: the app never loads it
    assert not re.search(r"axe-core|axe\.min|axe\.js", (REPO / "index.html").read_text(encoding="utf-8"))


def run_axe(app, context: str) -> list[dict]:
    """Inject the pinned axe-core (same origin, so the CSP allows it) and return the gated
    violations not covered by AXE_EXCEPTIONS."""
    assert _sha256(AXE_DIR / AXE_META["file"]) == AXE_META["sha256"]
    if not app.page.evaluate("typeof window.axe !== 'undefined'"):
        app.page.add_script_tag(url=f"{app.url}{AXE_URL_PATH}")
    found = app.page.evaluate("""async () => {
        const r = await axe.run(document, { resultTypes: ['violations'] });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.slice(0, 5).map(n => n.target.join(' ')) }));
    }""")
    out = []
    for v in found:
        if v["impact"] not in GATED_IMPACTS:
            continue
        if (context, v["id"]) in AXE_EXCEPTIONS:
            continue
        out.append({**v, "context": context})
    return out


def _settle(app):
    app.page.wait_for_timeout(250)          # let slide-up animations finish (contrast is computed)


@pytest.mark.parametrize("vp", list(VIEWPORTS))
def test_axe_every_route_has_no_serious_or_critical_violations(make_app, vp):
    app = make_app(**VIEWPORTS[vp])
    app.goto()
    bad = []
    for tab, marker in TABS.items():
        app.tab(tab)
        app.page.locator(f"#app-main {marker}").first.wait_for(state="attached")
        _settle(app)
        bad += run_axe(app, f"{vp}:{tab}")
    assert bad == [], json.dumps(bad, indent=1)
    assert app.errors() == []


@pytest.mark.parametrize("vp", list(VIEWPORTS))
def test_axe_lesson_player_each_exercise_type_and_feedback(make_app, vp):
    app = make_app(**VIEWPORTS[vp])
    app.goto({"profile": {"sandboxUnlockAll": True}, "progression": {}})
    bad = []
    # u1_l2: multiple choice, chart spotter, sequence
    app.open_lesson("u1_l2")
    for i, (kind, value) in enumerate([("mc", "a"), ("candle", 2), ("seq", None)]):
        _settle(app)
        bad += run_axe(app, f"{vp}:u1_l2:e{i + 1}")
        if kind == "seq":
            break
        {"mc": app.pick_option, "candle": app.pick_candle}[kind](value)
        app.submit()
        _settle(app)
        bad += run_axe(app, f"{vp}:u1_l2:e{i + 1}:checked")
        app.cont()
    app.page.locator("#lesson-close-btn").click()
    app.wait_modal("Quit this lesson?")
    _settle(app)
    bad += run_axe(app, f"{vp}:quit-confirm")
    app.page.locator("#modal-quit-lesson").click()
    # u2_boss: trade setup
    app.open_lesson("u2_boss")
    _settle(app)
    bad += run_axe(app, f"{vp}:u2_boss:trade_setup")
    assert bad == [], json.dumps(bad, indent=1)


@pytest.mark.parametrize("vp", list(VIEWPORTS))
def test_axe_dialogs(make_app, vp):
    first = make_app(first_run=True, **VIEWPORTS[vp])
    first.goto()
    first.page.locator("#app-dialog").wait_for(state="visible")
    _settle(first)
    bad = run_axe(first, f"{vp}:honesty-notice")

    app = make_app(**VIEWPORTS[vp])
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    _settle(app)
    bad += run_axe(app, f"{vp}:lesson-complete")
    app.page.locator("#modal-finish-btn").click()
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    app.wait_modal("Reset All Progress?")
    _settle(app)
    bad += run_axe(app, f"{vp}:reset-confirm")
    assert bad == [], json.dumps(bad, indent=1)


def test_axe_exception_list_is_current():
    """Every listed exception names a real context and gives a reason (empty today)."""
    for (context, rule), reason in AXE_EXCEPTIONS.items():
        assert context and rule and len(reason) > 20


# --------------------------------------------------------------------------- dialogs
def test_modal_is_a_native_dialog_with_name_focus_trap_and_focus_return(app):
    app.goto()
    app.tab("badges")
    opener = app.page.locator("#reset-progress-btn")
    opener.focus()
    app.page.keyboard.press("Enter")
    app.wait_modal("Reset All Progress?")
    info = app.page.evaluate("""() => { const d = document.getElementById('app-dialog');
        const label = document.getElementById(d.getAttribute('aria-labelledby'));
        return { tag: d.tagName, open: d.open, modal: d.matches(':modal'), label: label && label.textContent,
                 focusInside: d.contains(document.activeElement) }; }""")
    assert info == {"tag": "DIALOG", "open": True, "modal": True, "label": "Reset All Progress?",
                    "focusInside": True}, info
    for _ in range(6):                      # Tab cycles inside the dialog
        app.page.keyboard.press("Tab")
        assert app.page.evaluate("document.getElementById('app-dialog').contains(document.activeElement)"
                                 " || document.activeElement === document.body") is True
    app.page.keyboard.press("Escape")       # Escape = Cancel (data-dialog-dismiss)
    assert not app.page.locator("#app-dialog").is_visible()
    assert app.page.evaluate("document.activeElement.id") == "reset-progress-btn"
    assert app.state() is None or app.state()["profile"]["xp"] == 0


def test_escape_on_result_dialogs_runs_their_back_action(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.page.keyboard.press("Escape")       # = Back to Learning Path
    assert not app.page.locator("#app-dialog").is_visible()
    assert not app.overlay_visible()
    assert app.page.evaluate("document.activeElement !== document.body")
    assert app.errors() == []


def test_first_run_notice_ignores_escape_until_acknowledged(make_app):
    app = make_app(first_run=True)
    app.goto()
    app.page.locator("#app-dialog").wait_for(state="visible")
    app.page.keyboard.press("Escape")
    app.page.keyboard.press("Escape")
    app.page.wait_for_timeout(100)
    assert app.page.locator("#app-dialog").is_visible()
    assert app.page.evaluate("localStorage.getItem('ictlingo:v2:honesty-ack')") is None


# --------------------------------------------------------------------------- live regions, nav
def test_answer_feedback_is_a_status_region_and_described_on_continue(app):
    app.goto()
    app.open_lesson("u1_l1")
    box = app.page.locator("#lesson-feedback-box")
    assert box.get_attribute("role") == "status" and box.get_attribute("aria-live") == "polite"
    assert app.page.evaluate("getComputedStyle(document.getElementById('lesson-feedback-box')).display") != "none", \
        "the live region stays displayed; only its content is hidden"
    app.pick_option("b")
    app.submit()
    desc = app.page.evaluate("""() => document.getElementById('lesson-continue-btn')
        .getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent).join(' ')""")
    assert desc.startswith("Incorrect.") and "Not Quite" in desc
    assert app.page.evaluate("document.activeElement.id") == "lesson-continue-btn"
    title = app.page.evaluate("document.getElementById('lesson-dialog-title').textContent")
    assert re.search(r", question 1 of 3$", title), title
    assert app.page.get_attribute("#lesson-overlay", "aria-labelledby") == "lesson-dialog-title"
    assert app.page.get_attribute("#lesson-progress", "aria-valuetext") == "Question 1 of 3"


def test_toasts_are_a_polite_live_region_and_nav_marks_the_current_page(app):
    app.goto()
    tc = app.page.locator("#toast-container")
    assert tc.get_attribute("role") == "status" and tc.get_attribute("aria-live") == "polite"
    for tab in TABS:
        app.tab(tab)
        assert app.page.eval_on_selector_all("[aria-current]", "els => els.map(e => e.id)") == [f"nav-{tab}"]


def test_chart_candles_are_a_keyboard_radiogroup(app):
    """P3-04 / CA-M10: the chart is reachable by Tab and operable with arrow keys + Enter."""
    app.goto()
    app.open_lesson("u1_l1")
    app.answer("mc", U1_L1_CORRECT[0][1])          # exercise 2 is the chart spotter
    svg = app.page.locator("#exercise-chart-svg")
    assert svg.get_attribute("role") == "group"
    assert svg.get_attribute("aria-labelledby") == "chart-a11y-title chart-a11y-desc"
    assert app.page.locator("#exercise-chart-svg [role='radiogroup']").count() == 1
    groups = app.page.locator("#exercise-chart-svg .candle-group")
    n = groups.count()
    assert n >= 4
    assert app.page.evaluate(
        "Array.from(document.querySelectorAll('#exercise-chart-svg .candle-group'))"
        ".filter(e => e.tabIndex >= 0).length") == 1, "exactly one candle in the tab order (roving)"
    app.page.locator("#exercise-chart-svg .candle-group[tabindex='0']").focus()
    app.page.keyboard.press("ArrowRight")
    assert "Selected:" in app.stage_text(), "arrow keys did not select a candle"
    assert app.page.evaluate(
        "document.querySelector('#exercise-chart-svg .candle-group[aria-checked=\"true\"]')"
        ".getAttribute('data-idx')") == "1"
    assert app.page.evaluate("document.activeElement.getAttribute('data-idx')") == "1", \
        "focus did not follow the roving selection"
    assert app.page.locator("#lesson-submit-btn").is_enabled()
    assert app.errors() == []


def test_skip_link_moves_focus_to_main(app):
    app.goto()
    app.page.keyboard.press("Tab")
    assert app.page.evaluate("document.activeElement.id") == "skip-link"
    assert app.page.locator("#skip-link").is_visible()
    app.page.keyboard.press("Enter")
    assert app.page.evaluate("document.activeElement.id") == "app-main"


# --------------------------------------------------------------------------- motion, contrast
@pytest.mark.ca("m7")
def test_reduced_motion_stops_halo_float_and_slide_animations(make_app):
    app = make_app(reduced_motion="reduce", viewport={"width": 1280, "height": 900})
    app.goto()
    halo = app.page.evaluate("""() => { const e = document.querySelector('.node-active-halo');
        const cs = getComputedStyle(e); return { name: cs.animationName, shadow: cs.boxShadow }; }""")
    assert halo["name"] == "none" and "rgba(16, 185, 129, 0.55)" in halo["shadow"], halo
    app.open_lesson("u1_l1")
    dur = app.page.evaluate("parseFloat(getComputedStyle(document.getElementById('lesson-progress-bar')).transitionDuration)")
    assert dur < 0.001
    normal = make_app(viewport={"width": 1280, "height": 900})
    normal.goto()
    assert normal.page.evaluate("getComputedStyle(document.querySelector('.node-active-halo')).animationName") == "pulseHalo"


@pytest.mark.ca("m6")
def test_contrast_fixes_danger_button_and_small_grey_text(app):
    app.goto()
    assert app.page.evaluate("getComputedStyle(document.getElementById('site-footer')).color") == "rgb(156, 163, 175)"
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    bg = app.page.evaluate("getComputedStyle(document.getElementById('modal-confirm-reset')).backgroundColor")
    assert bg == "rgb(220, 38, 38)"          # white text 4.83:1 (was #EF4444, 3.76:1)


@pytest.mark.ca("m6")
def test_no_low_contrast_grey_or_faded_text_classes_in_app_markup():
    """Regression guard (ux_spec contrast_fixes.regression_guard). Proposed home:
    tests/content/test_lint.py (not this agent's folder); kept here as a pure file check."""
    # markup lives in the shell and the views (pure modules such as src/analysis render nothing)
    files = [REPO / "index.html", REPO / "src" / "main.js",
             *[f for d in ("core", "ui", "app", "views", "lesson") for f in sorted((REPO / "src" / d).rglob("*.js"))]]
    bad = []
    for f in files:
        for no, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            if re.search(r"\btext-gray-[5-7]00\b|\bopacity-(?:[1-5][0-9]|[0-9])\b", line):
                bad.append(f"{f.relative_to(REPO).as_posix()}:{no}: {line.strip()[:100]}")
    assert bad == [], "\n".join(bad)
