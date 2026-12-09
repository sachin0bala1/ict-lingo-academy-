// Lesson engine (PLAN P3-03): a pure session reducer plus the answer state each exercise
// type needs. The player owns the DOM, audio, hearts and XP; this module owns the state
// machine, so it can be unit-tested without a browser.
//
// Every exported action returns a NEW session object; nothing here mutates its argument.
import { gradeExercise } from './exercises/index.js';
import { orderOptions } from './exercises/multiple-choice.js';

export const EMPTY_LEVELS = Object.freeze({ entry: null, sl: null, tp: null });

export function createSession({ unit, lesson, isPracticeRefill = false, seed, hearts }) {
  return {
    unit,
    lesson,
    isPracticeRefill,
    seed: seed >>> 0,
    index: 0,
    correctCount: 0,
    wrongCount: 0,
    combo: 0,
    xpEarned: 0,
    hearts,
    checked: false,
    finished: false,
    showGuide: false,
    // Stats collected during this attempt; kept only if the attempt passes (CA-B1).
    stats: { liquiditySpotted: 0, fvgsSpotted: 0, setupsCompleted: 0, bestSetupRR: 0 },
    // Per-exercise transient state.
    selectedOption: null,
    selectedCandle: null,
    revealTarget: null,
    wrongCandle: null,
    seqChosen: [],
    shuffledSeq: null,
    setupStep: 'entry',
    levels: { ...EMPTY_LEVELS },
    priceLines: [],
  };
}

export function currentExercise(session) {
  return session ? session.lesson.exercises[session.index] : undefined;
}

export function displayedOptions(session, ex) {
  return orderOptions(ex.options, `${session.seed}:${session.index}:${ex.id}`);
}

// ------------------------------------------------------------------ answer actions
const patch = (session, changes) => ({ ...session, ...changes });

export function selectOption(session, optionId) {
  return session.checked ? session : patch(session, { selectedOption: optionId });
}

export function selectCandle(session, index) {
  return session.checked ? session : patch(session, { selectedCandle: index });
}

export function addSequenceItem(session, value) {
  if (session.checked) return session;
  return patch(session, { seqChosen: [...session.seqChosen, value] });
}

export function removeSequenceItem(session, index) {
  if (session.checked) return session;
  const next = [...session.seqChosen];
  next.splice(index, 1);
  return patch(session, { seqChosen: next });
}

export function setSetupStep(session, step) {
  return session.checked ? session : patch(session, { setupStep: step });
}

export function setLevel(session, step, price) {
  if (session.checked) return session;
  const levels = { ...session.levels, [step]: price };
  let nextStep = session.setupStep;
  if (step === 'entry' && levels.sl === null) nextStep = 'sl';
  else if (step === 'sl' && levels.tp === null) nextStep = 'tp';
  return patch(session, { levels, setupStep: nextStep });
}

export function addPriceLine(session, price) {
  if (session.checked) return session;
  return patch(session, { priceLines: [...session.priceLines, price] });
}

export function toggleGuide(session) {
  return patch(session, { showGuide: !session.showGuide });
}

/** Can the Check button run? (Same rules the player used inline.) */
export function canSubmit(session) {
  if (!session || session.checked || session.finished) return false;
  const ex = currentExercise(session);
  if (!ex) return false;
  switch (ex.type) {
    case 'multiple_choice': return Boolean(session.selectedOption);
    case 'chart_spotter': return session.selectedCandle !== null;
    case 'sequence': return session.seqChosen.length === ex.correctOrder.length;
    case 'trade_setup': return session.levels.entry !== null && session.levels.sl !== null && session.levels.tp !== null;
    case 'price_line': return session.priceLines.length > 0;
    default: return false;
  }
}

/**
 * Grade the current answer. Returns { session, correct, why, statKey }.
 * The session is marked checked; hearts/XP are the caller's responsibility.
 */
export function submitSession(session) {
  if (!session || session.checked || session.finished) {
    return { session, correct: false, why: '', graded: false };
  }
  const ex = currentExercise(session);
  if (!ex) return { session, correct: false, why: '', graded: false };
  const graded = gradeExercise(ex, session);
  const next = patch(session, {
    checked: true,
    revealTarget: ex.type === 'chart_spotter' ? ex.target.index : session.revealTarget,
    wrongCandle: ex.type === 'chart_spotter' && !graded.correct ? session.selectedCandle : session.wrongCandle,
  });
  return { session: next, correct: graded.correct, why: graded.why, rr: graded.rr, statKey: ex.statKey, graded: true };
}

/** Apply the scoring side effects (combo, XP, counts, stats) after a graded answer. */
export function scoreAnswer(session, { correct, rr, statKey }, { xpForCombo }) {
  const next = patch(session, {
    correctCount: session.correctCount + (correct ? 1 : 0),
    wrongCount: session.wrongCount + (correct ? 0 : 1),
    combo: correct ? session.combo + 1 : 0,
    xpEarned: session.xpEarned + (correct ? xpForCombo(correct ? session.combo + 1 : 0) : 0),
    stats: { ...session.stats },
  });
  if (correct && statKey && Object.hasOwn(next.stats, statKey)) next.stats[statKey] += 1;
  if (correct && rr !== undefined) {
    next.stats.setupsCompleted += 1;
    if (rr > next.stats.bestSetupRR) next.stats.bestSetupRR = rr;
  }
  return next;
}

/** Move to the next exercise, or mark the attempt finished. */
export function advanceSession(session) {
  if (!session || !session.checked || session.finished) return { session, done: Boolean(session && session.finished) };
  const index = session.index + 1;
  if (index >= session.lesson.exercises.length) {
    // `finished` is set by the player's finishLesson(), which owns the result dialog and the
    // completion record; the engine only signals that there is no next exercise.
    return { session: patch(session, { index }), done: true };
  }
  return {
    session: patch(session, {
      index,
      checked: false,
      selectedOption: null,
      selectedCandle: null,
      revealTarget: null,
      wrongCandle: null,
      seqChosen: [],
      shuffledSeq: null,
      setupStep: 'entry',
      levels: { ...EMPTY_LEVELS },
      priceLines: [],
    }),
    done: false,
  };
}
