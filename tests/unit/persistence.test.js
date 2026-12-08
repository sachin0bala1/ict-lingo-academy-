// P2-10: core/persistence.js (keys, v1 read-only migration, backup, import size limit).
import { test, assert } from './harness.js';
import { checkSaveFileSize, loadPersistedState, parseImportedSave, persistState } from '../../src/core/persistence.js';
import { buildCurriculumIndex } from '../../src/core/schema.js';
import { BACKUP_STORAGE_KEY, LEGACY_STORAGE_KEY, MAX_SAVE_BYTES, STORAGE_KEY } from '../../src/config.js';

const INDEX = buildCurriculumIndex([{ id: 'unit_1', lessons: [{ id: 'u1_l1', type: 'standard' }] }], [{ id: 'first_lesson' }]);

function fakeStorage(init = {}) {
  const data = new Map(Object.entries(init));
  const writes = [];
  return {
    data, writes,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { writes.push(k); data.set(k, String(v)); },
  };
}

test('keys: v2 is ictlingo:v2:state, legacy is ict_lingo_v1', () => {
  assert.eq(STORAGE_KEY, 'ictlingo:v2:state');
  assert.eq(LEGACY_STORAGE_KEY, 'ict_lingo_v1');
});

test('empty storage -> defaults, nothing written', () => {
  const st = fakeStorage();
  const r = loadPersistedState(st, INDEX);
  assert.eq(r.source, 'default');
  assert.eq(r.recovered, false);
  assert.eq(r.state.profile.xp, 0);
  assert.deepEq(st.writes, []);
});

test('v1 key is read (and migrated) when v2 is missing; v1 is never written', () => {
  const v1 = JSON.stringify({ schemaVersion: 1, profile: { xp: '100' }, progression: { completedLessons: { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } } } });
  const st = fakeStorage({ [LEGACY_STORAGE_KEY]: v1 });
  const r = loadPersistedState(st, INDEX);
  assert.eq(r.source, 'v1');
  assert.eq(r.state.profile.xp, 100);
  assert.eq(r.state.schemaVersion, 2);
  assert.ok(persistState(st, r.state));
  assert.deepEq(st.writes, [STORAGE_KEY]);
  assert.eq(st.data.get(LEGACY_STORAGE_KEY), v1, 'legacy key changed');
});

test('v2 wins over v1', () => {
  const st = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({ schemaVersion: 2, profile: { xp: 5 }, progression: {} }),
    [LEGACY_STORAGE_KEY]: JSON.stringify({ profile: { xp: 999 }, progression: {} }),
  });
  const r = loadPersistedState(st, INDEX);
  assert.eq(r.source, 'v2');
  assert.eq(r.state.profile.xp, 5);
});

test('unreadable v2 save -> defaults, raw text kept under the backup key', () => {
  const st = fakeStorage({ [STORAGE_KEY]: '{"profile": nope' });
  const r = loadPersistedState(st, INDEX);
  assert.eq(r.source, 'default');
  assert.ok(r.recovered);
  assert.eq(st.data.get(BACKUP_STORAGE_KEY), '{"profile": nope');
  assert.eq(r.state.profile.xp, 0);
});

test('unsupported schemaVersion in storage -> defaults + backup', () => {
  const raw = JSON.stringify({ schemaVersion: 99, profile: { xp: 5 }, progression: {} });
  const st = fakeStorage({ [STORAGE_KEY]: raw });
  const r = loadPersistedState(st, INDEX);
  assert.ok(r.recovered);
  assert.eq(st.data.get(BACKUP_STORAGE_KEY), raw);
});

test('storage that throws (private mode, quota) does not break load or save', () => {
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  const r = loadPersistedState(throwing, INDEX);
  assert.eq(r.source, 'default');
  assert.eq(persistState(throwing, r.state), false);
});

test('import: a valid save is accepted and validated', () => {
  const r = parseImportedSave(JSON.stringify({ profile: { xp: '42' }, progression: {} }), INDEX);
  assert.ok(r.ok);
  assert.eq(r.state.profile.xp, 42);
});

test('import: not JSON, no profile/progression, newer version -> rejected', () => {
  assert.ok(!parseImportedSave('this is not json', INDEX).ok);
  assert.ok(!parseImportedSave('{"profile":{}}', INDEX).ok);
  assert.ok(!parseImportedSave('[1,2]', INDEX).ok);
  assert.ok(!parseImportedSave(JSON.stringify({ schemaVersion: 3, profile: {}, progression: {} }), INDEX).ok);
});

test('import size limit: 256 KB; larger files and texts are rejected', () => {
  assert.eq(MAX_SAVE_BYTES, 256 * 1024);
  assert.ok(checkSaveFileSize(1000));
  assert.ok(checkSaveFileSize(MAX_SAVE_BYTES));
  assert.ok(!checkSaveFileSize(MAX_SAVE_BYTES + 1));
  assert.ok(!checkSaveFileSize(6 * 1024 * 1024));
  assert.ok(!checkSaveFileSize(NaN));
  const huge = JSON.stringify({ profile: { xp: 777 }, progression: {}, pad: 'x'.repeat(MAX_SAVE_BYTES) });
  const r = parseImportedSave(huge, INDEX);
  assert.ok(!r.ok);
  assert.ok(/large/.test(r.error));
});
