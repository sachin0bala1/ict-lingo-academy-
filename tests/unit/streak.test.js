// P2-14: gamification/streak.js + core/dates.js (CA-M5). US DST 2026: Mar 8 and Nov 1.
import { test, assert } from './harness.js';
import { effectiveStreak, nextStreak } from '../../src/gamification/streak.js';
import { dayDiff, isISODate, localISODate } from '../../src/core/dates.js';

test('fresh user (0 / null): first passed lesson gives streak 1 (M5a)', () => {
  assert.deepEq(nextStreak({ streakDays: 0, lastActiveDate: null }, '2026-12-08'), { streakDays: 1, lastActiveDate: '2026-12-08' });
});

test('same day keeps the streak (at least 1)', () => {
  assert.deepEq(nextStreak({ streakDays: 4, lastActiveDate: '2026-12-08' }, '2026-12-08'), { streakDays: 4, lastActiveDate: '2026-12-08' });
  assert.deepEq(nextStreak({ streakDays: 0, lastActiveDate: '2026-12-08' }, '2026-12-08').streakDays, 1);
});

test('next day adds one, a gap restarts at 1', () => {
  assert.eq(nextStreak({ streakDays: 4, lastActiveDate: '2026-12-07' }, '2026-12-08').streakDays, 5);
  assert.deepEq(nextStreak({ streakDays: 4, lastActiveDate: '2026-12-05' }, '2026-12-08'), { streakDays: 1, lastActiveDate: '2026-12-08' });
});

test('DST spring-forward (2026-03-08) and fall-back (2026-11-01) are one day each', () => {
  assert.eq(dayDiff('2026-03-07', '2026-03-08'), 1);
  assert.eq(dayDiff('2026-03-08', '2026-03-09'), 1);
  assert.eq(dayDiff('2026-10-31', '2026-11-01'), 1);
  assert.eq(dayDiff('2026-11-01', '2026-11-02'), 1);
  assert.eq(nextStreak({ streakDays: 2, lastActiveDate: '2026-03-07' }, '2026-03-08').streakDays, 3);
  assert.eq(nextStreak({ streakDays: 2, lastActiveDate: '2026-11-01' }, '2026-11-02').streakDays, 3);
});

test('year rollover and leap day', () => {
  assert.eq(dayDiff('2026-12-31', '2027-01-01'), 1);
  assert.eq(nextStreak({ streakDays: 9, lastActiveDate: '2026-12-31' }, '2027-01-01').streakDays, 10);
  assert.eq(dayDiff('2028-02-28', '2028-03-01'), 2);
  assert.ok(isISODate('2028-02-29'));
  assert.ok(!isISODate('2027-02-29'));
});

test('a clock moving backwards is ignored (streak and date kept)', () => {
  assert.deepEq(nextStreak({ streakDays: 6, lastActiveDate: '2026-12-08' }, '2026-12-06'), { streakDays: 6, lastActiveDate: '2026-12-08' });
});

test('effectiveStreak: shown as 0 once a day was missed (M5b), kept today/yesterday', () => {
  assert.eq(effectiveStreak({ streakDays: 12, lastActiveDate: '2026-10-01' }, '2026-12-08'), 0);
  assert.eq(effectiveStreak({ streakDays: 12, lastActiveDate: '2026-12-08' }, '2026-12-08'), 12);
  assert.eq(effectiveStreak({ streakDays: 12, lastActiveDate: '2026-12-07' }, '2026-12-08'), 12);
  assert.eq(effectiveStreak({ streakDays: 12, lastActiveDate: '2026-12-06' }, '2026-12-08'), 0);
  assert.eq(effectiveStreak({ streakDays: 0, lastActiveDate: null }, '2026-12-08'), 0);
  assert.eq(effectiveStreak({ streakDays: 3, lastActiveDate: '2026-12-09' }, '2026-12-08'), 3);
  assert.eq(effectiveStreak({ streakDays: 1, lastActiveDate: '2026-11-01' }, '2026-11-02'), 1);
});

test('localISODate uses the local calendar day', () => {
  assert.eq(localISODate(new Date(2026, 2, 8, 0, 30)), '2026-03-08');
  assert.eq(localISODate(new Date(2026, 10, 1, 23, 59)), '2026-11-01');
});

test('dayDiff rejects malformed dates', () => {
  assert.throws(() => dayDiff('2026-13-01', '2026-12-01'), RangeError);
});
