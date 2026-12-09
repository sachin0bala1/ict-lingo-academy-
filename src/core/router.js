// Hash router (PLAN P3-01, D4, §3.5): deep links never 404 on GitHub Pages.
//
// Routes
//   #/learn  #/vault  #/lab  #/detective  #/profile      the five tabs
//   #/lesson/<lessonId>                                  the lesson player over the path
// Anything else (empty hash, unknown path, malformed id) resolves to #/learn and the URL is
// corrected with history.replaceState, so a bad link never adds a history entry.
//
// parseHash / formatRoute are pure. createRouter binds them to a window-like object
// ({ location, history, addEventListener, removeEventListener }) so unit tests can pass a
// fake. Every navigation (link, navigate(), back/forward button) reaches onRoute once.

export const TAB_ROUTES = Object.freeze(['learn', 'vault', 'lab', 'detective', 'profile']);
export const DEFAULT_ROUTE = Object.freeze({ name: 'learn', params: Object.freeze({}) });
const LESSON_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function route(name, params = {}) {
  return Object.freeze({ name, params: Object.freeze({ ...params }) });
}

/** '#/lesson/u1_l1' -> { name: 'lesson', params: { id: 'u1_l1' } }; null when not a valid route. */
export function parseHash(hash) {
  let path = String(hash ?? '');
  if (path.startsWith('#')) path = path.slice(1);
  const query = path.indexOf('?');
  if (query >= 0) path = path.slice(0, query);
  if (!path.startsWith('/')) return null;
  const parts = path.slice(1).split('/').filter((p) => p !== '');
  if (parts.length === 1 && TAB_ROUTES.includes(parts[0])) return route(parts[0]);
  if (parts.length === 2 && parts[0] === 'lesson') {
    let id;
    try {
      id = decodeURIComponent(parts[1]);
    } catch {
      return null;
    }
    return LESSON_ID_RE.test(id) ? route('lesson', { id }) : null;
  }
  return null;
}

/** { name: 'lesson', params: { id } } -> '#/lesson/<id>' */
export function formatRoute(r) {
  const name = typeof r === 'string' ? r : r && r.name;
  if (name === 'lesson') {
    const id = r.params && r.params.id;
    if (!LESSON_ID_RE.test(String(id))) throw new RangeError(`invalid lesson id: ${id}`);
    return `#/lesson/${encodeURIComponent(id)}`;
  }
  if (!TAB_ROUTES.includes(name)) throw new RangeError(`unknown route: ${name}`);
  return `#/${name}`;
}

export function sameRoute(a, b) {
  if (!a || !b || a.name !== b.name) return false;
  const ka = Object.keys(a.params || {});
  const kb = Object.keys(b.params || {});
  return ka.length === kb.length && ka.every((k) => a.params[k] === b.params[k]);
}

/**
 * @param {object} opts
 * @param {Window} [opts.win]      window-like object (default: globalThis)
 * @param {(route, info) => void} opts.onRoute
 *        info = { previous, source: 'start'|'navigate'|'popstate'|'redirect' }
 * @param {number} [opts.backTimeoutMs]  how long silentBack() waits for the browser
 */
export function createRouter({ win = globalThis, onRoute, backTimeoutMs = 600 }) {
  if (typeof onRoute !== 'function') throw new TypeError('createRouter needs onRoute');
  let current = null;
  let started = false;
  // How many entries this app pushed on top of the entry it booted on. Lets the lesson
  // player go "back" only when the previous entry is ours (otherwise back would leave the app).
  let depth = 0;
  // silentBack(): the app already shows the result (e.g. the lesson player closed at once),
  // so the history traversal that follows must not be delivered to onRoute again. history.back()
  // is asynchronous; navigate() calls made before it lands are queued, so a quick click cannot
  // interleave with the traversal.
  let expectingBack = false;
  let backTimer = null;
  const queue = [];

  function urlFor(hash) {
    const { pathname = '', search = '' } = win.location;
    return `${pathname}${search}${hash}`;
  }

  function readDepth() {
    const st = win.history.state;
    depth = st && Number.isInteger(st.ictlingoDepth) ? st.ictlingoDepth : 0;
  }

  function resolve(source, { silent = false } = {}) {
    const parsed = parseHash(win.location.hash);
    const next = parsed || DEFAULT_ROUTE;
    if (!parsed) {
      // Correct the address bar without a new history entry.
      win.history.replaceState(win.history.state, '', urlFor(formatRoute(next)));
      if (source !== 'start') source = 'redirect';
    }
    const previous = current;
    current = next;
    if (!silent) onRoute(next, { previous, source });
  }

  function flushQueue() {
    expectingBack = false;
    if (backTimer !== null) {
      clearTimeout(backTimer);
      backTimer = null;
    }
    while (queue.length) {
      const [target, opts] = queue.shift();
      doNavigate(target, opts);
    }
  }

  // Back/forward and typed/linked hash changes. Browsers fire popstate and hashchange for the
  // same traversal, so a change that resolves to the current route and URL is ignored.
  function onHistoryChange() {
    const parsed = parseHash(win.location.hash);
    if (expectingBack) {
      readDepth();
      resolve('popstate', { silent: true });
      flushQueue();
      return;
    }
    if (parsed && sameRoute(parsed, current)) return;
    readDepth();
    resolve('popstate');
  }

  function doNavigate(target, { replace = false, force = false } = {}) {
    const r = typeof target === 'string' ? (parseHash(target) || DEFAULT_ROUTE) : target;
    const hash = formatRoute(r);
    if (!force && sameRoute(r, current) && win.location.hash === hash) return false;
    if (replace) {
      win.history.replaceState({ ictlingoDepth: depth }, '', urlFor(hash));
      resolve('navigate');
      return true;
    }
    depth += 1;
    // pushState does not fire hashchange, so resolve directly (synchronous, testable).
    win.history.pushState({ ictlingoDepth: depth }, '', urlFor(hash));
    resolve('navigate');
    return true;
  }

  return {
    start() {
      if (started) return;
      started = true;
      win.addEventListener('popstate', onHistoryChange);
      win.addEventListener('hashchange', onHistoryChange);
      readDepth();
      resolve('start');
    },
    stop() {
      win.removeEventListener('popstate', onHistoryChange);
      win.removeEventListener('hashchange', onHistoryChange);
      started = false;
    },
    current() {
      return current;
    },
    /** True when history.back() stays inside the app. */
    canGoBack() {
      return depth > 0;
    },
    /**
     * history.back() whose result the app has already rendered: the traversal updates the
     * router's current route without calling onRoute.
     */
    silentBack() {
      if (depth <= 0 || expectingBack) return false;
      expectingBack = true;
      backTimer = setTimeout(flushQueue, backTimeoutMs);   // the browser never answered
      win.history.back();
      return true;
    },
    /**
     * Go to a route. replace: no new history entry. Navigating to the current route is a no-op
     * (no duplicate entries), unless force is set. Returns false when nothing changed.
     */
    navigate(target, opts = {}) {
      if (expectingBack) {
        queue.push([target, opts]);
        return true;
      }
      return doNavigate(target, opts);
    },
  };
}
