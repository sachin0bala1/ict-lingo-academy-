// P3-05: ui/dialog.js (native <dialog> modal) and ui/toast.js (live-region toasts).
import { test, assert } from './harness.js';
import { html } from '../../src/core/dom.js';
import { DISMISS_SELECTOR, createModalDialog } from '../../src/ui/dialog.js';
import { MAX_TOASTS, TOAST_DURATION_MS, createToaster } from '../../src/ui/toast.js';

function fixture() {
  const root = document.createElement('div');
  const opener = document.createElement('button');
  opener.textContent = 'open';
  const dialog = document.createElement('dialog');
  const body = document.createElement('div');
  dialog.appendChild(body);
  root.append(opener, dialog);
  document.body.appendChild(root);
  const changes = [];
  const fallback = document.createElement('button');
  root.appendChild(fallback);
  const modal = createModalDialog({ dialog, body, onChange: (open) => changes.push(open), fallbackFocus: () => fallback });
  return { root, opener, dialog, body, modal, changes, fallback, cleanup: () => { modal.close(); root.remove(); } };
}

const esc = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('open(): showModal, named by its heading, focus on the first control (or data-autofocus)', () => {
  const f = fixture();
  try {
    f.opener.focus();
    f.modal.open(html`<h3>Title &amp; more</h3><p>x</p><button id="b1">One</button><button id="b2">Two</button>`);
    assert.ok(f.dialog.open && f.modal.isOpen());
    assert.eq(f.dialog.getAttribute('aria-labelledby'), 'app-dialog-title');
    assert.eq(document.getElementById('app-dialog-title').textContent, 'Title & more');
    assert.eq(document.activeElement.id, 'b1');
    f.modal.open(html`<h3 id="t2" tabindex="-1" data-autofocus>T</h3><button>Go</button>`);
    assert.eq(document.activeElement.id, 't2', 'replaced content, data-autofocus wins');
    assert.eq(f.dialog.getAttribute('aria-labelledby'), 't2');
    assert.deepEq(f.changes, [true, true]);
  } finally { f.cleanup(); }
});

test('close(): focus returns to the opener; onChange(false) runs once', async () => {
  const f = fixture();
  try {
    f.opener.focus();
    f.modal.open(html`<h3>T</h3><button>OK</button>`);
    f.modal.close();
    assert.ok(!f.dialog.open);
    assert.eq(document.activeElement, f.opener);
    await tick(10);                        // the async 'close' event must not reopen it
    assert.ok(!f.dialog.open);
    assert.deepEq(f.changes, [true, false]);
    f.modal.close();                       // idempotent
    assert.deepEq(f.changes, [true, false]);
  } finally { f.cleanup(); }
});

test('focus falls back (never <body>) when the opener is gone', () => {
  const f = fixture();
  try {
    f.opener.focus();
    f.modal.open(html`<h3>T</h3><button>OK</button>`);
    f.opener.remove();
    f.modal.close();
    assert.eq(document.activeElement, f.fallback);
  } finally { f.cleanup(); }
});

test('Escape clicks the data-dialog-dismiss button (same code path as a mouse click)', () => {
  const f = fixture();
  try {
    let clicks = 0;
    f.modal.open(html`<h3>T</h3><button id="go">Go</button><button id="bye" data-dialog-dismiss>Back</button>`);
    assert.ok(f.body.querySelector(DISMISS_SELECTOR));
    document.getElementById('bye').onclick = () => { clicks += 1; f.modal.close(); };
    esc(f.dialog);
    assert.eq(clicks, 1);
    assert.ok(!f.dialog.open);
  } finally { f.cleanup(); }
});

test('Escape is ignored by a dialog without a dismiss button (acknowledgement required)', async () => {
  const f = fixture();
  try {
    f.modal.open(html`<h3>Notice</h3><button>I understand</button>`, { persistent: true });
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    f.dialog.dispatchEvent(ev);
    assert.ok(ev.defaultPrevented, 'browser close request suppressed');
    assert.ok(f.dialog.open);
    assert.eq(f.modal.options().persistent, true);
    // a cancel event (Android back gesture) is refused too
    const cancel = new Event('cancel', { cancelable: true });
    f.dialog.dispatchEvent(cancel);
    assert.ok(cancel.defaultPrevented);
    // a forced close by the browser reopens it
    f.dialog.close();
    for (let i = 0; i < 50 && !f.dialog.open; i++) await tick(10);
    assert.ok(f.dialog.open, 'reopened after a forced close');
  } finally { f.cleanup(); }
});

test('open() refuses plain strings (escape-by-default content)', () => {
  const f = fixture();
  try {
    assert.throws(() => f.modal.open('<img src=x onerror=1>'), TypeError);
    assert.throws(() => createModalDialog({ dialog: document.createElement('div'), body: f.body }), TypeError);
  } finally { f.cleanup(); }
});

test('toasts: text only, tone classes, oldest dropped beyond the limit, removed after their time', async () => {
  const host = document.createElement('div');
  host.setAttribute('role', 'status');
  document.body.appendChild(host);
  try {
    const t = createToaster({ container: host, durationMs: 30 });
    const el = t.show('<b>hi</b>', 'error');
    assert.eq(el.textContent, '<b>hi</b>');
    assert.eq(el.querySelector('b'), null);
    assert.eq(el.dataset.tone, 'error');
    assert.ok(el.classList.contains('text-rose-200'));
    assert.eq(t.show('x', 'nonsense').dataset.tone, 'info');
    for (let i = 0; i < 5; i += 1) t.show(`n${i}`);
    assert.eq(host.children.length, MAX_TOASTS);
    assert.eq(host.lastElementChild.textContent, 'n4');
    await tick(80);
    assert.eq(host.children.length, 0);
    assert.ok(TOAST_DURATION_MS.error > TOAST_DURATION_MS.info);
  } finally { host.remove(); }
});

test('toasts: moveInto() re-parents the live region and puts it back in place', () => {
  const home = document.createElement('div');
  const before = document.createElement('span');
  const container = document.createElement('div');
  const after = document.createElement('span');
  home.append(before, container, after);
  const dlg = document.createElement('div');
  document.body.append(home, dlg);
  try {
    const t = createToaster({ container });
    t.moveInto(dlg);
    assert.eq(container.parentNode, dlg);
    t.moveInto(null);
    assert.eq(container.parentNode, home);
    assert.eq(container.nextSibling, after);
  } finally { home.remove(); dlg.remove(); }
});
