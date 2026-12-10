"""PWA: manifest/icons resolve and the service worker serves the app offline (PLAN P4)."""
import pytest


def test_manifest_icons_and_service_worker_resolve(app):
    app.goto()
    manifest = app.page.evaluate("""() => {
      const link = document.querySelector('link[rel="manifest"]');
      return link && { href: link.href };
    }""")
    assert manifest, "manifest link missing"
    assert app.page.request.get(manifest["href"]).status == 200
    icons = app.page.eval_on_selector_all("link[rel~='icon'], link[rel='apple-touch-icon']",
                                          "els => els.map(e => e.href)")
    assert icons and all(app.page.request.get(href).status == 200 for href in icons)
    assert app.page.request.get(f"{app.url}/sw.js").status == 200


def test_service_worker_serves_the_app_after_going_offline(app):
    app.goto()
    app.page.evaluate("""async () => {
      const registration = await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      return registration.scope;
    }""")
    app.page.wait_for_function("() => Boolean(navigator.serviceWorker.controller)", timeout=15000)

    app.page.context.set_offline(True)
    try:
        app.page.reload()
        app.wait_booted()
        assert app.page.locator("[data-lesson-id]").count() == 24
    finally:
        app.page.context.set_offline(False)
    assert app.errors() == []
