// P3-03: the pure lesson engine and one grader per exercise type.
import { test, assert } from './harness.js';
import * as engine from '../../src/lesson/engine.js';

const MC = {
  id: 'mc1', type: 'multiple_choice', prompt: 'pick',
  options: [
    { id: 'a', text: 'A', isCorrect: false, why: 'no' },
    { id: 'b', text: 'B', isCorrect: true, why: 'yes' },
  ],
};

const CHART = {
  id: 'c1', type: 'chart_spotter', prompt: 'tap',
  symbol: 'ES', candles: [{ t: '09:00' }, { t: '09:05' }, { t: '09:10' }],
  target: { kind: 'candle', index: 1 }, explanation: 'middle', statKey: 'liquiditySpotted',
};

const SEQ = {
  id: 's1', type: 'sequence', prompt: 'order',
  correctOrder: ['one', 'two', 'three'], explanation: 'that order',
};

const SETUP = {
  id: 't1', type: 'trade_setup', prompt: 'place', direction: 'long',
  candles: [{ t: '09:00', o: 100, h: 101, l: 99, c: 100 }],
  tickSize: 0.25,
  validRanges: { entry: [99, 101], sl: [95, 99], tp: [102, 110], minRR: 2 },
  explanation: 'ok',
};

function lesson(...exercises) {
  return { id: 'l1', title: 'Lesson', type: 'standard', xpReward: 20, exercises };
}

function fresh(...exercises) {
  if (!exercises.length) exercises = [MC];
  return engine.createSession({ unit: { id: 'unit_1' }, lesson: lesson(...exercises), seed: 42, hearts: 5 });
}

test('createSession starts at question 0 with clean answer state', () => {
  const s = fresh();
  assert.eq(s.index, 0);
  assert.eq(s.correctCount, 0);
  assert.eq(s.selectedOption, null);
  assert.eq(s.hearts, 5);
  assert.ok(!s.checked && !s.finished);
  assert.eq(engine.currentExercise(s).id, 'mc1');
});

test('answer actions are immutable', () => {
  const s = fresh();
  const s2 = engine.selectOption(s, 'b');
  assert.eq(s.selectedOption, null, 'the original session must not change');
  assert.eq(s2.selectedOption, 'b');
});

test('canSubmit follows the rules for each type', () => {
  assert.eq(engine.canSubmit(fresh()), false);
  assert.eq(engine.canSubmit(engine.selectOption(fresh(), 'a')), true);
  assert.eq(engine.canSubmit(fresh(CHART)), false);
  assert.eq(engine.canSubmit(engine.selectCandle(fresh(CHART), 0)), true);
  assert.eq(engine.canSubmit(fresh(SEQ)), false);
  let seq = fresh(SEQ);
  seq = engine.addSequenceItem(seq, 'one');
  seq = engine.addSequenceItem(seq, 'two');
  assert.eq(engine.canSubmit(seq), false);
  seq = engine.addSequenceItem(seq, 'three');
  assert.eq(engine.canSubmit(seq), true);
  seq = engine.removeSequenceItem(seq, 0);
  assert.eq(engine.canSubmit(seq), false);
  assert.eq(engine.canSubmit(fresh(SETUP)), false);
  let setup = fresh(SETUP);
  setup = engine.setLevel(setup, 'entry', 100);
  setup = engine.setLevel(setup, 'sl', 98);
  setup = engine.setLevel(setup, 'tp', 104);
  assert.eq(engine.canSubmit(setup), true);
});

test('multiple choice is graded by option id, not position', () => {
  const ok = engine.submitSession(engine.selectOption(fresh(), 'b'));
  assert.eq(ok.correct, true);
  assert.eq(ok.why, 'yes');
  assert.eq(ok.session.checked, true);
  const bad = engine.submitSession(engine.selectOption(fresh(), 'a'));
  assert.eq(bad.correct, false);
});

test('chart spotter marks the target and the wrong pick', () => {
  const good = engine.submitSession(engine.selectCandle(fresh(CHART), 1));
  assert.eq(good.correct, true);
  assert.eq(good.session.revealTarget, 1);
  assert.eq(good.session.wrongCandle, null);
  const bad = engine.submitSession(engine.selectCandle(fresh(CHART), 2));
  assert.eq(bad.correct, false);
  assert.eq(bad.session.wrongCandle, 2);
});

test('sequence needs every step in order', () => {
  let s = fresh(SEQ);
  for (const v of ['one', 'two', 'three']) s = engine.addSequenceItem(s, v);
  assert.eq(engine.submitSession(s).correct, true);
  let wrong = fresh(SEQ);
  for (const v of ['two', 'one', 'three']) wrong = engine.addSequenceItem(wrong, v);
  assert.eq(engine.submitSession(wrong).correct, false);
});

test('trade setup checks direction, zones and the policy R:R', () => {
  let good = fresh(SETUP);
  good = engine.setLevel(good, 'entry', 100);
  good = engine.setLevel(good, 'sl', 98);
  good = engine.setLevel(good, 'tp', 104);
  const graded = engine.submitSession(good);
  assert.eq(graded.correct, true, `good correct=${graded.correct} why=${graded.why} rr=${graded.rr}`);
  assert.eq(graded.rr, 2);
  assert.ok(/1:2\.00 R:R/.test(graded.why), `why=${graded.why}`);

  let tooSmall = fresh(SETUP);
  tooSmall = engine.setLevel(tooSmall, 'entry', 100);
  tooSmall = engine.setLevel(tooSmall, 'sl', 98);
  tooSmall = engine.setLevel(tooSmall, 'tp', 102);   // inside the zone, but only 1:1
  const small = engine.submitSession(tooSmall);
  assert.eq(small.correct, false, `small correct=${small.correct} why=${small.why} levels=${JSON.stringify(tooSmall.levels)}`);
  assert.ok(/below the required 1:2/.test(small.why), `why=${small.why}`);

  let inverted = fresh(SETUP);
  inverted = engine.setLevel(inverted, 'entry', 100);
  inverted = engine.setLevel(inverted, 'sl', 102);
  inverted = engine.setLevel(inverted, 'tp', 104);
  assert.ok(/Invalid LONG direction/.test(engine.submitSession(inverted).why), `why=${engine.submitSession(inverted).why}`);
});

test('scoreAnswer adds combo XP once and only counts stats on a correct answer', () => {
  const xp = (combo) => (combo >= 2 ? 15 : 10);
  let s = fresh(CHART);
  s = engine.selectCandle(s, 1);
  const g = engine.submitSession(s);
  s = engine.scoreAnswer(g.session, { correct: true, statKey: 'liquiditySpotted' }, { xpForCombo: xp });
  assert.eq(s.correctCount, 1);
  assert.eq(s.combo, 1);
  assert.eq(s.xpEarned, 10);
  assert.eq(s.stats.liquiditySpotted, 1);

  let w = engine.submitSession(engine.selectCandle(fresh(CHART), 0));
  w = engine.scoreAnswer(w.session, { correct: false, statKey: 'liquiditySpotted' }, { xpForCombo: xp });
  assert.eq(w.wrongCount, 1);
  assert.eq(w.combo, 0);
  assert.eq(w.xpEarned, 0);
  assert.eq(w.stats.liquiditySpotted, 0);
});

test('advanceSession resets transient state and reports the end of the lesson', () => {
  let s = fresh(MC, MC);
  s = engine.submitSession(engine.selectOption(s, 'b')).session;
  const next = engine.advanceSession(s);
  assert.eq(next.done, false, `next.done=${next.done}`);
  assert.eq(next.session.index, 1);
  assert.eq(next.session.checked, false);
  assert.eq(next.session.selectedOption, null);
  const end = engine.advanceSession(engine.submitSession(engine.selectOption(next.session, 'b')).session);
  assert.eq(end.done, true);
  assert.eq(end.session.finished, false, `finished=${end.session.finished} index=${end.session.index}`);
});

test('option order is stable for a seed and differs across seeds', () => {
  const s = fresh({
    ...MC,
    options: [
      { id: 'a', text: 'A', isCorrect: true, why: '' },
      { id: 'b', text: 'B', isCorrect: false, why: '' },
      { id: 'c', text: 'C', isCorrect: false, why: '' },
      { id: 'd', text: 'D', isCorrect: false, why: '' },
    ],
  });
  const a = engine.displayedOptions(s, engine.currentExercise(s)).map((o) => o.id).join('');
  const b = engine.displayedOptions(s, engine.currentExercise(s)).map((o) => o.id).join('');
  assert.eq(a, b);
  const other = engine.createSession({ unit: { id: 'u' }, lesson: s.lesson, seed: 7, hearts: 5 });
  const c = engine.displayedOptions(other, engine.currentExercise(other)).map((o) => o.id).join('');
  assert.ok(a !== c || a.length === 1, 'different seeds should usually reorder');
});
