// P2-14: refill drill (CA-M1) and Detective quiz ledger (CA-M2).
import { test, assert } from './harness.js';
import { applyRefillResult, loseHeart } from '../../src/gamification/hearts.js';
import { QUIZ_OPTIONS, answerQuizQuestion, createQuizLedger, gradeConceptAnswer, quizKey } from '../../src/gamification/quiz.js';
import { REFILL_DRILL } from '../../src/config.js';
import { createDefaultState } from '../../src/core/schema.js';

const withHearts = (hearts, xp = 0) => {
  const s = createDefaultState();
  s.profile.hearts = hearts;
  s.profile.xp = xp;
  return s;
};

test('refill: all answers right with a heart missing -> +1 heart, +15 XP', () => {
  const { state, outcome } = applyRefillResult(withHearts(2), { correctCount: 2, total: 2 });
  assert.eq(outcome.reason, 'passed');
  assert.eq(state.profile.hearts, 3);
  assert.eq(state.profile.xp, REFILL_DRILL.xpReward);
  assert.eq(REFILL_DRILL.xpReward, 15);
});

test('refill: any wrong answer -> no heart, no XP (M1)', () => {
  for (const correct of [0, 1]) {
    const { state, outcome } = applyRefillResult(withHearts(2), { correctCount: correct, total: 2 });
    assert.eq(outcome.reason, 'failed');
    assert.eq(state.profile.hearts, 2);
    assert.eq(state.profile.xp, 0);
  }
});

test('refill at full hearts pays nothing (M1 farming)', () => {
  const { state, outcome } = applyRefillResult(withHearts(5, 40), { correctCount: 2, total: 2 });
  assert.eq(outcome.reason, 'full');
  assert.eq(state.profile.hearts, 5);
  assert.eq(state.profile.xp, 40);
});

test('refill from 0 hearts restores exactly one; empty drill never passes', () => {
  assert.eq(applyRefillResult(withHearts(0), { correctCount: 2, total: 2 }).state.profile.hearts, 1);
  assert.eq(applyRefillResult(withHearts(0), { correctCount: 0, total: 0 }).outcome.reason, 'failed');
});

test('applyRefillResult does not modify its input; loseHeart floors at 0', () => {
  const s = withHearts(2);
  applyRefillResult(s, { correctCount: 2, total: 2 });
  assert.eq(s.profile.hearts, 2);
  assert.eq(loseHeart(1), 0);
  assert.eq(loseHeart(0), 0);
  assert.eq(loseHeart(5), 4);
});

test('quiz grading follows the diagnosis tags (legacy rule)', () => {
  assert.eq(QUIZ_OPTIONS.length, 4);
  assert.ok(gradeConceptAnswer('Liquidity Sweep (BSL/SSL)', ['PREMIUM (>50%)', 'BSL SWEEP']));
  assert.ok(!gradeConceptAnswer('Liquidity Sweep (BSL/SSL)', ['PREMIUM (>50%)', 'CONSOLIDATION / INTERNAL']));
  assert.ok(gradeConceptAnswer('FVG / 50% CE Retest', ['DISCOUNT (<50%)', 'BISI TAP']));
  assert.ok(gradeConceptAnswer('Structural BOS / MSS', ['BULLISH BOS / MSS']));
  assert.ok(gradeConceptAnswer('Internal Consolidation', ['PREMIUM (>50%)', 'CONSOLIDATION / INTERNAL']));
  assert.ok(!gradeConceptAnswer('Internal Consolidation', ['BSL SWEEP']));
});

const BAR = { t: '09:45', o: 7316, h: 7320, l: 7309.5, c: 7318.5 };

test('quiz: the first answer locks the question; XP only for a right first answer (M2)', () => {
  const ledger = createQuizLedger();
  const key = quizKey('demo', BAR);
  assert.eq(JSON.stringify(answerQuizQuestion(ledger, key, false, 'no')), JSON.stringify({ accepted: true, ok: false, payXp: false }));
  // guessing again (e.g. after re-selecting the bar) is refused and never pays
  const again = answerQuizQuestion(ledger, key, true, 'yes');
  assert.ok(!again.accepted);
  assert.ok(!again.payXp);
  assert.eq(ledger.get(key).ok, false);
  assert.eq(ledger.get(key).msg, 'no');
  const other = quizKey('demo', { ...BAR, t: '10:00' });
  assert.ok(answerQuizQuestion(ledger, other, true).payXp);
  assert.ok(!answerQuizQuestion(ledger, other, true).payXp, 'a right answer pays once');
});

test('quiz keys come from bar content, not from a load counter (M2)', () => {
  // the same bar re-loaded (a new object, e.g. a second Fetch Live) is the same question
  assert.eq(quizKey('live:BTCUSDT:15m', { ...BAR, openTime: 1700000000000 }),
    quizKey('live:BTCUSDT:15m', { ...BAR, openTime: 1700000000000, t: 'other label' }));
  assert.eq(quizKey('demo', BAR), quizKey('demo', { ...BAR }));
  assert.ok(quizKey('demo', BAR) !== quizKey('csv', BAR), 'another source is another question');
  assert.ok(quizKey('demo', BAR) !== quizKey('demo', { ...BAR, c: 7318.75 }), 'other prices are another question');
  assert.ok(quizKey('live:BTCUSDT:15m', { ...BAR, openTime: 1 }) !== quizKey('live:BTCUSDT:15m', { ...BAR, openTime: 2 }));
});
