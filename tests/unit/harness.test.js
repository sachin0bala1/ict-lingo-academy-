// Smoke tests for the unit-test harness itself (P2-05). If these fail, no
// other unit result can be trusted.
import { test, assert, AssertionError } from './harness.js';

test('eq passes on identical primitives and uses Object.is', () => {
  assert.eq(1 + 1, 2);
  assert.eq('a', 'a');
  assert.eq(NaN, NaN);
  assert.throws(() => assert.eq(0, -0), AssertionError);
});

test('eq fails with a readable message', () => {
  const err = assert.throws(() => assert.eq('100' + 65, 165), AssertionError);
  assert.ok(err.message.includes('"10065"'), `message was: ${err.message}`);
});

test('deepEq compares nested objects, arrays, dates', () => {
  assert.deepEq({ a: [1, { b: 2 }], d: new Date(0) }, { a: [1, { b: 2 }], d: new Date(0) });
  assert.throws(() => assert.deepEq({ a: [1, 2] }, { a: [1, 2, 3] }), AssertionError);
  assert.throws(() => assert.deepEq({ a: undefined }, {}), AssertionError);
  assert.throws(() => assert.deepEq([1], { 0: 1, length: 1 }), AssertionError);
});

test('close tolerates floating-point error only within eps', () => {
  assert.close(0.1 + 0.2, 0.3, 1e-12);
  assert.throws(() => assert.close(0.1 + 0.2, 0.31, 1e-12), AssertionError);
});

test('throws checks message substring, regex and error class', () => {
  assert.throws(() => { throw new TypeError('bad xp'); }, 'bad');
  assert.throws(() => { throw new TypeError('bad xp'); }, /xp$/);
  assert.throws(() => { throw new TypeError('bad xp'); }, TypeError);
  assert.throws(() => assert.throws(() => {}), AssertionError);
});

test('async tests are awaited', async () => {
  const v = await new Promise((r) => setTimeout(() => r(42), 10));
  assert.eq(v, 42);
  await assert.rejects(Promise.reject(new Error('nope')), 'nope');
});
