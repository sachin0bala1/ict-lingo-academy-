"""P3-01: hash router, deep links, Back/Forward, lesson routes (src/core/router.js, src/main.js)."""
import pytest

from helpers import U1_L1_CORRECT, U1_L1_ONE_OF_THREE, play

# route -> (nav button id, a selector only that view renders, document.title prefix)
ROUTES = {
    "learn": ("nav-path", "[data-lesson-id]", "Learn"),
    "vault": ("nav-vault", "#calc-equity", "ICT Vault"),
    "lab": ("nav-lab", "#lab-step-btn", "Validation Lab"),
    "detective": ("nav-detective", "#det-fetch-live", "Chart Detective"),
    "profile": ("nav-badges", "#export-save-btn", "Profile"),
}


def open_hash(app, hash_):
    app.page.goto(f"{app.index}{hash_}")
    app.wait_booted()


def current_hash(app) -> str:
    return app.page.evaluate("location.hash")


def active_nav_ids(app) -> list:
    return app.page.eval_on_selector_all("#main-nav [aria-current='page']", "els => els.map(e => e.id)")


@pytest.mark.smoke
@pytest.mark.parametrize("route", list(ROUTES))
def test_every_tab_is_deep_linkable(app, route):
    nav_id, marker, title = ROUTES[route]
    open_hash(app, f"#/{route}")
    app.page.locator(f"#app-main {marker}").first.wait_for(state="attached")
    assert current_hash(app) == f"#/{route}"
    assert active_nav_ids(app) == [nav_id]
    assert app.page.title().startswith(f"{title} · ICT Lingo")
    assert app.page.locator("#view-heading").inner_text() == f"ICT Lingo: {title}"
    assert app.errors() == []


def test_no_hash_boots_on_learn_without_an_extra_history_entry(app):
    app.goto()
    assert current_hash(app) == "#/learn"
    n = app.page.evaluate("history.length")
    app.reload()
    assert app.page.evaluate("history.length") == n


def test_nav_clicks_push_history_and_back_forward_replay_them(app):
    app.goto()
    app.tab("vault")
    app.tab("lab")
    assert current_hash(app) == "#/lab"
    app.page.go_back()
    app.page.locator("#app-main #calc-equity").wait_for()
    assert current_hash(app) == "#/vault" and active_nav_ids(app) == ["nav-vault"]
    app.page.go_back()
    app.page.locator("#app-main [data-lesson-id]").first.wait_for()
    app.page.go_forward()
    app.page.locator("#app-main #calc-equity").wait_for()
    assert active_nav_ids(app) == ["nav-vault"]
    assert app.errors() == []


def test_typed_hash_changes_view_and_unknown_hash_falls_back_to_learn(app):
    app.goto()
    app.page.evaluate("location.hash = '#/detective'")
    app.page.locator("#app-main #det-fetch-live").wait_for()
    app.page.evaluate("location.hash = '#/no-such-page'")
    app.page.wait_for_function("location.hash === '#/learn'")
    app.page.locator("#app-main [data-lesson-id]").first.wait_for()
    assert active_nav_ids(app) == ["nav-path"]
    assert app.errors() == []


def test_lesson_deep_link_opens_the_player(app):
    open_hash(app, "#/lesson/u1_l1")
    assert app.overlay_visible()
    assert app.question_label() == "1/3"
    assert active_nav_ids(app) == ["nav-path"]
    assert app.page.title().startswith("Lesson · ICT Lingo")


def test_locked_or_unknown_lesson_link_goes_back_to_learn_with_a_message(app):
    open_hash(app, "#/lesson/u2_l1")
    assert not app.overlay_visible()
    assert current_hash(app) == "#/learn"
    assert "locked" in app.toast_text()
    open_hash(app, "#/lesson/zz_9")
    assert not app.overlay_visible()
    assert current_hash(app) == "#/learn"
    assert "does not exist" in app.toast_text()
    assert app.errors() == []


def test_opening_a_lesson_records_it_and_back_closes_it(app):
    app.goto()
    app.open_lesson("u1_l1")
    assert current_hash(app) == "#/lesson/u1_l1"
    app.page.go_back()                     # phone Back button / browser back
    app.page.wait_for_function("location.hash === '#/learn'")
    app.page.locator("#lesson-overlay").wait_for(state="hidden")
    assert app.page.locator("#app-main [data-lesson-id]").count() == 24
    assert app.page.evaluate("document.getElementById('app-main').inert") is False
    assert app.errors() == []


def test_close_button_leaves_the_lesson_route_and_restores_focus(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.page.locator("#lesson-close-btn").click()
    assert not app.overlay_visible()
    app.page.wait_for_function("location.hash === '#/learn'")
    assert app.page.evaluate("document.activeElement.dataset.lessonId") == "u1_l1"
    app.tab("vault")                       # the queued back traversal does not swallow clicks
    app.page.locator("#app-main #calc-equity").wait_for()
    assert current_hash(app) == "#/vault"
    assert app.errors() == []


def test_finished_lesson_leaves_its_url_so_reload_does_not_restart_it(app):
    app.goto()
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    app.page.wait_for_function("location.hash === '#/learn'")
    app.page.locator("#modal-finish-btn").click()
    assert not app.overlay_visible()
    assert app.state()["progression"]["completedLessons"]["u1_l1"]["attempts"] == 1
    assert app.errors() == []


def test_deep_linked_lesson_can_be_finished_and_retried(app):
    open_hash(app, "#/lesson/u1_l1")
    play(app, U1_L1_ONE_OF_THREE)
    app.wait_modal("Not Passed Yet")
    assert app.overlay_visible(), "the result dialog sits over the finished lesson"
    assert current_hash(app) == "#/learn"   # deep link: replaced, nothing of ours to go back to
    app.page.locator("#modal-retry-btn").click()
    assert app.overlay_visible() and app.question_label() == "1/3"
    app.page.wait_for_function("location.hash === '#/lesson/u1_l1'")
    app.page.locator("#lesson-close-btn").click()
    assert not app.overlay_visible()
    assert app.errors() == []


def test_back_button_closes_a_screen_dialog_but_not_the_first_run_notice(make_app):
    app = make_app()
    app.goto()
    app.tab("badges")
    app.page.locator("#reset-progress-btn").click()
    app.wait_modal("Reset All Progress?")
    app.page.go_back()
    app.page.locator("#app-main [data-lesson-id]").first.wait_for()
    assert not app.page.locator("#app-dialog").is_visible()
    assert app.errors() == []

    first = make_app(first_run=True)
    first.goto()
    first.page.locator("#app-dialog").wait_for(state="visible")
    # the nav is inert behind the notice, so change the URL instead
    first.page.evaluate("location.hash = '#/vault'")
    first.page.wait_for_function("location.hash === '#/vault'")
    first.page.wait_for_timeout(100)
    assert first.page.locator("#app-dialog").is_visible(), "the honesty notice must be acknowledged"


def test_escape_and_close_button_confirm_only_after_an_answer(app):
    app.goto()
    app.open_lesson("u1_l1")
    app.page.keyboard.press("Escape")       # nothing answered yet: closes at once
    assert not app.overlay_visible()

    app.open_lesson("u1_l1")
    app.answer("mc", "a")
    app.page.keyboard.press("Escape")
    app.wait_modal("Quit this lesson?")
    assert app.page.evaluate("document.activeElement.id") == "modal-keep-learning"
    app.page.keyboard.press("Escape")       # Escape = Keep learning
    assert not app.page.locator("#app-dialog").is_visible()
    assert app.overlay_visible() and app.question_label() == "2/3"
    assert app.page.evaluate("document.getElementById('lesson-overlay').contains(document.activeElement)")

    app.page.locator("#lesson-close-btn").click()
    app.wait_modal("Quit this lesson?")
    app.page.locator("#modal-quit-lesson").click()
    assert not app.overlay_visible()
    app.page.wait_for_function("location.hash === '#/learn'")
    assert app.errors() == []
