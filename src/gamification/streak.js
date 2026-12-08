// Daily streak rules [PURE] (CA-M5). Dates are YYYY-MM-DD local calendar days; the caller
// passes "today" in.
//
// * A new user has streakDays 0 and lastActiveDate null (no free day on install).
// * A passed lesson on the day after lastActiveDate adds one day; a gap of 2+ days
//   restarts at 1; the same day changes nothing.
// * A clock that moved backwards (travel, manual change) is ignored: the streak and the
//   stored date stay as they are.
// * effectiveStreak() is what the UI shows: a streak whose last day is older than
//   yesterday is already broken, so it displays 0 until the next passed lesson.
import { dayDiff, isISODate } from '../core/dates.js';

export function nextStreak({ streakDays, lastActiveDate }, todayISO) {
  const streak = Number.isInteger(streakDays) && streakDays > 0 ? streakDays : 0;
  if (!isISODate(lastActiveDate)) return { streakDays: 1, lastActiveDate: todayISO };
  const diff = dayDiff(lastActiveDate, todayISO);
  if (diff === 0) return { streakDays: Math.max(1, streak), lastActiveDate };
  if (diff === 1) return { streakDays: streak + 1, lastActiveDate: todayISO };
  if (diff > 1) return { streakDays: 1, lastActiveDate: todayISO };
  return { streakDays: streak, lastActiveDate };
}

export function effectiveStreak({ streakDays, lastActiveDate }, todayISO) {
  const streak = Number.isInteger(streakDays) && streakDays > 0 ? streakDays : 0;
  if (!isISODate(lastActiveDate) || !isISODate(todayISO)) return 0;
  return dayDiff(lastActiveDate, todayISO) > 1 ? 0 : streak;
}
