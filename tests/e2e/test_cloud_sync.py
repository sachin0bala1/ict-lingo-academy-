"""D10: account sign-in and cloud save, with the Supabase endpoints mocked.

The real project is not needed: the app reads its endpoint from window.__ICT_CLOUD__ (set
before boot), and Playwright intercepts every request to that host.
"""
import json
import re

import pytest

from helpers import U1_L1_CORRECT, play

CFG = {"url": "https://testproj.supabase.co", "key": "anon-key-012345678901234567890"}
HOST = "https://testproj.supabase.co/**"
CORS = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, apikey, content-type, prefer",
    "access-control-allow-methods": "GET,POST,OPTIONS",
}
SESSION = {
    "access_token": "access-token-1",
    "refresh_token": "refresh-token-1",
    "expires_in": 3600,
    "user": {"id": "user-1", "email": "trader@example.com"},
}


def cloud_state(xp=0, lessons=None, badges=None):
    return {
        "schemaVersion": 2,
        "profile": {
            "xp": xp, "hearts": 5, "maxHearts": 5, "streakDays": 0, "lastActiveDate": None,
            "soundEnabled": True, "colorblindCandles": False, "sandboxUnlockAll": False,
        },
        "progression": {
            "unlockedUnitIds": ["unit_1"],
            "bossClearedUnitIds": [],
            "completedLessons": lessons or {},
            "attemptLog": [],
        },
        "stats": {"liquiditySpotted": 0, "fvgsSpotted": 0, "setupsCompleted": 0, "bestSetupRR": 0},
        "badges": badges or [],
    }


def install_routes(app, *, saves=None, token_status=200, token_body=None, user_id="user-1"):
    """Mock auth + save endpoints. Returns the list of save-push bodies (Python dicts)."""
    app.page.add_init_script(f"window.__ICT_CLOUD__ = {json.dumps(CFG)};")
    pushes = []
    calls = []

    def handler(route):
        request = route.request
        url = request.url
        method = request.method
        calls.append((method, url))
        if method == "OPTIONS":
            route.fulfill(status=204, headers=CORS)
            return
        headers = {**CORS, "content-type": "application/json"}
        if "/auth/v1/token" in url:
            body = token_body if token_body is not None else SESSION
            route.fulfill(status=token_status, headers=headers, body=json.dumps(body))
            return
        if "/auth/v1/signup" in url:
            route.fulfill(status=200, headers=headers, body=json.dumps({"user": SESSION["user"]}))
            return
        if "/auth/v1/logout" in url:
            route.fulfill(status=204, headers=CORS, body="")
            return
        if "/auth/v1/recover" in url or "/auth/v1/resend" in url:
            route.fulfill(status=200, headers=headers, body="{}")
            return
        if "/auth/v1/user" in url:
            if method == "PUT":
                route.fulfill(status=200, headers=headers, body=json.dumps(SESSION["user"]))
            else:
                route.fulfill(status=200, headers=headers, body=json.dumps(SESSION["user"]))
            return
        if "/rest/v1/rpc/delete_my_account" in url:
            route.fulfill(status=204, headers=CORS, body="")
            return
        if "/rest/v1/saves" in url:
            if method == "GET":
                rows = [{"state": s, "updated_at": "2026-12-09T10:00:00Z"} for s in (saves or [])]
                route.fulfill(status=200, headers=headers, body=json.dumps(rows))
            elif method == "POST":
                pushes.append(json.loads(request.post_data or "{}"))
                route.fulfill(status=201, headers=headers, body="")
            else:
                route.fulfill(status=405, headers=headers, body="{}")
            return
        route.fulfill(status=404, headers=headers, body="{}")

    app.page.route(HOST, handler)
    return pushes, calls


def wait_for(app, predicate, timeout_ms=12000):
    """Poll a Python predicate; wait_for_timeout keeps Playwright dispatching route events."""
    deadline = timeout_ms
    while deadline > 0:
        if predicate():
            return True
        app.page.wait_for_timeout(100)
        deadline -= 100
    return predicate()


def open_account(app):
    app.tab("badges")
    app.page.locator("#cloud-card").wait_for(state="visible")


def test_profile_shows_an_account_card_and_stays_local_first(app):
    app.goto()
    open_account(app)
    card = app.page.locator("#cloud-card")
    assert card.get_attribute("data-cloud-status") == "unconfigured"
    assert "auth-config.js" in card.inner_text()
    # no third-party request is made when the build has no cloud config
    assert app.net.unexpected_requests == []
    assert app.errors() == []


def test_sign_in_merges_and_pushes_then_syncs_new_progress(app):
    pushes, calls = install_routes(app)
    app.goto()
    open_account(app)
    assert app.page.locator("#cloud-card").get_attribute("data-cloud-status") == "signed-out"

    app.page.locator("#cloud-email").fill("trader@example.com")
    app.page.locator("#cloud-password").fill("hunter22")
    app.page.locator("#cloud-signin-btn").click()
    app.page.locator('#cloud-card[data-cloud-status="synced"]').wait_for(state="visible")
    assert "trader@example.com" in app.page.locator("#cloud-card").inner_text()
    assert wait_for(app, lambda: len(pushes) >= 1), "the merged state was not pushed"
    assert any("/auth/v1/token?grant_type=password" in u for _, u in calls)

    # New progress on this device is pushed after the debounce.
    app.tab("path")
    app.open_lesson("u1_l1")
    play(app, U1_L1_CORRECT)
    app.wait_modal("Lesson Complete!")
    assert wait_for(app, lambda: any("u1_l1" in json.dumps(p.get("state", {}).get("progression", {}).get("completedLessons", {}))
                                for p in pushes)), "lesson progress never reached the account"
    last = pushes[-1]["state"]
    assert last["progression"]["completedLessons"]["u1_l1"]["bestScore"] == 1
    assert last["profile"]["xp"] >= 20
    assert app.errors() == []


def test_boot_with_a_session_merges_the_account_save_into_the_device(app):
    saves = [cloud_state(xp=999, lessons={"u1_l2": {"bestScore": 1, "attempts": 1, "masteryTier": 3}},
                         badges=["first_lesson"])]
    pushes, calls = install_routes(app, saves=saves)
    app.goto()
    # Put a session in place as if this device had signed in before, then boot again.
    app.page.evaluate("""(session) => localStorage.setItem('ictlingo:v2:auth', JSON.stringify(session))""",
                      {**{k: SESSION[k] for k in ("access_token", "refresh_token", "user")},
                       "expires_at": 9_999_999_999_999})
    app.reload()
    app.wait_booted()
    assert wait_for(app, lambda: app.page.locator("#hud-xp").inner_text() == "999"), \
        f"cloud XP not applied (hud={app.page.locator('#hud-xp').inner_text()})"
    s = app.state()
    assert s["progression"]["completedLessons"]["u1_l2"]["bestScore"] == 1
    assert "first_lesson" in s["badges"]
    assert any(method == "GET" and "/rest/v1/saves" in url for method, url in calls)
    app.tab("badges")
    assert app.page.locator("#cloud-card").get_attribute("data-cloud-status") == "synced"
    assert app.errors() == []


def test_bad_password_shows_a_readable_error_and_stays_signed_out(app):
    install_routes(app, token_status=400,
                   token_body={"error_description": "Invalid login credentials"})
    app.goto()
    open_account(app)
    app.page.locator("#cloud-email").fill("trader@example.com")
    app.page.locator("#cloud-password").fill("wrong-password")
    app.page.locator("#cloud-signin-btn").click()
    app.page.locator("#cloud-status", has_text="Email or password is incorrect").wait_for(state="visible")
    assert app.page.locator("#cloud-card").get_attribute("data-cloud-status") == "signed-out"
    assert app.page.evaluate("localStorage.getItem('ictlingo:v2:auth')") is None
    # The browser logs the mocked 400 as a failed resource; the app itself must not error.
    assert [e for e in app.errors() if "Failed to load resource" not in e] == []


def test_sign_out_clears_the_token_and_keeps_progress(app):
    install_routes(app)
    app.goto()
    open_account(app)
    app.page.evaluate("""(session) => localStorage.setItem('ictlingo:v2:auth', JSON.stringify(session))""",
                      {**{k: SESSION[k] for k in ("access_token", "refresh_token", "user")},
                       "expires_at": 9_999_999_999_999})
    app.reload()
    app.wait_booted()
    app.tab("badges")
    app.page.locator('#cloud-card[data-cloud-status="synced"]').wait_for(state="visible")
    app.page.locator("#cloud-signout").click()
    app.page.locator('#cloud-card[data-cloud-status="signed-out"]').wait_for(state="visible")
    assert app.page.evaluate("localStorage.getItem('ictlingo:v2:auth')") is None
    # The learning path still works from the local state (nothing is wiped by signing out).
    app.tab("path")
    assert app.page.locator("[data-lesson-id]").count() == 24
    assert app.errors() == []


def test_create_account_with_confirmation_on_asks_for_the_email(app):
    install_routes(app)
    app.goto()
    open_account(app)
    app.page.locator("#cloud-email").fill("new@example.com")
    app.page.locator("#cloud-password").fill("secret123")
    app.page.locator("#cloud-signup-btn").click()
    app.page.locator('#cloud-card[data-cloud-status="confirm-email"]').wait_for(state="visible")
    assert "new@example.com" in app.page.locator("#cloud-card").inner_text()
    # no account row is created before the email is confirmed
    assert app.page.evaluate("localStorage.getItem('ictlingo:v2:auth')") is None
    assert app.errors() == []


def test_forgot_password_sends_a_reset_link_without_leaking_whether_the_account_exists(app):
    pushes, calls = install_routes(app)
    app.goto()
    open_account(app)
    app.page.locator("#cloud-email").fill("trader@example.com")
    app.page.locator("#cloud-forgot").click()
    app.page.locator("#cloud-status", has_text="reset link").wait_for(state="visible")
    assert any("/auth/v1/recover" in url for _, url in calls)
    assert app.page.locator("#cloud-card").get_attribute("data-cloud-status") == "signed-out"
    assert app.errors() == []


def test_resend_confirmation_is_offered_after_signup(app):
    pushes, calls = install_routes(app)
    app.goto()
    open_account(app)
    app.page.locator("#cloud-email").fill("new@example.com")
    app.page.locator("#cloud-password").fill("secret123")
    app.page.locator("#cloud-signup-btn").click()
    app.page.locator('#cloud-card[data-cloud-status="confirm-email"]').wait_for(state="visible")
    app.page.locator("#cloud-resend").click()
    app.page.locator("#cloud-status", has_text="sent again").wait_for(state="visible")
    assert any("/auth/v1/resend" in url for _, url in calls)
    assert app.errors() == []


def test_privacy_notice_is_readable_and_closes(app):
    app.goto()
    open_account(app)
    app.page.locator("#cloud-privacy").click()
    dialog = app.page.locator("#app-dialog")
    dialog.get_by_text("Privacy and your data").wait_for(state="visible")
    assert "localStorage" in dialog.inner_text()
    app.page.locator("#privacy-close").click()
    assert not dialog.is_visible()
    assert app.errors() == []


def test_delete_account_removes_the_cloud_account_and_signs_out(app):
    pushes, calls = install_routes(app)
    app.goto()
    open_account(app)
    app.page.evaluate("""(session) => localStorage.setItem('ictlingo:v2:auth', JSON.stringify(session))""",
                      {**{k: SESSION[k] for k in ("access_token", "refresh_token", "user")},
                       "expires_at": 9_999_999_999_999})
    app.reload()
    app.wait_booted()
    app.tab("badges")
    app.page.locator('#cloud-card[data-cloud-status="synced"]').wait_for(state="visible")
    app.page.locator("#cloud-delete").click()
    app.page.locator("#modal-delete-account").click()
    app.page.locator('#cloud-card[data-cloud-status="signed-out"]').wait_for(state="visible")
    assert any("/rest/v1/rpc/delete_my_account" in url for _, url in calls)
    assert app.page.evaluate("localStorage.getItem('ictlingo:v2:auth')") is None
    assert app.errors() == []


def test_recovery_link_opens_set_password_then_syncs(app):
    pushes, calls = install_routes(app)
    app.page.goto(f"{app.index}#access_token=rc-at&refresh_token=rc-rt&expires_in=3600&type=recovery")
    app.wait_booted()
    app.page.locator("#recovery-password").wait_for(state="visible")
    assert "access_token" not in app.page.url, "the recovery token must be removed from the URL"
    app.page.locator("#recovery-password").fill("new-secret")
    app.page.locator("#recovery-save").click()
    app.page.locator('#cloud-card[data-cloud-status="synced"]').wait_for(state="visible")
    assert any(method == "PUT" and url.endswith("/auth/v1/user") for method, url in calls)
    assert app.errors() == []
