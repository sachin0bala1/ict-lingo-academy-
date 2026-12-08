"""Characterization: every tab boots with zero console/page errors (G7)."""
import pytest

# tab id -> a selector that only that view renders (stable element ids)
TABS = {
    "path": "[data-lesson-id]",
    "vault": "#calc-equity",
    "lab": "#lab-step-btn",
    "detective": "#det-fetch-live",
    "badges": "#export-save-btn",
}


@pytest.mark.smoke
def test_boot_renders_learning_path(app):
    app.goto()
    assert "ICT Lingo" in app.page.title()
    assert app.page.locator("[data-lesson-id]").count() == 24  # 19 standard + 5 boss
    assert not app.overlay_visible()
    assert app.errors() == []
    assert app.net.unexpected_requests == []


@pytest.mark.smoke
@pytest.mark.parametrize("tab", list(TABS))
def test_each_tab_boots_without_console_errors(app, tab):
    app.goto()
    app.tab(tab)
    marker = app.page.locator(f"#app-main {TABS[tab]}").first
    marker.wait_for(state="attached")
    # the active nav button is the only highlighted one
    assert "emerald" in (app.page.locator(f"#nav-{tab}").get_attribute("class") or "")
    app.page.wait_for_timeout(150)
    assert app.errors() == [], app.errors()
    assert app.net.unexpected_requests == []


def test_hud_shows_defaults_for_new_user(app):
    app.goto()
    assert app.page.locator("#hud-xp").inner_text() == "0"
    assert app.page.locator("#hud-hearts").inner_text() == "5"


def test_lesson_overlay_opens_and_closes(app):
    app.goto()
    app.open_lesson("u1_l1")
    assert app.overlay_visible()
    assert app.question_label() == "1/3"
    app.page.locator("#lesson-close-btn").click()
    assert not app.overlay_visible()
    assert app.errors() == []
