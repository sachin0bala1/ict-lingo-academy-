// P2-12: gamification/progression.js pass thresholds (CA-B1) + gamification/xp.js.
import { test, assert } from './harness.js';
import {
  accuracyOf, activeLessonId, applyLessonResult, correctNeededToPass, isLessonUnlocked, isPassingScore, masteryTier,
  passThreshold,
} from '../../src/gamification/progression.js';
import { comboMultiplier, exerciseXp, lessonXp } from '../../src/gamification/xp.js';
import { PASS_THRESHOLDS } from '../../src/config.js';
import { buildCurriculumIndex, createDefaultState } from '../../src/core/schema.js';

const UNITS = [
  { id: 'unit_1', lessons: [
    { id: 'u1_l1', type: 'standard', xpReward: 20 },
    { id: 'u1_l2', type: 'standard', xpReward: 20 },
    { id: 'u1_boss', type: 'boss', xpReward: 50 },
  ] },
  { id: 'unit_2', lessons: [{ id: 'u2_l1', type: 'standard', xpReward: 25 }, { id: 'u2_boss', type: 'boss', xpReward: 50 }] },
];
const INDEX = buildCurriculumIndex(UNITS, []);
const fresh = () => createDefaultState(INDEX);
const lesson = (id) => UNITS.flatMap((u) => u.lessons).find((l) => l.id === id);
const unitOf = (id) => UNITS.find((u) => u.lessons.some((l) => l.id === id)).id;

function attempt(state, id, correct, total, extra = {}) {
  return applyLessonResult(state, {
    units: UNITS, unitId: unitOf(id), lesson: lesson(id), correctCount: correct, total,
    wrongCount: total - correct, exerciseXpEarned: extra.xp ?? correct * 10,
    statsDelta: extra.stats, todayISO: extra.today ?? '2026-12-08',
  });
}

test('thresholds come from config: boss 0.80, standard 0.60 (user decision U2)', () => {
  assert.eq(PASS_THRESHOLDS.boss, 0.8);
  assert.eq(PASS_THRESHOLDS.standard, 0.6);
  assert.eq(passThreshold(lesson('u1_boss')), 0.8);
  assert.eq(passThreshold(lesson('u1_l1')), 0.6);
  assert.ok(Object.isFrozen(PASS_THRESHOLDS));
});

test('boundaries: 3/5 passes a standard lesson, 4/5 passes a boss, 2/3 fails a boss', () => {
  assert.ok(isPassingScore(accuracyOf(3, 5), lesson('u1_l1')));
  assert.ok(!isPassingScore(accuracyOf(1, 2), lesson('u1_l1')));
  assert.ok(isPassingScore(accuracyOf(2, 3), lesson('u1_l1')));
  assert.ok(isPassingScore(accuracyOf(4, 5), lesson('u1_boss')));
  assert.ok(!isPassingScore(accuracyOf(2, 3), lesson('u1_boss')));
  assert.ok(isPassingScore(1, lesson('u1_boss')));
  assert.eq(accuracyOf(0, 0), 0);
});

test('B1: a 0/3 boss does not complete, unlock, clear or pay lesson XP', () => {
  const s = fresh();
  s.progression.completedLessons = { u1_l1: { bestScore: 1, attempts: 1, masteryTier: 3 }, u1_l2: { bestScore: 1, attempts: 1, masteryTier: 3 } };
  const { state: next, outcome } = attempt(s, 'u1_boss', 0, 3);
  assert.eq(outcome.passed, false);
  assert.ok(!('u1_boss' in next.progression.completedLessons));
  assert.deepEq(next.progression.unlockedUnitIds, ['unit_1']);
  assert.deepEq(next.progression.bossClearedUnitIds, []);
  assert.eq(next.profile.xp, 0);
  assert.eq(outcome.unlockedUnitId, null);
});

test('B1: a 2/3 boss (67% < 80%) does not clear; exercise XP only', () => {
  const { state: next, outcome } = attempt(fresh(), 'u1_boss', 2, 3, { xp: 20 });
  assert.ok(!outcome.passed);
  assert.deepEq(next.progression.bossClearedUnitIds, []);
  assert.eq(next.profile.xp, 20);
  assert.deepEq(outcome.xp, { exerciseXp: 20, lessonReward: 0, flawlessBonus: 0, total: 20 });
});

test('B1: a 1/3 standard lesson is not completed and pays no lesson XP or stats', () => {
  const { state: next } = attempt(fresh(), 'u1_l1', 1, 3, { xp: 10, stats: { liquiditySpotted: 1 } });
  assert.ok(!('u1_l1' in next.progression.completedLessons));
  assert.eq(next.profile.xp, 10);
  assert.eq(next.stats.liquiditySpotted, 0);
  assert.eq(next.profile.streakDays, 0, 'no streak for a failed attempt');
});

test('a passed boss clears the unit and unlocks the next one', () => {
  const { state: next, outcome } = attempt(fresh(), 'u1_boss', 3, 3, { xp: 35 });
  assert.ok(outcome.passed && outcome.bossCleared);
  assert.eq(outcome.unlockedUnitId, 'unit_2');
  assert.deepEq(next.progression.unlockedUnitIds, ['unit_1', 'unit_2']);
  assert.deepEq(next.progression.bossClearedUnitIds, ['unit_1']);
  assert.eq(next.profile.xp, 35 + 50 + 10);
});

test('the last boss unlocks nothing new', () => {
  const s = fresh();
  s.progression.unlockedUnitIds = ['unit_1', 'unit_2'];
  const { outcome } = attempt(s, 'u2_boss', 3, 3);
  assert.eq(outcome.unlockedUnitId, null);
});

test('perfect standard lesson: legacy XP (35 exercise + 20 reward + 10 flawless = 65), tier 3, stats kept', () => {
  const { state: next, outcome } = attempt(fresh(), 'u1_l1', 3, 3, { xp: 35, stats: { liquiditySpotted: 1, bestSetupRR: 2.5 } });
  assert.eq(next.profile.xp, 65);
  assert.deepEq(next.progression.completedLessons.u1_l1, { bestScore: 1, attempts: 1, masteryTier: 3 });
  assert.eq(outcome.tier, 3);
  assert.eq(next.stats.liquiditySpotted, 1);
  assert.eq(next.stats.bestSetupRR, 2.5);
  assert.eq(next.profile.streakDays, 1);
  assert.eq(next.profile.lastActiveDate, '2026-12-08');
});

test('every attempt is logged with its passed flag', () => {
  let { state: s } = attempt(fresh(), 'u1_l1', 1, 3);
  ({ state: s } = attempt(s, 'u1_l1', 3, 3));
  assert.deepEq(s.progression.attemptLog.map((a) => [a.lessonId, a.passed, a.score]), [['u1_l1', false, 0.3333], ['u1_l1', true, 1]]);
});

test('a failed replay of a passed lesson keeps the record and best score, counts the attempt', () => {
  let { state: s } = attempt(fresh(), 'u1_l1', 3, 3);
  ({ state: s } = attempt(s, 'u1_l1', 0, 3));
  assert.deepEq(s.progression.completedLessons.u1_l1, { bestScore: 1, attempts: 2, masteryTier: 3 });
});

test('a passed replay pays only exercise XP and adds no badge stats (CA-m9)', () => {
  let { state: s } = attempt(fresh(), 'u1_l1', 3, 3, { xp: 35, stats: { liquiditySpotted: 1, bestSetupRR: 2.5 } });
  const xpBefore = s.profile.xp;
  const liquidity = s.stats.liquiditySpotted;
  const rr = s.stats.bestSetupRR;
  ({ state: s } = attempt(s, 'u1_l1', 3, 3, { xp: 35, stats: { liquiditySpotted: 1, bestSetupRR: 3 } }));
  assert.eq(s.profile.xp, xpBefore + 35, 'replay paid the lesson reward or flawless bonus again');
  assert.eq(s.stats.liquiditySpotted, liquidity, 'replay farmed badge stats');
  assert.eq(s.stats.bestSetupRR, rr);
  assert.eq(s.progression.completedLessons.u1_l1.attempts, 2);
});

test('applyLessonResult does not modify its input', () => {
  const s = fresh();
  const before = JSON.stringify(s);
  attempt(s, 'u1_boss', 3, 3);
  assert.eq(JSON.stringify(s), before);
});

test('unlocks read completedLessons (passed lessons only)', () => {
  let s = fresh();
  assert.ok(isLessonUnlocked(s, UNITS[0], 0));
  assert.ok(!isLessonUnlocked(s, UNITS[0], 1));
  assert.eq(activeLessonId(s, UNITS), 'u1_l1');
  ({ state: s } = attempt(s, 'u1_l1', 1, 3));
  assert.ok(!isLessonUnlocked(s, UNITS[0], 1), 'failed attempt unlocked the next lesson');
  ({ state: s } = attempt(s, 'u1_l1', 2, 3));
  assert.ok(isLessonUnlocked(s, UNITS[0], 1));
  assert.eq(activeLessonId(s, UNITS), 'u1_l2');
  assert.ok(!isLessonUnlocked(s, UNITS[1], 0));
  s.profile.sandboxUnlockAll = true;
  assert.ok(isLessonUnlocked(s, UNITS[1], 1));
});

test('mastery tiers and combo XP are unchanged from the legacy app', () => {
  assert.eq(masteryTier(1), 3);
  assert.eq(masteryTier(0.75), 2);
  assert.eq(masteryTier(0.67), 1);
  assert.deepEq([0, 2, 3, 4, 5, 6, 7, 9].map(comboMultiplier), [1, 1, 1.5, 1.5, 2, 2, 3, 3]);
  assert.deepEq([1, 2, 3, 5, 7].map(exerciseXp), [10, 10, 15, 20, 30]);
  assert.deepEq(lessonXp({ exerciseXpEarned: 35, xpReward: 20, wrongCount: 0, passed: true }).total, 65);
  assert.deepEq(lessonXp({ exerciseXpEarned: 35, xpReward: 20, wrongCount: 0, passed: false }).total, 35);
});

test('correctNeededToPass: fewest right answers that reach the mark (QA gate)', () => {
  const std = { type: 'standard' };
  const boss = { type: 'boss' };
  assert.eq(correctNeededToPass(2, std), 2, '1/2 = 50% < 60%');
  assert.eq(correctNeededToPass(3, std), 2);
  assert.eq(correctNeededToPass(5, std), 3, '3/5 = 60% passes exactly');
  assert.eq(correctNeededToPass(2, boss), 2);
  assert.eq(correctNeededToPass(5, boss), 4);
  assert.eq(correctNeededToPass(10, boss), 8);
});
