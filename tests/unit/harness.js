// Minimal browser unit-test harness for ICT Lingo (no Node, no installs).
//
// Test files are ES modules that import { test, assert } from this file:
//
//   import { test, assert } from './harness.js';
//   import { nextStreak } from '../../src/gamification/streak.js';
//   test('streak +1 day', () => assert.eq(nextStreak('2026-03-07', '2026-03-08', 4), 5));
//   test('async works too', async () => { ... });
//
// tests/unit/index.html imports every test file, then calls run(). The result is
// written to <pre id="out"> (first line "ALL PASS n/n" or "FAILED k/n") and to
// window.__TEST_RESULTS__, which tests/run_unit.py reads in headless Edge.
// Zero tests counts as a failure, so a broken page can never look green.

const registry = [];
let currentFile = '(inline)';
const uncaught = [];

export const DEFAULT_TIMEOUT_MS = 5000;

export function test(name, fn, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof fn !== 'function') throw new TypeError(`test "${name}" needs a function`);
  registry.push({ file: currentFile, name: String(name), fn, timeout });
}

// ------------------------------------------------------------------ assertions
export class AssertionError extends Error {
  constructor(message) { super(message); this.name = 'AssertionError'; }
}

function show(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' && Object.is(v, -0)) return '-0';
  if (typeof v === 'bigint') return `${v}n`;
  if (v === undefined) return 'undefined';
  if (typeof v === 'function') return `[Function ${v.name || 'anonymous'}]`;
  try {
    const s = JSON.stringify(v, (k, x) => (x === undefined ? '__undefined__' : x));
    return s === undefined ? String(v) : s;
  } catch { return String(v); }
}

function deepEqual(a, b, seen = new Map()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (a instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp) return String(a) === String(b);
  if (a instanceof Map || a instanceof Set) {
    if (a.size !== b.size) return false;
    const ea = [...a.entries()], eb = [...b.entries()];
    return ea.every((x, i) => deepEqual(x, eb[i], seen));
  }
  const ka = Reflect.ownKeys(a), kb = Reflect.ownKeys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k], seen));
}

export const assert = {
  ok(value, msg = 'expected a truthy value') {
    if (!value) throw new AssertionError(`${msg} (got ${show(value)})`);
  },
  eq(actual, expected, msg = '') {
    if (!Object.is(actual, expected)) {
      throw new AssertionError(`${msg ? msg + ': ' : ''}expected ${show(expected)}, got ${show(actual)}`);
    }
  },
  notEq(actual, unexpected, msg = '') {
    if (Object.is(actual, unexpected)) throw new AssertionError(`${msg ? msg + ': ' : ''}did not expect ${show(actual)}`);
  },
  deepEq(actual, expected, msg = '') {
    if (!deepEqual(actual, expected)) {
      throw new AssertionError(`${msg ? msg + ': ' : ''}expected ${show(expected)}, got ${show(actual)}`);
    }
  },
  close(actual, expected, eps = 1e-9, msg = '') {
    if (!(Math.abs(actual - expected) <= eps)) {
      throw new AssertionError(`${msg ? msg + ': ' : ''}expected ${expected} +/- ${eps}, got ${show(actual)}`);
    }
  },
  throws(fn, match, msg = 'expected function to throw') {
    try { fn(); } catch (e) { checkMatch(e, match); return e; }
    throw new AssertionError(msg);
  },
  async rejects(fnOrPromise, match, msg = 'expected promise to reject') {
    try { await (typeof fnOrPromise === 'function' ? fnOrPromise() : fnOrPromise); } catch (e) { checkMatch(e, match); return e; }
    throw new AssertionError(msg);
  },
  fail(msg = 'failed') { throw new AssertionError(msg); },
};

function checkMatch(err, match) {
  if (match === undefined) return;
  const text = String(err && err.message !== undefined ? err.message : err);
  const ok = match instanceof RegExp ? match.test(text)
    : typeof match === 'function' ? err instanceof match
    : text.includes(String(match));
  if (!ok) throw new AssertionError(`thrown error ${show(text)} does not match ${String(match)}`);
}

// ------------------------------------------------------------------ runner
function withTimeout(promise, ms, label) {
  let timer;
  const t = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timed out after ${ms} ms: ${label}`)), ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}

function errText(e) {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

/**
 * Import each file (path relative to tests/unit/) and run every registered test.
 * @param {string[]} files
 * @param {{out?: HTMLElement}} [opts]
 */
export async function run(files, { out = document.getElementById('out') } = {}) {
  window.__TEST_RESULTS__ = { done: false };
  window.addEventListener('error', (ev) => uncaught.push(ev.message || String(ev.error)));
  window.addEventListener('unhandledrejection', (ev) => uncaught.push(`unhandled rejection: ${errText(ev.reason)}`));

  const results = [];
  for (const file of files) {
    currentFile = file;
    const before = registry.length;
    try {
      await import(new URL(file, import.meta.url).href);
    } catch (e) {
      results.push({ file, name: '(import)', ok: false, error: `IMPORT FAILED: ${errText(e)}` });
      continue;
    }
    if (registry.length === before) {
      results.push({ file, name: '(no tests)', ok: false, error: 'file registered no tests' });
    }
  }
  currentFile = '(inline)';

  for (const t of registry) {
    const started = performance.now();
    try {
      await withTimeout(Promise.resolve().then(t.fn), t.timeout, t.name);
      results.push({ file: t.file, name: t.name, ok: true, ms: performance.now() - started });
    } catch (e) {
      results.push({ file: t.file, name: t.name, ok: false, error: errText(e), ms: performance.now() - started });
    }
  }
  for (const msg of uncaught) results.push({ file: '(page)', name: '(uncaught)', ok: false, error: msg });

  const total = results.length;
  const failed = results.filter((r) => !r.ok);
  const passed = total - failed.length;
  const allPass = total > 0 && failed.length === 0 && registry.length > 0;
  const summary = allPass ? `ALL PASS ${passed}/${total}` : `FAILED ${failed.length}/${total}${registry.length ? '' : ' (no tests ran)'}`;

  const lines = [summary, ''];
  for (const r of results) {
    lines.push(`${r.ok ? 'PASS' : 'FAIL'} ${r.file} :: ${r.name}${r.ok ? '' : '\n     ' + r.error}`);
  }
  if (out) out.textContent = lines.join('\n');
  document.title = summary;
  document.body.dataset.status = allPass ? 'pass' : 'fail';
  window.__TEST_RESULTS__ = {
    done: true, summary, allPass, total, passed, failed: failed.length,
    failures: failed.map(({ file, name, error }) => ({ file, name, error })),
    tests: results.map(({ file, name, ok, error }) => ({ file, name, ok, error })),
  };
  return window.__TEST_RESULTS__;
}
