// D10: merging a local save with the account save must never lose progress.
import { test, assert } from './harness.js';
import { mergeStates } from '../../src/core/merge.js';

const base = () => ({
  schemaVersion: 2,
  profile: {
    xp: 100, hearts: 5, maxHearts: 5, streakDays: 3, lastActiveDate: '2026-12-01',
    soundEnabled: true, colorblindCandles: false, sandboxUnlockAll: false,
  },
  progression: {
    unlockedUnitIds: ['unit_1'],
    bossClearedUnitIds: [],
    completedLessons: { u1_l1: { bestScore: 0.67, attempts: 2, masteryTier: 1 } },
    attemptLog: [{ lessonId: 'u1_l1', score: 0.67, passed: true, date: '2026-12-01' }],
  },
  stats: { liquiditySpotted: 1, fvgsSpotted: 0, setupsCompleted: 0, bestSetupRR: 0 },
  badges: ['first_lesson'],
});

const cloud = () => {
  const s = base();
  s.profile = { ...s.profile, xp: 250, hearts: 3, streakDays: 5, lastActiveDate: '2026-12-05', colorblindCandles: true };
  s.progression.completedLessons = {
    u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 },
    u1_l2: { bestScore: 1, attempts: 1, masteryTier: 3 },
  };
  s.progression.unlockedUnitIds = ['unit_1'];
  s.stats = { liquiditySpotted: 2, fvgsSpotted: 1, setupsCompleted: 1, bestSetupRR: 2.5 };
  s.badges = ['first_lesson', 'fvg_sniper'];
  return s;
};

test('a missing cloud save returns a copy of the local one', () => {
  const local = base();
  const merged = mergeStates(local, null);
  assert.deepEq(merged, local);
  assert.ok(merged !== local, 'must be a copy');
});

test('completed lessons are unioned with the best score, attempts and tier', () => {
  const merged = mergeStates(base(), cloud());
  assert.eq(Object.keys(merged.progression.completedLessons).sort().join(','), 'u1_l1,u1_l2');
  assert.deepEq(merged.progression.completedLessons.u1_l1, { bestScore: 1, attempts: 2, masteryTier: 3 });
});

test('counters take the larger value, never the sum (no sync farming)', () => {
  const merged = mergeStates(base(), cloud());
  assert.eq(merged.profile.xp, 250);
  assert.eq(merged.stats.liquiditySpotted, 2);
  assert.eq(merged.stats.bestSetupRR, 2.5);
  assert.eq(merged.stats.fvgsSpotted, 1);
});

test('badges and unlocked units are unioned', () => {
  const merged = mergeStates(base(), cloud());
  assert.deepEq([...merged.badges].sort(), ['first_lesson', 'fvg_sniper']);
  assert.deepEq(merged.progression.unlockedUnitIds, ['unit_1']);
});

test('the streak and hearts follow the most recently active save', () => {
  const merged = mergeStates(base(), cloud());
  assert.eq(merged.profile.lastActiveDate, '2026-12-05');
  assert.eq(merged.profile.streakDays, 5);
  assert.eq(merged.profile.hearts, 3, 'hearts come from the newer cloud save');

  const localFresh = base();
  localFresh.profile.lastActiveDate = '2026-12-09';
  localFresh.profile.hearts = 4;
  const other = mergeStates(localFresh, cloud());
  assert.eq(other.profile.streakDays, 3);
  assert.eq(other.profile.hearts, 4);
});

test('device preferences stay local', () => {
  const local = base();
  local.profile.colorblindCandles = false;
  local.profile.sandboxUnlockAll = true;
  const merged = mergeStates(local, cloud());
  assert.eq(merged.profile.colorblindCandles, false, 'cloud preference must not override the device');
  assert.eq(merged.profile.sandboxUnlockAll, true);
});

test('attempt logs are deduped, ordered by date and capped', () => {
  const local = base();
  local.progression.attemptLog = Array.from({ length: 40 }, (_, i) => ({
    lessonId: 'u1_l1', score: 1, passed: true, date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
  }));
  const remote = cloud();
  remote.progression.attemptLog = [
    { lessonId: 'u1_l2', score: 1, passed: true, date: '2026-12-05' },
    { lessonId: 'u1_l1', score: 1, passed: true, date: '2026-11-01' },   // duplicate of a local entry
  ];
  const merged = mergeStates(local, remote);
  assert.ok(merged.progression.attemptLog.length <= 50);
  assert.eq(merged.progression.attemptLog.at(-1).date, '2026-12-05');
  const keys = merged.progression.attemptLog.map((a) => `${a.lessonId}|${a.date}|${a.score}|${a.passed}`);
  assert.eq(new Set(keys).size, keys.length, 'duplicate attempt kept');
});

test('merge does not modify either input', () => {
  const local = base();
  const remote = cloud();
  const beforeLocal = JSON.stringify(local);
  const beforeCloud = JSON.stringify(remote);
  mergeStates(local, remote);
  assert.eq(JSON.stringify(local), beforeLocal);
  assert.eq(JSON.stringify(remote), beforeCloud);
});
