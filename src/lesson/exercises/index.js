// One grader per exercise type (PLAN P3-03). A grader is pure: it reads the exercise and the
// learner's answer and returns { correct, why }. Scoring, hearts and XP are the player's job.
import { gradeMultipleChoice } from './multiple-choice.js';

function gradeChartSpotter(ex, session) {
  const idx = session.selectedCandle;
  return { correct: idx === ex.target.index, why: ex.explanation };
}

function gradeSequence(ex, session) {
  const chosen = session.seqChosen || [];
  const correct = chosen.length === ex.correctOrder.length &&
    chosen.every((val, i) => val === ex.correctOrder[i]);
  return { correct, why: ex.explanation };
}

function gradeTradeSetup(ex, session) {
  const { entry, sl, tp } = session.levels;
  const vr = ex.validRanges;
  const dirOk = ex.direction === 'long' ? (tp > entry && entry > sl) : (tp < entry && entry < sl);
  const entryOk = entry >= vr.entry[0] && entry <= vr.entry[1];
  const slOk = sl >= vr.sl[0] && sl <= vr.sl[1];
  const tpOk = tp >= vr.tp[0] && tp <= vr.tp[1];
  const rr = Math.abs(tp - entry) / Math.max(0.0001, Math.abs(entry - sl));
  const rrOk = rr >= vr.minRR;

  if (!dirOk) {
    return {
      correct: false,
      why: `Invalid ${ex.direction.toUpperCase()} direction: check Entry, Stop-Loss, and Take Profit ordering.`,
    };
  }
  if (!entryOk || !slOk || !tpOk) {
    return { correct: false, why: `One or more levels are outside the accepted zone. ${ex.explanation}` };
  }
  if (!rrOk) {
    return { correct: false, why: `R:R of 1:${rr.toFixed(2)} is below the required 1:${vr.minRR}. ${ex.explanation}` };
  }
  return { correct: true, why: `1:${rr.toFixed(2)} R:R! ${ex.explanation}`, rr };
}

// A price-line exercise (not used by the current 24 lessons; kept so the registry is complete
// for Phase 6). The learner places one or more horizontal levels and each must land inside its
// tolerance band.
function gradePriceLine(ex, session) {
  const placed = session.priceLines || [];
  const correct = ex.expected.every((want) => placed.some((p) => Math.abs(p - want.price) <= want.tolerance));
  return { correct, why: ex.explanation };
}

export const GRADERS = Object.freeze({
  multiple_choice: (ex, session) => gradeMultipleChoice(ex, session.selectedOption),
  chart_spotter: gradeChartSpotter,
  sequence: gradeSequence,
  trade_setup: gradeTradeSetup,
  price_line: gradePriceLine,
});

export const EXERCISE_TYPES = Object.freeze(Object.keys(GRADERS));

export function gradeExercise(ex, session) {
  const grader = GRADERS[ex.type];
  if (!grader) throw new RangeError(`no grader for exercise type "${ex.type}"`);
  return grader(ex, session);
}
