// XP rules [PURE], copied from the legacy lesson player (values unchanged), plus the
// pass-threshold rule for lesson-completion XP (CA-B1).

export const BASE_EXERCISE_XP = 10;
export const FLAWLESS_BONUS_XP = 10;

export function comboMultiplier(combo) {
  if (combo >= 7) return 3.0;
  if (combo >= 5) return 2.0;
  if (combo >= 3) return 1.5;
  return 1.0;
}

// XP for one correct answer, given the combo count after that answer.
export function exerciseXp(combo) {
  return Math.round(BASE_EXERCISE_XP * comboMultiplier(combo));
}

// XP for a finished lesson attempt. Exercise XP is always kept (it scales with accuracy);
// the lesson reward and the flawless bonus are paid only when the attempt passed.
export function lessonXp({ exerciseXpEarned, xpReward, wrongCount, passed }) {
  const earned = Math.max(0, Math.round(Number(exerciseXpEarned) || 0));
  const reward = passed ? Math.max(0, Math.round(Number(xpReward) || 0)) : 0;
  const flawless = passed && wrongCount === 0 ? FLAWLESS_BONUS_XP : 0;
  return { exerciseXp: earned, lessonReward: reward, flawlessBonus: flawless, total: earned + reward + flawless };
}
