// Hearts and the heart-refill drill [PURE] (CA-M1, PLAN P2-14).
//
// The drill restores a heart only when EVERY answer is correct. At full hearts it can
// still be played for practice, but it pays nothing (no XP, no heart), so it cannot be
// farmed for XP.
import { REFILL_DRILL } from '../config.js';

export function loseHeart(hearts) {
  return Math.max(0, (Number.isInteger(hearts) ? hearts : 0) - 1);
}

/**
 * @returns {{state: object, outcome: {passed: boolean, reason: 'passed'|'failed'|'full',
 *            heartsRestored: number, xpGained: number}}}  a NEW state; the input is not modified
 */
export function applyRefillResult(state, { correctCount, total }, rules = REFILL_DRILL) {
  const next = structuredClone(state);
  const passed = total > 0 && correctCount === total;
  const { hearts, maxHearts } = next.profile;
  if (!passed) {
    return { state: next, outcome: { passed, reason: 'failed', heartsRestored: 0, xpGained: 0 } };
  }
  if (hearts >= maxHearts) {
    return { state: next, outcome: { passed, reason: 'full', heartsRestored: 0, xpGained: 0 } };
  }
  const restored = Math.min(rules.heartsRestored, maxHearts - hearts);
  next.profile.hearts = hearts + restored;
  next.profile.xp += rules.xpReward;
  return { state: next, outcome: { passed, reason: 'passed', heartsRestored: restored, xpGained: rules.xpReward } };
}
