// P3-01: core/store.js (single state store around core/persistence.js + core/schema.js).
import { test, assert } from './harness.js';
import { createPersistentStore, createStore } from '../../src/core/store.js';
import { buildCurriculumIndex } from '../../src/core/schema.js';
import { BACKUP_STORAGE_KEY, LEGACY_STORAGE_KEY, STORAGE_KEY } from '../../src/config.js';

const INDEX = buildCurriculumIndex([{ id: 'unit_1', lessons: [{ id: 'u1_l1', type: 'standard' }] }], [{ id: 'first_lesson' }]);

function fakeStorage(init = {}, { failWrites = false } = {}) {
  const data = new Map(Object.entries(init));
  const writes = [];
  return {
    data, writes,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      if (failWrites) throw new Error('QuotaExceededError');
      writes.push(k);
      data.set(k, String(v));
    },
  };
}

test('createStore: get / set / subscribe / unsubscribe', () => {
  const store = createStore({ initialState: { n: 1 } });
  const seen = [];
  const unsub = store.subscribe((s, meta) => seen.push([s.n, meta.why]));
  store.set({ n: 2 }, { why: 'a' });
  assert.eq(store.get().n, 2);
  unsub();
  store.set({ n: 3 });
  assert.deepEq(seen, [[2, 'a']]);
  assert.throws(() => store.set(null), TypeError);
  assert.throws(() => store.subscribe('x'), TypeError);
  assert.throws(() => createStore({}), TypeError);
});

test('update: the returned state replaces; returning nothing keeps the (mutated) state', () => {
  const store = createStore({ initialState: { n: 1 } });
  store.update((s) => ({ n: s.n + 1 }));
  assert.eq(store.get().n, 2);
  const before = store.get();
  store.update((s) => { s.n = 10; });
  assert.eq(store.get(), before);
  assert.eq(store.get().n, 10);
});

test('every set/update/commit is saved, and a failed save is reported', () => {
  const saved = [];
  let ok = true;
  const store = createStore({ initialState: { n: 0 }, save: (s) => { saved.push(s.n); return ok; } });
  store.set({ n: 1 });
  store.get().n = 2;
  store.commit();
  assert.deepEq(saved, [1, 2]);
  assert.eq(store.lastSaveOk(), true);
  ok = false;
  store.set({ n: 3 });
  assert.eq(store.lastSaveOk(), false);
});

test('createPersistentStore: empty storage -> defaults; set() writes the v2 key only', () => {
  const st = fakeStorage();
  const { store, boot } = createPersistentStore({ storage: st, index: INDEX });
  assert.eq(boot.source, 'default');
  assert.eq(store.get().profile.xp, 0);
  assert.deepEq(st.writes, []);
  const next = structuredClone(store.get());
  next.profile.xp = 40;
  store.set(next);
  assert.deepEq(st.writes, [STORAGE_KEY]);
  assert.eq(JSON.parse(st.data.get(STORAGE_KEY)).profile.xp, 40);
});

test('createPersistentStore: saved state is validated (string XP and XSS never reach the store)', () => {
  const st = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ version: 2, profile: { xp: '<img src=x onerror=1>', hearts: 99 }, progression: {} }) });
  const { store } = createPersistentStore({ storage: st, index: INDEX });
  assert.eq(typeof store.get().profile.xp, 'number');
  assert.ok(store.get().profile.hearts <= 5);
});

test('createPersistentStore: v1 save migrates; unreadable v2 save is backed up and replaced by defaults', () => {
  const v1 = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify({ profile: { xp: 120 }, progression: {} }) });
  const a = createPersistentStore({ storage: v1, index: INDEX });
  assert.eq(a.boot.source, 'v1');
  assert.eq(a.store.get().profile.xp, 120);

  const junk = fakeStorage({ [STORAGE_KEY]: '{not json' });
  const b = createPersistentStore({ storage: junk, index: INDEX });
  assert.eq(b.boot.recovered, true);
  assert.eq(junk.data.get(BACKUP_STORAGE_KEY), '{not json');
  assert.eq(b.store.get().profile.xp, 0);
});

test('createPersistentStore: storage that throws on write does not break the app', () => {
  const st = fakeStorage({}, { failWrites: true });
  const { store } = createPersistentStore({ storage: st, index: INDEX });
  store.commit();
  assert.eq(store.lastSaveOk(), false);
});
