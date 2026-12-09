// Lesson unlocks and lesson results [PURE] (CA-B1, PLAN P2-12).
//
// Pass rule (user decision U2): a lesson attempt passes when accuracy >= the threshold
// for its kind (config.js PASS_THRESHOLDS: boss 0.80, standard 0.60).
// * Passed: the lesson is recorded in progression.completedLessons, lesson-completion XP
//   and the flawless bonus are paid, the streak is updated, the stats collected during
//   the attempt are kept, and a boss unlocks the next unit.
// * Not passed: no completion record, no unlock, no lesson-completion XP, no stats (so
//   no badge can follow from this attempt). Exercise XP already earned is kept, because
//   it scales with accuracy.
// Every finished attempt is appended to progression.attemptLog with its passed flag.
// Unlocking reads completedLessons, which only ever holds passed lessons.
import { ATTEMPT_LOG_LIMIT, PASS_THRESHOLDS } from '../config.js';
import { nextStreak } from './streak.js';
import { lessonXp } from './xp.js';

export function passThreshold(lesson, thresholds = PASS_THRESHOLDS) {
  return lesson && lesson.type === 'boss' ? thresholds.boss : thresholds.standard;
}

export function accuracyOf(correctCount, total) {
  return total > 0 ? correctCount / total : 0;
}

// 1e-9 tolerance so that e.g. 3/5 = 0.6 passes a 0.60 threshold despite float rounding.
export function isPassingScore(accuracy, lesson, thresholds = PASS_THRESHOLDS) {
  return accuracy + 1e-9 >= passThreshold(lesson, thresholds);
}

// Fewest correct answers out of `total` that pass (for the "Not Passed Yet" message).
// With 2 questions and a 60% mark this is 2: a short lesson needs a perfect score.
export function correctNeededToPass(total, lesson, thresholds = PASS_THRESHOLDS) {
  for (let k = 0; k <= total; k++) {
    if (isPassingScore(accuracyOf(k, total), lesson, thresholds)) return k;
  }
  return total;
}

export function masteryTier(accuracy) {
  if (accuracy === 1) return 3;
  return accuracy >= 0.75 ? 2 : 1;
}

export function isUnitUnlocked(state, unitId) {
  return Boolean(state.profile.sandboxUnlockAll) || state.progression.unlockedUnitIds.includes(unitId);
}

export function isLessonUnlocked(state, unit, lessonIndex) {
  if (state.profile.sandboxUnlockAll) return true;
  if (!state.progression.unlockedUnitIds.includes(unit.id)) return false;
  if (lessonIndex === 0) return true;
  const prev = unit.lessons[lessonIndex - 1];
  return Boolean(prev && state.progression.completedLessons[prev.id]);
}

export function activeLessonId(state, units) {
  for (const unit of units) {
    if (!isUnitUnlocked(state, unit.id)) continue;
    for (let i = 0; i < unit.lessons.length; i++) {
      const lesson = unit.lessons[i];
      if (!state.progression.completedLessons[lesson.id] && isLessonUnlocked(state, unit, i)) return lesson.id;
    }
  }
  return null;
}

const STAT_COUNTERS = ['liquiditySpotted', 'fvgsSpotted', 'setupsCompleted'];

/**
 * Apply a finished lesson attempt. Returns a NEW state; the input is not modified.
 * @param {object} state  validated state
 * @param {{units: object[], unitId: string, lesson: object, correctCount: number, total: number,
 *          wrongCount: number, exerciseXpEarned: number, statsDelta?: object, todayISO: string,
 *          thresholds?: object}} attempt
 */
export function applyLessonResult(state, attempt) {
  const { units, unitId, lesson, correctCount, total, wrongCount, exerciseXpEarned, todayISO } = attempt;
  const thresholds = attempt.thresholds || PASS_THRESHOLDS;
  const statsDelta = attempt.statsDelta || {};
  const next = structuredClone(state);
  const accuracy = accuracyOf(correctCount, total);
  const passed = isPassingScore(accuracy, lesson, thresholds);
  const tier = masteryTier(accuracy);
  const prev = next.progression.completedLessons[lesson.id];
  // A replay of an already-completed lesson pays only the exercise XP actually earned: no
  // lesson reward, no flawless bonus, and no new badge stats (CA-m9, no farming).
  const xp = prev
    ? { exerciseXp: Math.max(0, Math.round(Number(exerciseXpEarned) || 0)), lessonReward: 0, flawlessBonus: 0,
        total: Math.max(0, Math.round(Number(exerciseXpEarned) || 0)) }
    : lessonXp({ exerciseXpEarned, xpReward: lesson.xpReward, wrongCount, passed });

  next.profile.xp += xp.total;
  next.progression.attemptLog.push({
    lessonId: lesson.id, score: Math.round(accuracy * 10000) / 10000, passed, date: todayISO,
  });
  next.progression.attemptLog = next.progression.attemptLog.slice(-ATTEMPT_LOG_LIMIT);

  let bossCleared = false;
  let unlockedUnitId = null;
  if (passed) {
    Object.assign(next.profile, nextStreak(next.profile, todayISO));
    next.progression.completedLessons[lesson.id] = {
      bestScore: prev ? Math.max(prev.bestScore, accuracy) : accuracy,
      attempts: prev ? prev.attempts + 1 : 1,
      masteryTier: prev ? Math.max(prev.masteryTier, tier) : tier,
    };
    if (!prev) {
      for (const key of STAT_COUNTERS) next.stats[key] += Math.max(0, Math.floor(Number(statsDelta[key]) || 0));
      const rr = Number(statsDelta.bestSetupRR) || 0;
      if (rr > next.stats.bestSetupRR) next.stats.bestSetupRR = rr;
    }

    if (lesson.type === 'boss') {
      bossCleared = true;
      if (!next.progression.bossClearedUnitIds.includes(unitId)) next.progression.bossClearedUnitIds.push(unitId);
      const uIdx = units.findIndex((u) => u.id === unitId);
      if (uIdx >= 0 && uIdx + 1 < units.length) {
        const nextUnitId = units[uIdx + 1].id;
        if (!next.progression.unlockedUnitIds.includes(nextUnitId)) {
          next.progression.unlockedUnitIds.push(nextUnitId);
          unlockedUnitId = nextUnitId;
        }
      }
    }
  } else if (prev) {
    // A failed replay of a lesson passed earlier: count the attempt, keep the best result.
    prev.attempts += 1;
  }

  return {
    state: next,
    outcome: { passed, accuracy, threshold: passThreshold(lesson, thresholds), tier, xp, bossCleared, unlockedUnitId },
  };
}
