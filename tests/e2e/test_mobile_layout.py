"""P3-06 mobile layout (CA-M11; docs/specs/ux_spec.json mobile_layout, UX-T02..T04).

Phones are emulated with is_mobile + has_touch at 390x844 and 360x740 (DPR 3). With
is_mobile the layout viewport grows to fit wide content, so innerWidth alone would hide an
overflow: every width check compares against the DEVICE width as well.
Real-device iOS Safari / Android Chrome checks stay a human task (PLAN §7.4 Q17).
"""
import pytest

from helpers import U1_L1_CORRECT, U1_L1_ONE_OF_THREE, play

PHONES = {"390x844": (390, 844), "360x740": (360, 740)}
WIDE = [640, 768, 1024, 1280]
TABS = {"path": "[data-lesson-id]", "vault": "#calc-equity", "lab": "#lab-step-btn",
        "detective": "#det-fetch-live", "badges": "#export-save-btn"}


def phone(make_app, size, **kw):
    w, h = PHONES[size]
    return make_app(viewport={"width": w, "height": h}, device_scale_factor=3,
                    is_mobile=True, has_touch=True, **kw), w, h


def widths(app) -> dict:
    return app.page.evaluate("({sw: document.documentElement.scrollWidth, iw: innerWidth,"
                             " bw: document.body.scrollWidth})")


def assert_fits(app, device_w, where=""):
    d = widths(app)
    assert d["sw"] <= device_w and d["sw"] <= d["iw"], f"{where}: {d}"


def rect(app, selector) -> dict:
    return app.page.eval_on_selector(selector, "e => { const r = e.getBoundingClientRect();"
                                     " return {l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height}; }")


def viewport(app) -> dict:
    return app.page.evaluate("({w: innerWidth, h: innerHeight,"
                             " vh: window.visualViewport ? visualViewport.height : innerHeight})")


def inside(r, vp, tol=0.5):
    return r["l"] >= -tol and r["t"] >= -tol and r["r"] <= vp["w"] + tol and r["b"] <= vp["h"] + tol


@pytest.mark.ca("M11")
@pytest.mark.parametrize("size", list(PHONES))
def test_no_horizontal_overflow_on_any_tab_or_in_the_lesson(make_app, size):
    app, w, _ = phone(make_app, size)
    app.goto()
    for tab, marker in TABS.items():
        app.tab(tab)
        app.page.locator(f"#app-main {marker}").first.wait_for(state="attached")
        assert_fits(app, w, tab)
    app.tab("path")
    app.open_lesson("u1_l1")
    for kind, value in U1_L1_CORRECT:       # MC, chart spotter, MC
        assert_fits(app, w, f"lesson {kind}")
        app.answer(kind, value)
    assert app.errors() == []


@pytest.mark.parametrize("size", list(PHONES))
def test_bottom_tab_bar_reaches_every_tab(make_app, size):
    app, w, h = phone(make_app, size)
    app.goto()
    nav = rect(app, "#main-nav")
    vp = viewport(app)
    assert abs(nav["b"] - vp["h"]) <= 1 and nav["l"] <= 0.5 and abs(nav["r"] - w) <= 0.5, nav
    # a backdrop-filter on the header would become the containing block of the fixed nav
    assert app.page.evaluate("getComputedStyle(document.getElementById('top-hud')).backdropFilter") == "none"
    for tab, marker in TABS.items():
        btn = f"#nav-{tab}"
        r = rect(app, btn)
        assert r["w"] >= 44 and r["h"] >= 44, (tab, r)
        assert inside(r, vp), (tab, r)
        app.page.locator(btn).tap()
        app.page.locator(f"#app-main {marker}").first.wait_for(state="attached")
        current = app.page.eval_on_selector_all("[aria-current='page']", "els => els.map(e => e.id)")
        assert current == [f"nav-{tab}"]
    assert app.errors() == []


@pytest.mark.parametrize("size", list(PHONES))
def test_compact_hud_fits_with_44px_targets(make_app, size):
    app, w, _ = phone(make_app, size)
    app.goto()
    vp = viewport(app)
    hud = rect(app, "#top-hud")
    assert hud["h"] <= 64, hud
    for sel in ["#hud-hearts-btn", "#sound-toggle-btn"]:
        r = rect(app, sel)
        assert r["w"] >= 44 and r["h"] >= 44 and inside(r, vp), (sel, r)
    for sel in ["#hud-streak", "#hud-xp", "#hud-hearts"]:
        assert inside(rect(app, sel), vp), sel
    # the page content clears the fixed tab bar: the footer text ends above it
    app.page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    footer_text_bottom = app.page.evaluate(
        "(() => { const f = document.getElementById('site-footer'); const r = document.createRange();"
        " r.selectNodeContents(f); return r.getBoundingClientRect().bottom; })()")
    assert footer_text_bottom <= rect(app, "#main-nav")["t"] + 0.5


@pytest.mark.parametrize("width", WIDE)
def test_wider_screens_keep_the_tabs_in_the_header_without_overflow(make_app, width):
    app = make_app(viewport={"width": width, "height": 900})
    app.goto()
    assert_fits(app, width, str(width))
    nav, hud = rect(app, "#main-nav"), rect(app, "#top-hud")
    assert nav["t"] >= hud["t"] and nav["b"] <= hud["b"], (nav, hud)
    # nothing in the header overlaps: logo, nav and stats are laid out left to right
    boxes = app.page.evaluate("""() => [...document.querySelectorAll('#top-hud > div > *')]
        .filter(e => e.getClientRects().length).map(e => { const r = e.getBoundingClientRect(); return [r.left, r.right]; })""")
    for (l1, r1), (l2, r2) in zip(boxes, boxes[1:]):
        assert r1 <= l2 + 0.5, boxes


@pytest.mark.parametrize("size", list(PHONES))
def test_lesson_footer_stays_in_the_visual_viewport_after_a_long_answer(make_app, size):
    app, w, h = phone(make_app, size)
    app.goto()
    app.open_lesson("u1_l1")
    app.pick_option("b")                    # wrong: the longest feedback
    app.submit()
    # --lesson-footer-h is written by a ResizeObserver, i.e. at the next rendering frame
    app.page.wait_for_function("""() => { const o = document.getElementById('lesson-overlay');
        const h = document.getElementById('lesson-footer').getBoundingClientRect().height;
        return Math.abs(parseFloat(getComputedStyle(o).getPropertyValue('--lesson-footer-h')) - h) <= 1; }""")
    footer = rect(app, "#lesson-footer")
    vp = viewport(app)
    assert footer["b"] <= vp["vh"] + 0.5, (footer, vp)
    var = app.page.evaluate("parseFloat(getComputedStyle(document.getElementById('lesson-overlay'))"
                            ".getPropertyValue('--lesson-footer-h'))")
    assert abs(var - footer["h"]) <= 1, (var, footer)
    # the stage scrolls under (not behind) the footer: its last option can be brought above it
    app.page.evaluate("document.getElementById('lesson-scroll').scrollTop = 1e6")
    last_opt = app.page.eval_on_selector_all(".mc-opt-btn", "els => els[els.length - 1].getBoundingClientRect().bottom")
    assert last_opt <= footer["t"] + 0.5
    assert_fits(app, w, "feedback")
    app.page.locator("#lesson-continue-btn").tap()          # a real pointer, no script dispatch
    assert app.question_label() == "2/3"


def _dialog_fits(app, primary):
    # measure after the card's slide-up animation (a transform) has finished
    app.page.evaluate("Promise.all(document.getElementById('modal-card').getAnimations().map(a => a.finished))")
    vp = viewport(app)
    card = rect(app, "#app-dialog")
    assert inside(card, vp), (card, vp)
    btn = rect(app, primary)
    assert inside(btn, vp) and btn["t"] >= card["t"] and btn["b"] <= card["b"] + 0.5, (btn, card)
    assert btn["h"] >= 44, btn


@pytest.mark.parametrize("size", list(PHONES))
def test_first_run_honesty_notice_fits_with_its_button_visible(make_app, size):
    app, w, _ = phone(make_app, size, first_run=True)
    app.goto()
    app.page.locator("#app-dialog").wait_for(state="visible")
    _dialog_fits(app, "#honesty-ack-btn")
    assert_fits(app, w, "notice")
    # read from the top: focus on the title, body scrolled to its start
    assert app.page.evaluate("document.activeElement.id") == "honesty-title"
    assert app.page.evaluate("document.querySelector('#modal-card .modal-body').scrollTop") == 0
    app.page.locator("#honesty-ack-btn").tap()
    assert not app.page.locator("#app-dialog").is_visible()


@pytest.mark.parametrize("size", list(PHONES))
def test_result_and_out_of_hearts_dialogs_fit(make_app, size):
    app, w, _ = phone(make_app, size)
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    _dialog_fits(app, "#modal-finish-btn")
    app.page.locator("#modal-finish-btn").tap()

    app.open_lesson("u1_l1")
    play(app, U1_L1_ONE_OF_THREE)
    app.wait_modal("Not Passed Yet")
    _dialog_fits(app, "#modal-retry-btn")
    _dialog_fits(app, "#modal-finish-btn")
    app.page.locator("#modal-finish-btn").tap()

    app2, _, _ = phone(make_app, size)
    app2.goto({"profile": {"hearts": 1}, "progression": {}})
    app2.open_lesson("u1_l1")
    app2.pick_option("b")
    app2.submit()
    app2.wait_modal("Out of Hearts!")
    _dialog_fits(app2, "#modal-practice-btn")
    assert_fits(app2, w, "out of hearts")
    assert app.errors() == [] and app2.errors() == []


@pytest.mark.parametrize("size", ["360x740"])
def test_toast_raised_under_a_dialog_is_visible_and_announced(make_app, size):
    app, _, _ = phone(make_app, size)
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)                # first lesson -> "Badge Unlocked" toast over the result
    app.wait_modal("Lesson Complete!")
    toast = app.page.locator("#toast-container .toast").first
    toast.wait_for(state="visible")
    info = app.page.evaluate("""() => { const c = document.getElementById('toast-container');
        const t = c.querySelector('.toast'); const r = t.getBoundingClientRect();
        // toasts never take taps (pointer-events: none), which hit-testing skips; allow it briefly
        t.style.pointerEvents = 'auto';
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        t.style.pointerEvents = '';
        return { parent: c.parentElement.id, role: c.getAttribute('role'), live: c.getAttribute('aria-live'),
                 onTop: t.contains(top) }; }""")
    assert info == {"parent": "app-dialog", "role": "status", "live": "polite", "onTop": True}, info
    app.page.locator("#modal-finish-btn").tap()
    assert app.page.evaluate("document.getElementById('toast-container').parentElement === document.body")
