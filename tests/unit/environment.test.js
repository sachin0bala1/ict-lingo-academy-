// Environment checks the planned pure modules rely on (PLAN §3.1 "Time"):
// times are shown with Intl.DateTimeFormat in America/New_York, never a fixed
// UTC-5 offset. These assert the browser's IANA tz data handles US DST.
// US DST 2026: starts Sun 2026-03-08 02:00 local (07:00 UTC), ends Sun 2026-11-01 02:00 local (06:00 UTC).
import { test, assert } from './harness.js';

const nyHour = (iso) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(iso));

test('America/New_York is available', () => {
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York' }).resolvedOptions().timeZone;
  assert.eq(tz, 'America/New_York');
});

test('spring-forward 2026-03-08: 06:30Z is 01:30 EST, 07:30Z is 03:30 EDT', () => {
  assert.eq(nyHour('2026-03-08T06:30:00Z'), '01:30');
  assert.eq(nyHour('2026-03-08T07:30:00Z'), '03:30');
});

test('fall-back 2026-11-01: 05:30Z is 01:30 EDT, 06:30Z is 01:30 EST', () => {
  assert.eq(nyHour('2026-11-01T05:30:00Z'), '01:30');
  assert.eq(nyHour('2026-11-01T06:30:00Z'), '01:30');
});

test('structuredClone and Object.freeze exist (schema.js plan)', () => {
  const frozen = Object.freeze({ a: [1] });
  const copy = structuredClone(frozen);
  assert.ok(!Object.isFrozen(copy));
  assert.deepEq(copy, { a: [1] });
});
