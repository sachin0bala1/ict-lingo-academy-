// Saved-state schema [PURE] (CA-B3, CA-M4, PLAN P2-10).
//
// * DEFAULT_STATE is deep-frozen: code that tries to mutate it throws (strict mode), so
//   the legacy bug where state shared DEFAULT_STATE's arrays (Reset restoring old
//   progress, CA-M4) cannot come back.
// * validateAndMigrate(raw, index) never trusts its input. It builds a FRESH state from
//   the defaults and copies only known keys with the right types: numbers are coerced
//   and clamped, ids are kept only if the curriculum knows them, dates must be real
//   YYYY-MM-DD days. Strings are never copied into places that are rendered as markup.
// * Version 1 (key ict_lingo_v1, the legacy app) migrates to version 2. Version 1 had no
//   pass threshold, so its completed lessons are kept as they are (grandfathered).
//
// State shape (version 2):
//   profile      xp, streakDays, lastActiveDate (null until the first passed lesson),
//                hearts, maxHearts, soundEnabled, colorblindCandles, sandboxUnlockAll
//   progression  unlockedUnitIds, bossClearedUnitIds,
//                completedLessons { lessonId: { bestScore 0..1, attempts, masteryTier 1..3 } }
//                  (only lessons passed at least once appear here),
//                attemptLog [{ lessonId, score 0..1, passed, date }] (newest last, capped)
//   stats        liquiditySpotted, fvgsSpotted, setupsCompleted, bestSetupRR
//   badges       badge ids
import { ATTEMPT_LOG_LIMIT, MAX_HEARTS, STATE_SCHEMA_VERSION } from '../config.js';
import { isISODate } from './dates.js';

export const SUPPORTED_VERSIONS = Object.freeze([1, 2]);
export const DEFAULT_FIRST_UNIT_ID = 'unit_1';

const MAX_XP = 1e9;
const MAX_STREAK = 100000;
const MAX_COUNT = 1e7;
const MAX_ATTEMPTS = 1e6;
const MAX_RR = 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
  }
  return value;
}

export const DEFAULT_STATE = deepFreeze({
  schemaVersion: STATE_SCHEMA_VERSION,
  profile: {
    xp: 0,
    streakDays: 0,
    lastActiveDate: null,
    hearts: MAX_HEARTS,
    maxHearts: MAX_HEARTS,
    soundEnabled: true,
    colorblindCandles: false,
    sandboxUnlockAll: false,
  },
  progression: {
    unlockedUnitIds: [DEFAULT_FIRST_UNIT_ID],
    completedLessons: {},
    bossClearedUnitIds: [],
    attemptLog: [],
  },
  stats: {
    liquiditySpotted: 0,
    fvgsSpotted: 0,
    setupsCompleted: 0,
    bestSetupRR: 0,
  },
  badges: [],
});

// Ids the curriculum knows. Built once from the loaded content.
export function buildCurriculumIndex(units, badges = []) {
  const unitIds = [];
  const lessonKinds = new Map();
  for (const unit of units || []) {
    unitIds.push(unit.id);
    for (const lesson of unit.lessons || []) lessonKinds.set(lesson.id, lesson.type === 'boss' ? 'boss' : 'standard');
  }
  return Object.freeze({
    unitIds: Object.freeze(unitIds),
    firstUnitId: unitIds[0] || DEFAULT_FIRST_UNIT_ID,
    unitIdSet: new Set(unitIds),
    lessonKinds,
    badgeIds: new Set((badges || []).map((b) => b.id)),
  });
}

// A mutable copy of the defaults.
export function createDefaultState(index = null) {
  const state = structuredClone(DEFAULT_STATE);
  if (index) state.progression.unlockedUnitIds = [index.firstUnitId];
  return state;
}

export function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

// Non-negative number from a number or a numeric string; null when it is neither.
function toNonNegative(value) {
  let n = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(value)) n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toInt(value, min, max) {
  const n = toNonNegative(value);
  if (n === null) return null;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function isKnownId(id, known) {
  if (typeof id !== 'string' || FORBIDDEN_KEYS.has(id) || !ID_RE.test(id)) return false;
  return known ? known.has(id) : true;
}

function idList(value, known) {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const id of value) if (isKnownId(id, known) && !out.includes(id)) out.push(id);
  return out;
}

function lessonRecord(value) {
  if (!isPlainObject(value)) return null;
  const score = toNonNegative(value.bestScore);
  return {
    bestScore: score === null ? 0 : Math.min(1, score),
    attempts: toInt(value.attempts, 1, MAX_ATTEMPTS) ?? 1,
    masteryTier: toInt(value.masteryTier, 1, 3) ?? 1,
  };
}

function attemptEntry(value, lessonKnown) {
  if (!isPlainObject(value) || !isKnownId(value.lessonId, lessonKnown)) return null;
  const score = toNonNegative(value.score);
  return {
    lessonId: value.lessonId,
    score: score === null ? 0 : Math.min(1, score),
    passed: value.passed === true,
    date: isISODate(value.date) ? value.date : null,
  };
}

/**
 * @param {unknown} raw  parsed JSON (anything)
 * @param {ReturnType<typeof buildCurriculumIndex>|null} index  known ids; null = shape checks only
 * @returns {{ok: boolean, isSave: boolean, fromVersion: number|null, state: object, errors: string[]}}
 *   ok      false when raw is not an object or has an unsupported schemaVersion (state = defaults)
 *   isSave  true when raw has profile and progression objects (what Import requires)
 */
export function validateAndMigrate(raw, index = null) {
  const errors = [];
  const state = createDefaultState(index);
  if (!isPlainObject(raw)) {
    return { ok: false, isSave: false, fromVersion: null, state, errors: ['not a JSON object'] };
  }
  const version = raw.schemaVersion === undefined ? 1 : raw.schemaVersion;
  if (!SUPPORTED_VERSIONS.includes(version)) {
    return { ok: false, isSave: false, fromVersion: null, state,
      errors: [`unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}`] };
  }

  const unitKnown = index ? index.unitIdSet : null;
  const lessonKnown = index ? new Set(index.lessonKinds.keys()) : null;
  const badgeKnown = index ? index.badgeIds : null;

  // ---- profile
  const p = isPlainObject(raw.profile) ? raw.profile : {};
  if (raw.profile !== undefined && !isPlainObject(raw.profile)) errors.push('profile is not an object');
  const prof = state.profile;
  const xp = toInt(p.xp, 0, MAX_XP);
  if (xp !== null) prof.xp = xp; else if (p.xp !== undefined) errors.push('profile.xp dropped');
  prof.lastActiveDate = isISODate(p.lastActiveDate) ? p.lastActiveDate : null;
  const streak = toInt(p.streakDays, 0, MAX_STREAK);
  prof.streakDays = prof.lastActiveDate && streak !== null ? streak : 0;
  const hearts = toInt(p.hearts, 0, prof.maxHearts);
  if (hearts !== null) prof.hearts = hearts;
  for (const key of ['soundEnabled', 'colorblindCandles', 'sandboxUnlockAll']) {
    if (typeof p[key] === 'boolean') prof[key] = p[key];
  }

  // ---- progression
  const g = isPlainObject(raw.progression) ? raw.progression : {};
  const prog = state.progression;
  const unlocked = idList(g.unlockedUnitIds, unitKnown);
  if (unlocked) {
    const first = index ? index.firstUnitId : DEFAULT_FIRST_UNIT_ID;
    prog.unlockedUnitIds = unlocked.includes(first) ? unlocked : [first, ...unlocked];
  } else if (g.unlockedUnitIds !== undefined) errors.push('progression.unlockedUnitIds dropped');
  prog.bossClearedUnitIds = idList(g.bossClearedUnitIds, unitKnown) || [];
  if (isPlainObject(g.completedLessons)) {
    for (const [id, rec] of Object.entries(g.completedLessons)) {
      const clean = isKnownId(id, lessonKnown) ? lessonRecord(rec) : null;
      if (clean) prog.completedLessons[id] = clean; else errors.push(`completedLessons.${id} dropped`);
    }
  }
  if (Array.isArray(g.attemptLog)) {
    prog.attemptLog = g.attemptLog.map((a) => attemptEntry(a, lessonKnown)).filter(Boolean).slice(-ATTEMPT_LOG_LIMIT);
  }

  // ---- stats
  const s = isPlainObject(raw.stats) ? raw.stats : {};
  for (const key of ['liquiditySpotted', 'fvgsSpotted', 'setupsCompleted']) {
    const n = toInt(s[key], 0, MAX_COUNT);
    if (n !== null) state.stats[key] = n;
  }
  const rr = toNonNegative(s.bestSetupRR);
  if (rr !== null) state.stats.bestSetupRR = Math.min(MAX_RR, rr);

  // ---- badges
  state.badges = idList(raw.badges, badgeKnown) || [];

  return {
    ok: true,
    isSave: isPlainObject(raw.profile) && isPlainObject(raw.progression),
    fromVersion: version,
    state,
    errors,
  };
}
