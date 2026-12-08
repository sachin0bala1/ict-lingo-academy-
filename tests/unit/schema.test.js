// P2-10: core/schema.js validateAndMigrate + DEFAULT_STATE (CA-B3, CA-M4).
// Every B3/M4 repro from docs/audit/code_audit.md is a test here.
import { test, assert } from './harness.js';
import {
  DEFAULT_STATE, buildCurriculumIndex, createDefaultState, deepFreeze, validateAndMigrate,
} from '../../src/core/schema.js';

const UNITS = [
  { id: 'unit_1', lessons: [{ id: 'u1_l1', type: 'standard' }, { id: 'u1_boss', type: 'boss' }] },
  { id: 'unit_2', lessons: [{ id: 'u2_l1', type: 'standard' }, { id: 'u2_boss', type: 'boss' }] },
];
const BADGES = [{ id: 'first_lesson' }, { id: 'boss_slayer' }];
const INDEX = buildCurriculumIndex(UNITS, BADGES);
const XSS = '<img src=x onerror="window.__xss=1">';

const v = (raw) => validateAndMigrate(raw, INDEX);

test('DEFAULT_STATE is deep-frozen and is version 2 with streak 0 / null date', () => {
  assert.ok(Object.isFrozen(DEFAULT_STATE));
  assert.ok(Object.isFrozen(DEFAULT_STATE.profile));
  assert.ok(Object.isFrozen(DEFAULT_STATE.progression.unlockedUnitIds));
  assert.ok(Object.isFrozen(DEFAULT_STATE.progression.completedLessons));
  assert.eq(DEFAULT_STATE.schemaVersion, 2);
  assert.eq(DEFAULT_STATE.profile.streakDays, 0);
  assert.eq(DEFAULT_STATE.profile.lastActiveDate, null);
  assert.throws(() => { 'use strict'; DEFAULT_STATE.progression.unlockedUnitIds.push('unit_2'); }, TypeError);
});

test('createDefaultState returns an unfrozen copy that shares nothing with DEFAULT_STATE (M4)', () => {
  const a = createDefaultState(INDEX);
  a.progression.unlockedUnitIds.push('unit_2');
  a.progression.completedLessons.u1_l1 = { bestScore: 1, attempts: 1, masteryTier: 3 };
  a.badges.push('first_lesson');
  const b = createDefaultState(INDEX);
  assert.deepEq(b.progression.unlockedUnitIds, ['unit_1']);
  assert.deepEq(b.progression.completedLessons, {});
  assert.deepEq(b.badges, []);
  assert.deepEq(DEFAULT_STATE.progression.unlockedUnitIds, ['unit_1']);
});

test('M4 repro: a partial save never aliases the defaults, so a later reset is clean', () => {
  const s = v({ profile: {}, progression: {} }).state;
  s.progression.completedLessons.u1_l1 = { bestScore: 1, attempts: 1, masteryTier: 3 };
  s.progression.unlockedUnitIds.push('unit_2');
  assert.deepEq(createDefaultState(INDEX).progression, DEFAULT_STATE.progression);
  assert.deepEq(v({ profile: {}, progression: {} }).state.progression.completedLessons, {});
});

test('B3a: an HTML string in profile.xp is dropped (xp 0), never copied', () => {
  const r = v({ profile: { xp: XSS }, progression: {} });
  assert.ok(r.ok);
  assert.eq(r.state.profile.xp, 0);
  assert.ok(!JSON.stringify(r.state).includes('<img'), 'markup leaked into state');
});

test('B3a: HTML strings in ids, badges and lesson keys are dropped', () => {
  const r = v({
    profile: {},
    progression: { unlockedUnitIds: ['unit_1', XSS], bossClearedUnitIds: [XSS],
      completedLessons: { [XSS]: { bestScore: 1, attempts: 1, masteryTier: 3 } } },
    badges: [XSS, 'first_lesson'],
  });
  assert.deepEq(r.state.progression.unlockedUnitIds, ['unit_1']);
  assert.deepEq(r.state.progression.bossClearedUnitIds, []);
  assert.deepEq(r.state.progression.completedLessons, {});
  assert.deepEq(r.state.badges, ['first_lesson']);
  assert.ok(!JSON.stringify(r.state).includes('<img'));
});

test('B3b: null / wrong-typed arrays fall back to defaults instead of bricking', () => {
  const r = v({ profile: {}, progression: { unlockedUnitIds: null, bossClearedUnitIds: 'x', completedLessons: [] } });
  assert.ok(r.ok);
  assert.deepEq(r.state.progression.unlockedUnitIds, ['unit_1']);
  assert.deepEq(r.state.progression.bossClearedUnitIds, []);
  assert.deepEq(r.state.progression.completedLessons, {});
});

test('B3c: numeric strings are coerced to numbers ("100" + 65 = 165, not "10065")', () => {
  const s = v({ profile: { xp: '100', hearts: '3', streakDays: '4', lastActiveDate: '2026-12-07' }, progression: {} }).state;
  assert.eq(s.profile.xp, 100);
  assert.eq(s.profile.xp + 65, 165);
  assert.eq(s.profile.hearts, 3);
  assert.eq(s.profile.streakDays, 4);
});

test('numbers are clamped: negative/NaN/Infinity xp -> 0, hearts 0..maxHearts, fractions floored', () => {
  for (const bad of [-5, NaN, Infinity, '1e999', null, true, {}, [], '12abc']) {
    assert.eq(v({ profile: { xp: bad }, progression: {} }).state.profile.xp, 0, `xp ${String(bad)}`);
  }
  assert.eq(v({ profile: { xp: 12.9 }, progression: {} }).state.profile.xp, 12);
  assert.eq(v({ profile: { hearts: 99 }, progression: {} }).state.profile.hearts, 5);
  assert.eq(v({ profile: { hearts: 0 }, progression: {} }).state.profile.hearts, 0);
  assert.eq(v({ profile: { hearts: -1 }, progression: {} }).state.profile.hearts, 5);
  assert.eq(v({ profile: { maxHearts: 50, hearts: 50 }, progression: {} }).state.profile.maxHearts, 5);
});

test('dates must be real YYYY-MM-DD days; without a date the streak is 0', () => {
  const ok = v({ profile: { lastActiveDate: '2026-02-28', streakDays: 3 }, progression: {} }).state.profile;
  assert.eq(ok.lastActiveDate, '2026-02-28');
  assert.eq(ok.streakDays, 3);
  for (const bad of ['2026-02-30', '2026-2-1', '2026-12-08T00:00', XSS, 20261208, null]) {
    const p = v({ profile: { lastActiveDate: bad, streakDays: 9 }, progression: {} }).state.profile;
    assert.eq(p.lastActiveDate, null, `date ${String(bad)}`);
    assert.eq(p.streakDays, 0);
  }
});

test('booleans must be booleans', () => {
  const p = v({ profile: { soundEnabled: 'false', colorblindCandles: 1, sandboxUnlockAll: true }, progression: {} }).state.profile;
  assert.eq(p.soundEnabled, true);
  assert.eq(p.colorblindCandles, false);
  assert.eq(p.sandboxUnlockAll, true);
});

test('missing sub-objects get the defaults', () => {
  const r = v({});
  assert.ok(r.ok);
  assert.ok(!r.isSave, 'an object without profile/progression is not an importable save');
  assert.deepEq(r.state, createDefaultState(INDEX));
});

test('unknown top-level and nested keys are dropped', () => {
  const s = v({ profile: { xp: 5, isAdmin: true }, progression: {}, evil: XSS, stats: { hacked: 1 } }).state;
  assert.eq(s.evil, undefined);
  assert.eq(s.profile.isAdmin, undefined);
  assert.eq(s.stats.hacked, undefined);
  assert.deepEq(Object.keys(s).sort(), ['badges', 'profile', 'progression', 'schemaVersion', 'stats']);
});

test('completedLessons records are cleaned (score 0..1, attempts >= 1, tier 1..3); unknown lessons dropped', () => {
  const s = v({ profile: {}, progression: { completedLessons: {
    u1_l1: { bestScore: 7, attempts: 0, masteryTier: 9, junk: 1 },
    u9_l9: { bestScore: 1, attempts: 1, masteryTier: 3 },
    __proto__x: { bestScore: 1 },
    u1_boss: 'yes',
  } } }).state;
  assert.deepEq(s.progression.completedLessons, { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } });
});

test('a JSON "__proto__" key cannot pollute prototypes', () => {
  const raw = JSON.parse('{"profile":{},"progression":{"completedLessons":{"__proto__":{"bestScore":1}}},"__proto__":{"polluted":1}}');
  const s = validateAndMigrate(raw, null).state;
  assert.eq(({}).polluted, undefined);
  assert.eq(Object.keys(s.progression.completedLessons).length, 0);
});

test('v1 -> v2 migration keeps a legacy save (grandfathered completions) and stamps version 2', () => {
  const v1 = {
    schemaVersion: 1,
    profile: { xp: 120, streakDays: 3, lastActiveDate: '2026-12-07', hearts: 4, maxHearts: 5,
      soundEnabled: false, colorblindCandles: true, sandboxUnlockAll: false },
    progression: { unlockedUnitIds: ['unit_1', 'unit_2'],
      completedLessons: { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 } }, bossClearedUnitIds: ['unit_1'] },
    stats: { liquiditySpotted: 1, fvgsSpotted: 0, setupsCompleted: 0, bestSetupRR: 0 },
    badges: ['first_lesson'],
  };
  const r = v(v1);
  assert.ok(r.ok && r.isSave);
  assert.eq(r.fromVersion, 1);
  assert.eq(r.state.schemaVersion, 2);
  assert.eq(r.state.profile.xp, 120);
  assert.eq(r.state.profile.soundEnabled, false);
  assert.deepEq(r.state.progression.completedLessons, v1.progression.completedLessons);
  assert.deepEq(r.state.progression.unlockedUnitIds, ['unit_1', 'unit_2']);
  assert.deepEq(r.state.progression.attemptLog, []);
  assert.deepEq(r.state.badges, ['first_lesson']);
});

test('a save without schemaVersion is treated as version 1; unsupported versions are rejected', () => {
  assert.eq(v({ profile: {}, progression: {} }).fromVersion, 1);
  for (const bad of [3, 0, '2', null]) {
    const r = v({ schemaVersion: bad, profile: { xp: 50 }, progression: {} });
    assert.ok(!r.ok, `schemaVersion ${String(bad)}`);
    assert.eq(r.state.profile.xp, 0);
  }
});

test('non-objects are rejected with default state', () => {
  for (const bad of [null, undefined, 42, 'x', [], [1, 2], true]) {
    const r = v(bad);
    assert.ok(!r.ok);
    assert.deepEq(r.state, createDefaultState(INDEX));
  }
});

test('the first unit is always unlocked', () => {
  assert.deepEq(v({ profile: {}, progression: { unlockedUnitIds: ['unit_2'] } }).state.progression.unlockedUnitIds, ['unit_1', 'unit_2']);
});

test('attemptLog entries are validated and capped at 50', () => {
  const log = Array.from({ length: 60 }, (_, i) => ({ lessonId: 'u1_l1', score: i / 100, passed: i % 2 === 0, date: '2026-12-08' }));
  log.push({ lessonId: XSS, score: 1, passed: true }, { lessonId: 'u1_l1', score: 'x', passed: 'yes', date: 'nope' });
  const s = v({ profile: {}, progression: { attemptLog: log } }).state;
  assert.eq(s.progression.attemptLog.length, 50);
  assert.deepEq(s.progression.attemptLog.at(-1), { lessonId: 'u1_l1', score: 0, passed: false, date: null });
});

test('stats are non-negative numbers; bestSetupRR is finite and capped', () => {
  const s = v({ profile: {}, progression: {}, stats: { liquiditySpotted: '2', fvgsSpotted: -1, setupsCompleted: 1.7, bestSetupRR: 1e9 } }).state;
  assert.deepEq(s.stats, { liquiditySpotted: 2, fvgsSpotted: 0, setupsCompleted: 1, bestSetupRR: 1000 });
});

test('a huge input is handled (validation copies only known keys)', () => {
  const big = { profile: { xp: 7 }, progression: { completedLessons: {} }, pad: 'x'.repeat(2_000_000) };
  for (let i = 0; i < 5000; i++) big.progression.completedLessons[`zz_${i}`] = { bestScore: 1 };
  const s = v(big).state;
  assert.eq(s.profile.xp, 7);
  assert.deepEq(s.progression.completedLessons, {});
  assert.ok(JSON.stringify(s).length < 2000);
});

test('without a curriculum index only the id shape is checked', () => {
  const s = validateAndMigrate({ profile: {}, progression: { unlockedUnitIds: ['unit_1', 'unit_7', 'bad id!'] } }, null).state;
  assert.deepEq(s.progression.unlockedUnitIds, ['unit_1', 'unit_7']);
});

test('deepFreeze freezes nested arrays and objects', () => {
  const o = deepFreeze({ a: [{ b: 1 }] });
  assert.ok(Object.isFrozen(o.a[0]));
});

test('validateAndMigrate output round-trips through JSON and validates to itself', () => {
  const s = v({ profile: { xp: 9, lastActiveDate: '2026-12-08', streakDays: 2 }, progression: { completedLessons: { u1_l1: { bestScore: 0.67, attempts: 2, masteryTier: 1 } } } }).state;
  assert.deepEq(v(JSON.parse(JSON.stringify(s))).state, s);
});
