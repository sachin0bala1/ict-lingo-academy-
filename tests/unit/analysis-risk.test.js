// P3-02: position sizing and drawdown maths used by the Vault calculator.
import { test, assert } from './harness.js';
import { positionSize, rMultiple, streakDrawdown } from '../../src/analysis/risk.js';

test('positionSize floors the contract count and never exceeds the budget', () => {
  const r = positionSize({ equity: 50000, riskPct: 1, pointValue: 50, stopPoints: 5 });
  assert.eq(r.maxRiskUsd, 500);
  assert.eq(r.riskPerContractUsd, 250);
  assert.eq(r.contracts, 2);
  assert.eq(r.plannedRiskUsd, 500);
  assert.eq(r.unusedUsd, 0);
});

test('positionSize reports 0 contracts instead of rounding up (CA-m3)', () => {
  const r = positionSize({ equity: 1000, riskPct: 1, pointValue: 50, stopPoints: 10 });
  assert.eq(r.contracts, 0);
  assert.eq(r.plannedRiskUsd, 0);
  assert.eq(r.unusedUsd, 10);
});

test('positionSize treats 0% risk as 0, not the default', () => {
  const r = positionSize({ equity: 50000, riskPct: 0, pointValue: 50, stopPoints: 5 });
  assert.eq(r.maxRiskUsd, 0);
  assert.eq(r.contracts, 0);
});

test('positionSize handles nonsense input without NaN', () => {
  for (const input of [
    { equity: NaN, riskPct: 1, pointValue: 50, stopPoints: 5 },
    { equity: 1000, riskPct: -2, pointValue: 50, stopPoints: 5 },
    { equity: 1000, riskPct: 1, pointValue: 0, stopPoints: 5 },
    { equity: 1000, riskPct: 1, pointValue: 50, stopPoints: 0 },
  ]) {
    const r = positionSize(input);
    assert.ok(Number.isFinite(r.maxRiskUsd) && Number.isFinite(r.contracts));
    assert.ok(r.contracts >= 0);
  }
});

test('streakDrawdown compounds losses and recovery', () => {
  const d = streakDrawdown(1, 10);
  assert.ok(Math.abs(d.drawdownPct - 9.5617) < 0.001, String(d.drawdownPct));
  assert.ok(Math.abs(d.recoveryPct - 10.5728) < 0.01, String(d.recoveryPct));
  const zero = streakDrawdown(0, 10);
  assert.eq(zero.drawdownPct, 0);
  assert.eq(zero.recoveryPct, 0);
});

test('rMultiple is signed and safe on zero risk', () => {
  assert.eq(rMultiple(100, 95, 110), 2);
  assert.eq(rMultiple(100, 105, 90), 2);
  assert.eq(rMultiple(100, 100, 110), null);
});
