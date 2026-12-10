// ICT Lingo boot (PLAN §3.1 main.js, P3-01).
//
//   1. load the content bundle through the content-loader interface (core/content.js)
//   2. build the shell: nav, HUD, <dialog> modal, live-region toasts (ui/shell.js)
//   3. mount the views (src/app/app.js) with the
//      store (core/store.js) created inside the legacy module from the same storage
//   4. start the hash router (core/router.js): #/learn #/vault #/lab #/detective #/profile
//      #/lesson/<id>; deep links and the back button go through the same onRoute path
// <html data-app-boot> becomes "done" once boot has run ("error" if content failed to load),
// which the E2E suite waits for.
import { loadContent } from './core/content.js';
import { createRouter } from './core/router.js';
import { createShell } from './ui/shell.js';

const root = document.documentElement;

// Frame-busting (the meta CSP cannot carry frame-ancestors). A hosting-level
// Content-Security-Policy / X-Frame-Options header is the proper control; see
// docs/RELEASE_CHECKLIST.md. This is a best-effort fallback for static hosts.
try {
  if (window.top !== window.self) window.top.location = window.self.location.href;
} catch {
  // Cross-origin top: the browser may refuse the navigation.
}

async function boot() {
  let content;
  try {
    content = await loadContent();
  } catch (err) {
    const main = document.getElementById('app-main');
    if (main) {
      main.textContent = `Could not load the lesson content (${err && err.message ? err.message : err}). ` +
        'Check your connection and reload the page.';
    }
    root.dataset.appBoot = 'error';
    throw err;
  }

  try {
    let router = null;
    const shell = createShell({ onNavigate: (name) => router && router.navigate({ name, params: {} }) });
    const { mountLegacyApp } = await import('./app/app.js');
    const views = mountLegacyApp({
      content,
      shell,
      navigate: (target, opts) => router.navigate(target, opts),
      leaveLessonRoute: () => {
        const cur = router.current();
        if (!cur || cur.name !== 'lesson') return;
        // Back to the entry that opened the lesson when it is ours; otherwise (deep link)
        // replace the lesson entry so Back does not reopen it.
        if (!router.silentBack()) router.navigate({ name: 'learn', params: {} }, { replace: true });
      },
    });
    router = createRouter({ onRoute: (route, info) => views.showRoute(route, info) });
    router.start();
    views.afterFirstRender();
  } finally {
    root.dataset.appBoot = 'done';
  }
}

boot();

// Offline + installable (P4-02). Under automation (navigator.webdriver) the worker is not
// registered automatically, so E2E tests never see a cache in front of the dev server; the
// offline test registers it explicitly.
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || navigator.webdriver) return;
  navigator.serviceWorker.register('sw.js').then((registration) => {
    const announce = (worker) => {
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          window.dispatchEvent(new CustomEvent('ictlingo:update-ready'));
        }
      });
    };
    if (registration.waiting) window.dispatchEvent(new CustomEvent('ictlingo:update-ready'));
    registration.addEventListener('updatefound', () => {
      if (registration.installing) announce(registration.installing);
    });
  }).catch(() => {
    // Offline support is an enhancement; the app works without it.
  });
}

if (document.readyState === 'complete') registerServiceWorker();
else window.addEventListener('load', registerServiceWorker);
