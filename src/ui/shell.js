// App shell (PLAN P3-01 / P3-05 / P3-06): navigation, HUD, modal dialog, toasts and the
// "everything behind is inert" rule. Views (src/app/app.js) render into #app-main.
//
// Layout (index.html): below Tailwind's `sm` breakpoint the five tabs are a bottom tab bar
// (fixed, safe-area aware) and the HUD is compact; from `sm` up the tabs sit in the header.
// The same <nav> element is used at every size, so ids stay unique.
import { createModalDialog } from './dialog.js';
import { createToaster } from './toast.js';

// Route name -> nav button id (ids kept from the legacy markup; tests and docs use them).
export const NAV_IDS = Object.freeze({
  learn: 'nav-path',
  vault: 'nav-vault',
  lab: 'nav-lab',
  detective: 'nav-detective',
  profile: 'nav-badges',
});
// Which tab is highlighted for a route (the lesson player sits on top of Learn).
export function navRouteFor(routeName) {
  return routeName === 'lesson' ? 'learn' : routeName;
}

// Screen names for document.title and the visually hidden page heading.
export const ROUTE_LABELS = Object.freeze({
  learn: 'Learn',
  vault: 'ICT Vault',
  lab: 'Validation Lab',
  detective: 'Chart Detective',
  profile: 'Profile',
  lesson: 'Lesson',
});
export const APP_NAME = 'ICT Lingo';

// Complete literal class strings (Tailwind scans this file).
const NAV_ACTIVE = ['bg-emerald-500/20', 'text-emerald-300', 'border-emerald-500/40'];
const NAV_INACTIVE = ['text-gray-400', 'hover:text-white', 'border-transparent'];

export function createShell({ doc = document, onNavigate }) {
  const $ = (id) => doc.getElementById(id);
  const hud = $('top-hud');
  const main = $('app-main');
  const footer = $('site-footer');
  const overlay = $('lesson-overlay');
  const dialogEl = $('app-dialog');
  const toasts = createToaster({ container: $('toast-container') });

  let lessonOpen = false;

  // While the lesson player or a dialog is open, everything behind it is inert: it cannot be
  // focused, clicked or reached by a screen reader (CA-B2a, CA-M10). The <dialog> does this
  // natively; the explicit flags also cover the lesson overlay (a fixed full-screen panel).
  function syncInert() {
    const modal = dialogEl.open;
    const behind = modal || lessonOpen;
    hud.inert = behind;
    main.inert = behind;
    if (footer) footer.inert = behind;
    overlay.inert = modal;
    doc.documentElement.classList.toggle('overlay-open', behind);
  }

  // Where focus goes when the element that opened a dialog is gone (ux_spec focus_return):
  // the lesson stage, then the active tab, then the main region. Never <body>.
  function fallbackFocus() {
    if (lessonOpen) return $('lesson-stage');
    const tab = doc.querySelector('#main-nav [aria-current="page"]');
    if (tab && tab.getClientRects().length > 0) return tab;
    return main;
  }

  const modal = createModalDialog({
    dialog: dialogEl,
    body: $('modal-card'),
    fallbackFocus,
    onChange(open) {
      toasts.moveInto(open ? dialogEl : null);
      syncInert();
    },
  });

  // Lesson footer height -> --lesson-footer-h (toasts float above it; tests read it).
  const lessonFooter = $('lesson-footer');
  function writeFooterHeight() {
    if (!lessonFooter) return;
    const h = `${Math.round(lessonFooter.getBoundingClientRect().height)}px`;
    overlay.style.setProperty('--lesson-footer-h', h);
    doc.documentElement.style.setProperty('--lesson-footer-h', h);
  }
  if (lessonFooter && typeof ResizeObserver === 'function') {
    new ResizeObserver(writeFooterHeight).observe(lessonFooter);
  }

  // Visual viewport -> --vvh / --vv-top on the lesson player, so its footer stays above an
  // on-screen keyboard where the browser ignores interactive-widget (iOS Safari). Only at
  // zoom 1: under pinch zoom the player keeps its normal size, so zooming still enlarges it.
  const vv = doc.defaultView && doc.defaultView.visualViewport;
  function writeVisualViewport() {
    if (!vv) return;
    if (Math.abs(vv.scale - 1) < 0.01) {
      overlay.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      overlay.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
      overlay.classList.add('has-vvh');
    } else {
      overlay.classList.remove('has-vvh');
    }
  }
  if (vv) {
    vv.addEventListener('resize', writeVisualViewport);
    vv.addEventListener('scroll', writeVisualViewport);
    writeVisualViewport();
  }

  for (const [route, id] of Object.entries(NAV_IDS)) {
    const btn = $(id);
    if (btn && onNavigate) btn.addEventListener('click', () => onNavigate(route));
  }

  return {
    toasts,
    modal,
    syncInert,
    /** Highlight the tab for a route; aria-current="page" marks it for assistive technology. */
    setActiveNav(routeName) {
      const active = navRouteFor(routeName);
      const label = ROUTE_LABELS[routeName] || ROUTE_LABELS.learn;
      doc.title = `${label} · ${APP_NAME}`;
      const heading = $('view-heading');
      if (heading) heading.textContent = `${APP_NAME}: ${label}`;
      for (const [route, id] of Object.entries(NAV_IDS)) {
        const btn = $(id);
        if (!btn) continue;
        const on = route === active;
        btn.classList.remove(...(on ? NAV_INACTIVE : NAV_ACTIVE));
        btn.classList.add(...(on ? NAV_ACTIVE : NAV_INACTIVE));
        if (on) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      }
    },
    /** HUD numbers. Values are rendered as text. */
    renderHud({ streak, xp, hearts, soundEnabled }) {
      $('hud-streak').textContent = String(streak);
      $('hud-xp').textContent = String(xp);
      $('hud-hearts').textContent = String(hearts);
      const soundBtn = $('sound-toggle-btn');
      if (soundBtn) {
        soundBtn.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
        const icon = soundBtn.querySelector('[data-sound-icon]');
        if (icon) icon.textContent = soundEnabled ? '🔊' : '🔇';
      }
    },
    setFooterText(text) {
      if (footer) footer.textContent = String(text ?? '');
    },
    showLessonOverlay() {
      lessonOpen = true;
      overlay.classList.remove('hidden');
      doc.documentElement.classList.add('lesson-open');
      writeVisualViewport();
      writeFooterHeight();
      syncInert();
    },
    hideLessonOverlay() {
      lessonOpen = false;
      overlay.classList.add('hidden');
      doc.documentElement.classList.remove('lesson-open');
      syncInert();
    },
    fallbackFocus,
    isLessonOverlayOpen() {
      return lessonOpen;
    },
  };
}
