// P2-14: seeded Fisher-Yates MC shuffle graded by option id (CA-M3).
import { test, assert } from './harness.js';
import { hashSeed, mulberry32, shuffle } from '../../src/core/rng.js';
import { gradeMultipleChoice, orderOptions } from '../../src/lesson/exercises/multiple-choice.js';

const OPTS = [
  { id: 'a', text: 'A', isCorrect: true, why: 'right' },
  { id: 'b', text: 'B', isCorrect: false, why: 'wrong b' },
  { id: 'c', text: 'C', isCorrect: false, why: 'wrong c' },
  { id: 'd', text: 'D', isCorrect: false, why: 'wrong d' },
];

test('same seed -> same order (a re-render does not reshuffle)', () => {
  const a = orderOptions(OPTS, '12345:0:u1_l1_e1').map((o) => o.id);
  const b = orderOptions(OPTS, '12345:0:u1_l1_e1').map((o) => o.id);
  assert.deepEq(a, b);
});

test('the shuffle is a permutation and leaves the input untouched', () => {
  const before = OPTS.map((o) => o.id).join('');
  const out = orderOptions(OPTS, 'seed');
  assert.eq(out.length, 4);
  assert.deepEq(out.map((o) => o.id).sort(), ['a', 'b', 'c', 'd']);
  assert.eq(OPTS.map((o) => o.id).join(''), before);
});

test('different seeds give different orders; the correct option is not stuck in slot 1', () => {
  const firstSlot = { a: 0, b: 0, c: 0, d: 0 };
  const orders = new Set();
  for (let i = 0; i < 4000; i++) {
    const ids = orderOptions(OPTS, `${i}:0:ex`).map((o) => o.id);
    firstSlot[ids[0]] += 1;
    orders.add(ids.join(''));
  }
  assert.eq(orders.size, 24, 'all 24 permutations should occur');
  for (const [id, n] of Object.entries(firstSlot)) {
    assert.ok(n > 800 && n < 1200, `option ${id} first ${n}/4000 times (expected about 1000)`);
  }
});

test('Fisher-Yates is unbiased over positions (chi-square-ish bound)', () => {
  const rng = mulberry32(hashSeed('bias-check'));
  const counts = Array.from({ length: 5 }, () => Array(5).fill(0));
  for (let i = 0; i < 10000; i++) {
    shuffle([0, 1, 2, 3, 4], rng).forEach((v, pos) => { counts[v][pos] += 1; });
  }
  for (const row of counts) for (const n of row) assert.ok(n > 1800 && n < 2200, `cell ${n}`);
});

test('mulberry32 and hashSeed are deterministic, in range', () => {
  assert.eq(hashSeed('abc'), hashSeed('abc'));
  assert.notEq(hashSeed('abc'), hashSeed('abd'));
  const r = mulberry32(42);
  for (let i = 0; i < 1000; i++) { const x = r(); assert.ok(x >= 0 && x < 1); }
  assert.eq(mulberry32(7)(), mulberry32(7)());
});

test('grading is by option id, whatever the displayed position', () => {
  const ex = { options: OPTS };
  assert.deepEq(gradeMultipleChoice(ex, 'a'), { correct: true, why: 'right' });
  assert.deepEq(gradeMultipleChoice(ex, 'c'), { correct: false, why: 'wrong c' });
  assert.deepEq(gradeMultipleChoice(ex, null), { correct: false, why: '' });
  assert.deepEq(gradeMultipleChoice(ex, 'zz'), { correct: false, why: '' });
});
