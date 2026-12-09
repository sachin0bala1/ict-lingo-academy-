"""Integration of the P2-16 / P2-18 / P2-19 content into the UI.

* First-run honesty notice (content/legacy/notices.json onboarding_honesty): shown before
  the learning path can be used, acknowledged once (own storage key), reachable again from
  the Vault ("About this app").
* Vault: banner, subtitle and calculator copy from notices.json; every killzone, Silver
  Bullet and macro window comes from content/windows.json (none hard-coded in app.js),
  labelled ET (New York); no "EST", no hourly XX:50 rule, no overclaims (CU #1, #2, #21, #23).
* Footer disclaimer on every view (notices.json footer).
* Hand-made lesson charts carry data-provenance="illustrative" and the notices.json label.
* The precision_rr badge follows policy.json risk.min_rr.

Every expected string is read from the content files at run time, never hand-typed.
"""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CONTENT = REPO / "content"
APP_JS = REPO / "src" / "app" / "app.js"
ACK_KEY = "ictlingo:v2:honesty-ack"


def _json(rel):
    return json.loads((CONTENT / rel).read_text(encoding="utf-8"))


NOTICES = _json("curriculum.json")["notices"]["items"]
WINDOWS = _json("windows.json")
_INDEX = _json("curriculum.json")
POLICY = {
    "risk": {
        "min_rr": _INDEX["policy"]["risk"]["minRR"],
        "min_rr_label": _INDEX["policy"]["risk"]["minRRLabel"],
    },
}
SOURCES = {s["id"]: s for s in _json("sources.json")["sources"]}


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def all_windows():
    kz = WINDOWS["killzones"]
    return (kz["convention"] + kz["unsourced_legacy_windows"] + WINDOWS["silver_bullet"]["list"]
            + WINDOWS["macros"]["list"])


# =========================================================================== honesty notice
def test_first_run_shows_the_honesty_notice_until_acknowledged(make_app):
    app = make_app(first_run=True, viewport={"width": 390, "height": 700})
    app.goto()
    notice = NOTICES["onboarding_honesty"]
    app.wait_modal(notice["title"])
    card = norm(app.modal_text())
    for point in notice["points"]:
        assert norm(point["heading"]) in card
        assert norm(point["text"]) in card
        for sid in point["sources"]:
            assert norm(SOURCES[sid]["title"]) in card
            if SOURCES[sid]["peer_review"] == "preprint":
                assert "preprint, not peer-reviewed" in card
    # the learning path behind the notice cannot be used yet
    assert app.page.evaluate("document.getElementById('app-main').inert") is True
    assert app.page.evaluate("localStorage.getItem('%s')" % ACK_KEY) is None

    # small screen: the dialog scrolls inside the visual viewport, so the button is reachable
    app.page.locator("#honesty-ack-btn").click()
    assert not app.page.locator("#app-dialog").is_visible()
    assert app.page.evaluate("document.getElementById('app-main').inert") is False
    assert app.page.evaluate("localStorage.getItem('%s')" % ACK_KEY) == "1"

    app.reload()
    app.page.wait_for_timeout(200)
    assert not app.page.locator("#app-dialog").is_visible(), "acknowledged once, not on every visit"
    assert app.errors() == []


def test_honesty_notice_strings_are_escaped_text(make_app):
    app = make_app(first_run=True)
    app.goto()
    app.wait_modal(NOTICES["onboarding_honesty"]["title"])
    # the quotes from the sources contain '"' characters: shown literally, no entities
    card = app.modal_text()
    assert "&quot;" not in card and "&amp;" not in card and "<" not in card
    assert app.page.locator("#modal-card a, #modal-card img, #modal-card script").count() == 0


def test_vault_about_button_reopens_the_notice(app):
    app.goto()
    assert not app.page.locator("#app-dialog").is_visible()
    app.tab("vault")
    app.page.locator("#vault-about-btn").click()
    app.wait_modal(NOTICES["onboarding_honesty"]["title"])
    app.page.locator("#honesty-ack-btn").click()
    assert not app.page.locator("#app-dialog").is_visible()
    # once acknowledged, Escape closes the re-opened notice (it has a dismiss button now)
    app.page.locator("#vault-about-btn").click()
    app.wait_modal(NOTICES["onboarding_honesty"]["title"])
    app.page.keyboard.press("Escape")
    assert not app.page.locator("#app-dialog").is_visible()


# =========================================================================== footer
def test_footer_disclaimer_is_shown_on_every_view(app):
    app.goto()
    for tab in ("path", "vault", "lab", "detective", "badges"):
        app.tab(tab)
        footer = app.page.locator("#site-footer")
        assert footer.is_visible()
        assert norm(footer.inner_text()) == norm(NOTICES["footer"]["text"])


# =========================================================================== Vault
def test_vault_shows_notices_and_every_window_from_windows_json(app):
    app.goto()
    app.tab("vault")
    text = norm(app.main_text())
    assert norm(NOTICES["vault_subtitle"]["text"]) in text
    assert norm(NOTICES["vault_banner"]["text"]) in text
    assert norm(NOTICES["risk_calculator"]["kicker"]).upper() in text.upper()   # shown in uppercase via CSS
    assert norm(NOTICES["risk_calculator"]["warning"]) in text
    assert norm(NOTICES["time_label"]["text"]) in text
    label = WINDOWS["time_basis"]["display_label"]
    assert text.count(label) >= 2

    killzones = norm(app.page.locator('[data-windows="killzones"]').inner_text())
    for w in WINDOWS["killzones"]["convention"]:
        assert f"{w['start']} – {w['end']}" in killzones, w["id"]
        assert norm(w["name"]) in killzones
    for w in WINDOWS["killzones"]["unsourced_legacy_windows"]:
        assert f"{w['start']} – {w['end']}" in killzones
        assert "no source located" in killzones
    for v in WINDOWS["killzones"]["variants"]:
        assert f"{v['start']}–{v['end']}" in killzones, v

    sbm = norm(app.page.locator('[data-windows="silver_bullet_macros"]').inner_text())
    for w in WINDOWS["silver_bullet"]["list"]:
        assert f"{w['start']} – {w['end']}" in sbm
    for w in WINDOWS["macros"]["list"]:
        assert f"{w['start']}–{w['end']}" in sbm
    assert POLICY["risk"]["min_rr_label"] + "+ R:R" in text


def test_vault_has_no_est_label_hourly_rule_or_overclaims(app):
    app.goto()
    app.tab("vault")
    text = app.main_text()
    assert not re.search(r"\bE[SD]T\b", text)
    assert "XX:50" not in text and not re.search(r"(?i)hourly macro", text)
    for phrase in ("Verified institutional", "Trusted Risk Tool", "AUTHENTIC", "algorithmic repricing"):
        assert phrase.lower() not in text.lower(), phrase


def test_app_js_hard_codes_no_clock_window():
    """Every HH:MM range shown in the Vault comes from content/windows.json (CU #1, #21)."""
    src = APP_JS.read_text(encoding="utf-8")
    pairs = re.findall(r"\b([0-2]\d:[0-5]\d)\s*[–-]\s*([0-2]\d:[0-5]\d)\b", src)
    assert pairs == [], pairs
    for w in all_windows():
        assert f"{w['start']} – {w['end']}" not in src and f"{w['start']}–{w['end']}" not in src
    assert not re.search(r"\bEST\b", src)


# =========================================================================== charts + policy
def test_lesson_chart_has_the_illustrative_provenance_label_above_it(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.answer("mc", "a")                      # exercise 2 is the chart spotter
    note = app.page.locator('#lesson-stage .chart-provenance[data-provenance="illustrative"]')
    assert note.count() == 1
    assert norm(note.inner_text()) == norm(NOTICES["illustrative_chart_label"]["text"])
    # it sits before the chart
    assert app.page.evaluate(
        "() => { const n = document.querySelector('#lesson-stage .chart-provenance');"
        " const s = document.getElementById('exercise-chart-svg');"
        " return !!(n.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING); }")


def test_precision_rr_badge_threshold_follows_policy():
    src = APP_JS.read_text(encoding="utf-8")
    m = re.search(r"precision_rr\s*:\s*\(s\)\s*=>[^\n]*?bestSetupRR\s*>=\s*([0-9.]+)", src)
    assert m and float(m.group(1)) == POLICY["risk"]["min_rr"]
