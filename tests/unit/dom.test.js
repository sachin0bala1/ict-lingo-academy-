// P2-11: core/dom.js escape-by-default templating (CA-M12).
import { test, assert } from './harness.js';
import { SafeHtml, escapeHtml, html, isSafeHtml, raw, safeUrl, setHtml } from '../../src/core/dom.js';

const XSS = '<img src=x onerror="window.__xss=1">';

test('escapeHtml escapes & < > " \'', () => {
  assert.eq(escapeHtml(`a&b<c>d"e'f`), 'a&amp;b&lt;c&gt;d&quot;e&#39;f');
  assert.eq(escapeHtml(42), '42');
});

test('html`` escapes every interpolation by default (text and attribute contexts)', () => {
  const out = html`<p title="${XSS}">${XSS}</p>`;
  assert.ok(isSafeHtml(out));
  assert.eq(String(out), '<p title="&lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;">&lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;</p>');
});

test('nested html`` and raw() are inserted as markup; arrays are joined', () => {
  const items = ['a<b', 'c'].map((x) => html`<li>${x}</li>`);
  assert.eq(String(html`<ul>${items}</ul>`), '<ul><li>a&lt;b</li><li>c</li></ul>');
  assert.eq(String(html`<b ${raw('aria-disabled="true"')}>x</b>`), '<b aria-disabled="true">x</b>');
  assert.eq(String(html`<i>${[html`<b>1</b>`, '<2>']}</i>`), '<i><b>1</b>&lt;2&gt;</i>');
});

test('null, undefined and false render as nothing; 0 and true render as text', () => {
  assert.eq(String(html`[${null}${undefined}${false}${0}${true}]`), '[0true]');
});

test('a plain string that looks like markup is still escaped (no accidental trust)', () => {
  const fragment = '<b>bold</b>';
  assert.eq(String(html`${fragment}`), '&lt;b&gt;bold&lt;/b&gt;');
});

test('setHtml writes SafeHtml and refuses plain strings', () => {
  const el = document.createElement('div');
  setHtml(el, html`<span>${XSS}</span>`);
  assert.eq(el.querySelectorAll('img').length, 0);
  assert.eq(el.textContent, XSS);
  assert.throws(() => setHtml(el, '<img src=x>'), TypeError);
  assert.throws(() => setHtml(el, { markup: '<img src=x>' }), TypeError);
});

test('SafeHtml objects are frozen', () => {
  const s = raw('<b>x</b>');
  assert.ok(s instanceof SafeHtml);
  assert.ok(Object.isFrozen(s));
});

test('safeUrl allows http(s) only', () => {
  assert.eq(safeUrl('https://example.org/a?b=1'), 'https://example.org/a?b=1');
  assert.eq(safeUrl('http://example.org/'), 'http://example.org/');
  assert.eq(safeUrl('javascript:alert(1)'), '#');
  assert.eq(safeUrl('data:text/html,<b>x</b>'), '#');
  assert.eq(safeUrl('/relative'), '#');
  assert.eq(safeUrl(undefined), '#');
});
