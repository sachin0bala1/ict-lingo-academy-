// P3-01: core/router.js (hash routes, deep links, Back/Forward, silent back for the lesson player).
import { test, assert } from './harness.js';
import { DEFAULT_ROUTE, TAB_ROUTES, createRouter, formatRoute, parseHash, sameRoute } from '../../src/core/router.js';

// A window-like object with an in-memory history. back() lands asynchronously and fires
// popstate and then hashchange, the way Chromium does for a fragment change.
function fakeWindow(initialHash = '') {
  const listeners = {};
  const entries = [{ url: `/index.html${initialHash}`, state: null }];
  let idx = 0;
  const fire = (type) => (listeners[type] || []).slice().forEach((fn) => fn({ type }));
  const win = {
    entries,
    get index() { return idx; },
    location: {
      pathname: '/index.html',
      search: '',
      get hash() {
        const url = entries[idx].url;
        const i = url.indexOf('#');
        return i < 0 ? '' : url.slice(i);
      },
    },
    history: {
      get state() { return entries[idx].state; },
      pushState(state, _title, url) { entries.splice(idx + 1); entries.push({ url, state }); idx += 1; },
      replaceState(state, _title, url) { entries[idx] = { url, state }; },
      back() {
        if (idx === 0) return;
        idx -= 1;
        setTimeout(() => { fire('popstate'); fire('hashchange'); }, 0);
      },
    },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    // the user types/clicks a new #hash
    userSetsHash(hash) {
      entries.splice(idx + 1);
      entries.push({ url: `/index.html${hash}`, state: null });
      idx += 1;
      fire('popstate');
      fire('hashchange');
    },
  };
  return win;
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function recorder() {
  const calls = [];
  const onRoute = (route, info) => calls.push({ name: route.name, params: { ...route.params }, source: info.source, prev: info.previous && info.previous.name });
  return { calls, onRoute };
}

test('parseHash: the five tabs and lesson deep links', () => {
  for (const tab of TAB_ROUTES) assert.deepEq(parseHash(`#/${tab}`), { name: tab, params: {} });
  assert.deepEq(parseHash('#/lesson/u1_l1'), { name: 'lesson', params: { id: 'u1_l1' } });
  assert.deepEq(parseHash('#/learn/'), { name: 'learn', params: {} }, 'trailing slash');
  assert.deepEq(parseHash('#/vault?ref=x'), { name: 'vault', params: {} }, 'query ignored');
});

test('parseHash: empty, unknown and malformed hashes are not routes', () => {
  for (const h of ['', '#', '#/', 'learn', '#learn', '#/nope', '#/lesson', '#/lesson/', '#/lesson/a b',
    '#/lesson/%3Cimg%20src%3Dx%3E', '#/lesson/%E0%A4%A', '#/lesson/u1_l1/extra', '#/__proto__', null, undefined]) {
    assert.eq(parseHash(h), null, String(h));
  }
});

test('formatRoute round-trips and refuses unknown routes and bad ids', () => {
  for (const tab of TAB_ROUTES) assert.deepEq(parseHash(formatRoute({ name: tab })), { name: tab, params: {} });
  assert.eq(formatRoute({ name: 'lesson', params: { id: 'u4_b1' } }), '#/lesson/u4_b1');
  assert.eq(formatRoute('profile'), '#/profile');
  assert.throws(() => formatRoute({ name: 'admin' }), RangeError);
  assert.throws(() => formatRoute({ name: 'lesson', params: { id: '<x>' } }), RangeError);
  assert.ok(sameRoute(parseHash('#/lesson/a'), { name: 'lesson', params: { id: 'a' } }));
  assert.ok(!sameRoute(parseHash('#/lesson/a'), { name: 'lesson', params: { id: 'b' } }));
  assert.ok(Object.isFrozen(DEFAULT_ROUTE) && DEFAULT_ROUTE.name === 'learn');
});

test('start: an empty hash becomes #/learn without a new history entry', () => {
  const win = fakeWindow('');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  assert.deepEq(r.calls, [{ name: 'learn', params: {}, source: 'start', prev: null }]);
  assert.eq(win.location.hash, '#/learn');
  assert.eq(win.entries.length, 1);
  assert.eq(router.canGoBack(), false);
});

test('start: a deep link opens its route (lesson id passed through)', () => {
  const win = fakeWindow('#/lesson/u2_l3');
  const r = recorder();
  createRouter({ win, onRoute: r.onRoute }).start();
  assert.deepEq(r.calls[0], { name: 'lesson', params: { id: 'u2_l3' }, source: 'start', prev: null });
});

test('navigate pushes one entry, resolves synchronously, and ignores the current route', () => {
  const win = fakeWindow('#/learn');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  assert.eq(router.navigate({ name: 'vault', params: {} }), true);
  assert.eq(win.location.hash, '#/vault');
  assert.eq(win.entries.length, 2);
  assert.eq(r.calls[1].name, 'vault');
  assert.eq(r.calls[1].source, 'navigate');
  assert.eq(router.navigate({ name: 'vault', params: {} }), false, 'same route is a no-op');
  assert.eq(win.entries.length, 2);
  assert.eq(router.canGoBack(), true);
  router.navigate('#/lab', { replace: true });
  assert.eq(win.entries.length, 2, 'replace adds no entry');
  assert.eq(router.current().name, 'lab');
});

test('Back button: popstate + hashchange for one traversal reach onRoute once', async () => {
  const win = fakeWindow('#/learn');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  router.navigate({ name: 'lesson', params: { id: 'u1_l1' } });
  win.history.back();
  await tick();
  assert.eq(r.calls.length, 3);
  assert.deepEq(r.calls[2], { name: 'learn', params: {}, source: 'popstate', prev: 'lesson' });
  assert.eq(router.canGoBack(), false, 'depth read back from history.state');
});

test('a typed unknown hash is corrected to #/learn in place (source "redirect")', () => {
  const win = fakeWindow('#/vault');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  win.userSetsHash('#/does-not-exist');
  const n = win.entries.length;
  assert.eq(r.calls.length, 2);
  assert.eq(r.calls[1].name, 'learn');
  assert.eq(r.calls[1].source, 'redirect');
  assert.eq(win.location.hash, '#/learn');
  assert.eq(win.entries.length, n, 'corrected with replaceState');
});

test('silentBack: the traversal updates the route without calling onRoute', async () => {
  const win = fakeWindow('#/learn');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  router.navigate({ name: 'lesson', params: { id: 'u1_l1' } });
  assert.eq(router.silentBack(), true);
  await tick();
  assert.eq(r.calls.length, 2, 'no onRoute for the silent traversal');
  assert.eq(router.current().name, 'learn');
  assert.eq(win.location.hash, '#/learn');
});

test('silentBack: navigate() during the traversal is queued, then applied in order', async () => {
  const win = fakeWindow('#/learn');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  router.navigate({ name: 'lesson', params: { id: 'u1_l1' } });
  router.silentBack();
  router.navigate({ name: 'lesson', params: { id: 'u1_l1' } });   // "Try again" right away
  assert.eq(r.calls.length, 2, 'not yet');
  await tick();
  assert.eq(r.calls.length, 3);
  assert.deepEq(r.calls[2], { name: 'lesson', params: { id: 'u1_l1' }, source: 'navigate', prev: 'learn' });
  assert.eq(win.location.hash, '#/lesson/u1_l1');
});

test('silentBack refuses to leave the app (depth 0) and recovers if the browser never answers', async () => {
  const win = fakeWindow('#/lesson/u1_l1');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute, backTimeoutMs: 20 });
  router.start();
  assert.eq(router.silentBack(), false, 'deep link: nothing of ours to go back to');

  const win2 = fakeWindow('#/learn');
  win2.history.back = () => {};          // a browser that drops the traversal
  const r2 = recorder();
  const router2 = createRouter({ win: win2, onRoute: r2.onRoute, backTimeoutMs: 20 });
  router2.start();
  router2.navigate({ name: 'vault', params: {} });
  assert.eq(router2.silentBack(), true);
  router2.navigate({ name: 'lab', params: {} });
  await tick(60);
  assert.eq(router2.current().name, 'lab', 'queued navigation flushed by the timeout');
});

test('stop() removes the listeners', () => {
  const win = fakeWindow('#/learn');
  const r = recorder();
  const router = createRouter({ win, onRoute: r.onRoute });
  router.start();
  router.stop();
  win.userSetsHash('#/vault');
  assert.eq(r.calls.length, 1);
  assert.throws(() => createRouter({ win }), TypeError);
});
