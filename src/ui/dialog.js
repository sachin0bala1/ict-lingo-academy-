// Modal dialogs on the native <dialog> element (PLAN P3-05, CA-M10).
//
//   const modal = createModalDialog({ dialog, body, onChange });
//   modal.open(html`<h3>Title</h3> ... <button data-dialog-dismiss>Close</button>`);
//   modal.close();
//
// * showModal() gives the browser's own focus trap: everything outside the dialog is inert
//   and Tab cycles inside it. Focus moves to the element marked data-autofocus (else the
//   first control) on open and returns to the element that had it before, if that element
//   still exists, is visible and is not inert; otherwise to fallbackFocus() (never <body>).
// * The dialog is named by the first heading inside it (aria-labelledby).
// * Escape (and the Android back gesture, which the browser turns into a "cancel") never
//   just hides the dialog: that could leave a half-finished flow behind it. It clicks the
//   button marked data-dialog-dismiss, so the same code runs as for a mouse click. A dialog
//   without such a button ignores Escape (the first-run honesty notice must be acknowledged).
// * open() while a dialog is open replaces its content (one modal at a time, as before).
// Content must be html``/raw() (core/dom.js setHtml), so it is escaped by default.
import { setHtml } from '../core/dom.js';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
export const DISMISS_SELECTOR = '[data-dialog-dismiss]';

export function createModalDialog({ dialog, body, onChange = () => {}, fallbackFocus = () => null }) {
  if (!dialog || typeof dialog.showModal !== 'function') throw new TypeError('createModalDialog needs a <dialog> element');
  let returnFocus = null;
  // What the app wants. The 'close' event is dispatched asynchronously, so it cannot tell an
  // app close from a browser force-close by itself.
  let wantOpen = false;
  let options = {};

  function dismissButton() {
    return body.querySelector(DISMISS_SELECTOR);
  }

  function requestDismiss() {
    const btn = dismissButton();
    if (btn && !btn.disabled) btn.click();
  }

  function labelFromHeading() {
    const heading = body.querySelector('h1, h2, h3, h4');
    if (heading) {
      if (!heading.id) heading.id = 'app-dialog-title';
      dialog.setAttribute('aria-labelledby', heading.id);
    } else {
      dialog.removeAttribute('aria-labelledby');
    }
  }

  // Escape: handled on keydown so the browser never starts its own close request.
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) requestDismiss();
  });
  // Close requests that do not come from a key (Android back gesture, CloseWatcher).
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    requestDismiss();
  });
  // The browser may still force-close a dialog (a second close request without user
  // activation). Keep the app consistent: run the dismiss action, or reopen if there is none.
  dialog.addEventListener('close', () => {
    if (!wantOpen || dialog.open) return;
    if (dismissButton()) {
      requestDismiss();                      // normally calls close() -> wantOpen = false
      if (wantOpen) {
        wantOpen = false;
        finishClose();
      }
    } else {
      dialog.showModal();
      onChange(true);
    }
  });

  function finishClose() {
    options = {};
    onChange(false);
    const back = returnFocus;
    returnFocus = null;
    const usable = (el) => el && el.isConnected && typeof el.focus === 'function' && !el.closest('[inert]') &&
      el !== el.ownerDocument.body && el.getClientRects().length > 0;
    const target = usable(back) ? back : fallbackFocus();
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  return {
    element: dialog,
    isOpen() {
      return dialog.open;
    },
    /** Options of the open dialog ({ persistent }: kept open across route changes). */
    options() {
      return options;
    },
    open(content, opts = {}) {
      const wasOpen = dialog.open;
      if (!wasOpen) returnFocus = document.activeElement;
      wantOpen = true;
      options = { ...opts };
      setHtml(body, content);
      labelFromHeading();
      if (!wasOpen) dialog.showModal();
      onChange(true);
      const first = body.querySelector('[data-autofocus]') || body.querySelector(FOCUSABLE);
      if (first) first.focus({ preventScroll: true });
      // Long content (the honesty notice) starts at its top, even though focus is on a
      // button further down.
      dialog.scrollTop = 0;
      return dialog;
    },
    close() {
      if (!wantOpen && !dialog.open) return;
      wantOpen = false;
      if (dialog.open) dialog.close();
      finishClose();
    },
  };
}
