// Chart Detective "Quiz Me" grading and answer ledger [PURE] (CA-M2, PLAN P2-14).
// Every question (one bar of one data source) accepts ONE answer, right or wrong. The
// ledger remembers that answer, so re-selecting the bar shows the locked result instead
// of a fresh question, and XP is paid at most once, only when that first answer was right.
// Keys come from the bar's content (source + time + OHLC), not from a load counter, so
// re-fetching or re-importing the same bars cannot pay again.

export const QUIZ_OPTIONS = Object.freeze([
  'Liquidity Sweep (BSL/SSL)',
  'FVG / 50% CE Retest',
  'Structural BOS / MSS',
  'Internal Consolidation',
]);

// Same rule as the legacy quiz: an answer is right when the bar's diagnosis tags show it.
export function gradeConceptAnswer(answer, findingTags) {
  const tags = (findingTags || []).join(' ');
  const isSweep = tags.includes('SWEEP');
  const isFvg = tags.includes('TAP');
  const isBos = tags.includes('BOS');
  if (answer.includes('Sweep')) return isSweep;
  if (answer.includes('FVG')) return isFvg;
  if (answer.includes('BOS')) return isBos;
  if (answer.includes('Consolidation')) return !isSweep && !isFvg && !isBos;
  return false;
}

/**
 * Content-derived key of one quiz question.
 * @param {string} source  where the bars came from, e.g. 'live:BTCUSDT:15m', 'csv', 'demo'
 * @param {{openTime?: number, t?: string, o: number, h: number, l: number, c: number}} bar
 */
export function quizKey(source, bar) {
  const b = bar || {};
  const time = Number.isFinite(b.openTime) ? b.openTime : b.t;
  return [source, time, b.o, b.h, b.l, b.c].map(v => String(v)).join('|');
}

export function createQuizLedger() {
  const answers = new Map();
  return {
    // Remember the first answer to a question. Returns true only the first time.
    record(key, result) {
      if (answers.has(key)) return false;
      answers.set(key, Object.freeze({ ...result }));
      return true;
    },
    // The locked result of an answered question, or null.
    get: (key) => answers.get(key) || null,
    has: (key) => answers.has(key),
  };
}

/**
 * Record the first answer to a question (graded by the caller with gradeConceptAnswer).
 * `msg` is the feedback text shown again when the answered bar is re-selected.
 * @returns {{accepted: boolean, ok: boolean, payXp: boolean}}
 *   accepted false: the question was already answered (nothing changes, no XP)
 */
export function answerQuizQuestion(ledger, key, ok, msg = '') {
  if (!ledger.record(key, { ok: Boolean(ok), msg: String(msg) })) return { accepted: false, ok: ledger.get(key).ok, payXp: false };
  return { accepted: true, ok: Boolean(ok), payXp: Boolean(ok) };
}
