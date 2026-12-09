// P3-01/P3-10: core/content.js (content-loader interface). The running app uses the 'v2'
// adapter (content/curriculum.json + content/units/*.json); 'legacy' stays available.
import { test, assert } from './harness.js';
import { CONTENT_FORMAT, CONTENT_KEYS, availableContentFormats, checkContentBundle, loadContent } from '../../src/core/content.js';

test('the configured format is a known adapter', () => {
  assert.eq(CONTENT_FORMAT, 'v2');
  assert.ok(availableContentFormats().includes(CONTENT_FORMAT));
  assert.ok(availableContentFormats().includes('legacy'));
});

test('loadContent() returns the full bundle the views need (24 lessons in 5 units)', async () => {
  const c = await loadContent();
  assert.eq(c.format, 'v2');
  for (const k of CONTENT_KEYS) assert.ok(c[k] !== undefined && c[k] !== null, k);
  const lessons = c.units.flatMap((u) => u.lessons);
  assert.eq(lessons.length, 24);
  assert.ok(lessons.every((l) => c.guides[l.id]), 'every lesson has a guide');
  assert.ok(Array.isArray(c.sources.sources) && c.sources.sources.length > 0);
  assert.ok(c.policy.ote && c.policy.ote.low === 0.62 && c.policy.ote.high === 0.79);
});

test('the legacy adapter still resolves to the same bundle shape', async () => {
  const c = await loadContent({ format: 'legacy' });
  assert.eq(c.format, 'legacy');
  assert.eq(c.units.flatMap((u) => u.lessons).length, 24);
  assert.ok(c.units.every((u) => u.bannerBg && u.badgeColor));
});

test('an unknown format is refused with the list of known ones', async () => {
  await assert.rejects(() => loadContent({ format: 'v9' }), /unknown content format "v9".*legacy/);
});

test('checkContentBundle names what is missing', () => {
  assert.throws(() => checkContentBundle(null), TypeError);
  assert.throws(() => checkContentBundle({ units: [{}] }), /missing: guides, badges, notices, policy, windows, sources/);
  const ok = Object.fromEntries(CONTENT_KEYS.map((k) => [k, k === 'units' ? [{ id: 'u' }] : {}]));
  assert.eq(checkContentBundle(ok), ok);
  assert.throws(() => checkContentBundle({ ...ok, units: [] }), /no units/);
});
