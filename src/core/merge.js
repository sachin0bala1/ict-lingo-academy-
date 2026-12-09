// Merge a local save with the account's cloud save (PLAN D10).
//
// Rules, chosen so that signing in on a second device never loses progress:
//  * progress is unioned (completed lessons, badges, unlocked units, boss clears);
//  * per lesson keep the best score, the most attempts and the best mastery tier;
//  * counters (XP, spotted FVGs, setups) take the larger value, never the sum, so a merge
//    cannot be farmed by syncing repeatedly;
//  * the streak follows whichever save was active most recently;
//  * device preferences (sound, colour-blind mode, explore mode) stay local;
//  * hearts follow the most recently active save.
// Pure: the inputs are never modified.

const STAT_KEYS = ['liquiditySpotted', 'fvgsSpotted', 'setupsCompleted', 'bestSetupRR'];
const ATTEMPT_LIMIT = 50;

function laterDate(a, b) {
  // ISO YYYY-MM-DD sorts lexicographically; null/undefined never wins.
  if (!a) return b || null;
  if (!b) return a;
  return a >= b ? a : b;
}

function union(listA, listB) {
  return [...new Set([...(listA || []), ...(listB || [])])];
}

function mergeCompleted(a = {}, b = {}) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[id];
    const y = b[id];
    if (!x) { out[id] = { ...y }; continue; }
    if (!y) { out[id] = { ...x }; continue; }
    out[id] = {
      bestScore: Math.max(Number(x.bestScore) || 0, Number(y.bestScore) || 0),
      attempts: Math.max(Number(x.attempts) || 0, Number(y.attempts) || 0),
      masteryTier: Math.max(Number(x.masteryTier) || 0, Number(y.masteryTier) || 0) || 1,
    };
  }
  return out;
}

function mergeAttemptLog(a = [], b = []) {
  const seen = new Set();
  const out = [];
  for (const entry of [...b, ...a]) {
    if (!entry || typeof entry !== 'object') continue;
    const key = `${entry.lessonId}|${entry.date}|${entry.score}|${entry.passed}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      lessonId: entry.lessonId,
      score: Number(entry.score) || 0,
      passed: Boolean(entry.passed),
      date: entry.date,
    });
  }
  out.sort((x, y) => String(x.date || '').localeCompare(String(y.date || '')));
  return out.slice(-ATTEMPT_LIMIT);
}

/**
 * @param {object} local  validated state on this device
 * @param {object} cloud  validated state from the account (may be null)
 * @returns {object} a new merged state
 */
export function mergeStates(local, cloud) {
  if (!cloud) return structuredClone(local);
  if (!local) return structuredClone(cloud);

  const localDate = local.profile?.lastActiveDate || null;
  const cloudDate = cloud.profile?.lastActiveDate || null;
  const localIsNewer = (localDate || '') >= (cloudDate || '');
  const recent = localIsNewer ? local : cloud;

  return {
    schemaVersion: 2,
    profile: {
      // Device preferences are local.
      soundEnabled: Boolean(local.profile?.soundEnabled),
      colorblindCandles: Boolean(local.profile?.colorblindCandles),
      sandboxUnlockAll: Boolean(local.profile?.sandboxUnlockAll),
      // Activity state follows the most recently active save.
      xp: Math.max(Number(local.profile?.xp) || 0, Number(cloud.profile?.xp) || 0),
      hearts: Number(recent.profile?.hearts) || 0,
      maxHearts: Math.max(Number(local.profile?.maxHearts) || 0, Number(cloud.profile?.maxHearts) || 0),
      streakDays: Number(recent.profile?.streakDays) || 0,
      lastActiveDate: laterDate(localDate, cloudDate),
    },
    progression: {
      unlockedUnitIds: union(local.progression?.unlockedUnitIds, cloud.progression?.unlockedUnitIds),
      bossClearedUnitIds: union(local.progression?.bossClearedUnitIds, cloud.progression?.bossClearedUnitIds),
      completedLessons: mergeCompleted(
        local.progression?.completedLessons,
        cloud.progression?.completedLessons,
      ),
      attemptLog: mergeAttemptLog(local.progression?.attemptLog, cloud.progression?.attemptLog),
    },
    stats: Object.fromEntries(STAT_KEYS.map((key) => [
      key,
      Math.max(Number(local.stats?.[key]) || 0, Number(cloud.stats?.[key]) || 0),
    ])),
    badges: union(local.badges, cloud.badges),
  };
}
