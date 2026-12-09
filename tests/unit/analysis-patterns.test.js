// P3-09: analysis/patterns.js (CA-M14, CA-m16): confirmed swings, FVG mitigation states, bearish OB,
// liquidity levels, and no-lookahead checks (truncate the data at t and compare).
import { test, assert } from './harness.js';
import {
  PATTERN_NOTES, PATTERN_RULES, analyze, atrSeries, detectFVGs, detectOrderBlocks, detectSwings, equilibrium,
  fvgStateRank, liquidityLevels,
} from '../../src/analysis/patterns.js';
import { mulberry32 } from '../../src/core/rng.js';

const B = (o, h, l, c, t) => ({ t, o, h, l, c });
const withT = (bars, step = 300) => bars.map((b, i) => ({ ...b, t: 1796745600 + i * step }));

// Bullish FVG at bar 2 (zone 101..103, CE 102), then filled step by step and finally inverted.
const FVG_BARS = withT([
  B(100, 101, 99, 100.5),
  B(101, 104, 100.8, 103.8),
  B(103.8, 105, 103, 104.5), // low 103 > high[0] 101 -> bullish FVG
  B(104.5, 105, 102.5, 104), // enters the zone (low <= 103)
  B(104, 104.2, 101.9, 103), // reaches CE 102
  B(103, 103.5, 100.9, 101.5), // touches the far edge 101 (filled), closes inside
  B(101.5, 102, 100, 100.5), // closes below 101 -> inverted
]);

function randomWalk(n, seed) {
  const rnd = mulberry32(seed);
  const q = (x) => Math.round(x * 4) / 4;
  const out = [];
  let c = 7300;
  for (let i = 0; i < n; i++) {
    const o = c;
    const close = q(o + (rnd() - 0.5) * 12);
    const h = q(Math.max(o, close) + rnd() * 4);
    const l = q(Math.min(o, close) - rnd() * 4);
    out.push({ t: 1796745600 + i * 300, o, h, l, c: close });
    c = close;
  }
  return out;
}

// ------------------------------------------------------------------ FVG
test('FVG geometry mirrors backtest/src/detect.py fvgs() (bullish and bearish)', () => {
  const f = detectFVGs(FVG_BARS).find((x) => x.id === 'fvg@2');
  assert.eq(f.direction, 'bullish');
  assert.deepEq([f.top, f.bottom, f.ce, f.size, f.near, f.far, f.c1Ext], [103, 101, 102, 2, 103, 101, 99]);
  assert.deepEq(f.indices, [0, 1, 2]);
  assert.eq(f.knownAt, 2);
  assert.eq(f.lag, 0);
  const bear = detectFVGs(withT([B(110, 111, 108, 108.5), B(108.5, 109, 105, 105.5), B(105.5, 106, 104, 104.5)]));
  assert.eq(bear.length, 1);
  assert.deepEq([bear[0].direction, bear[0].top, bear[0].bottom, bear[0].near, bear[0].far, bear[0].c1Ext], ['bearish', 108, 106, 106, 108, 111]);
});

test('FVG mitigation states as of each bar: untouched -> partially_filled -> ce_reached -> filled -> inverted (m16)', () => {
  const states = [2, 3, 4, 5, 6].map((t) => detectFVGs(FVG_BARS, { asOf: t }).find((x) => x.id === 'fvg@2'));
  assert.deepEq(states.map((s) => s.state), ['untouched', 'partially_filled', 'ce_reached', 'filled', 'inverted']);
  assert.deepEq(states.map((s) => s.unmitigated), [true, true, false, false, false]);
  const last = states[4];
  assert.deepEq([last.enteredAt, last.ceAt, last.filledAt, last.invertedAt, last.stateAsOf], [3, 4, 5, 6, 6]);
  assert.ok(fvgStateRank('inverted') > fvgStateRank('untouched'));
  assert.eq(detectFVGs(FVG_BARS, { asOf: 1 }).length, 0, 'not known before the close of bar 2');
});

test('FVG contiguity check only with intervalSec (detect.py requires contiguous bars)', () => {
  const gapped = FVG_BARS.slice(0, 3).map((b, i) => ({ ...b, t: [0, 300, 4000][i] }));
  assert.eq(detectFVGs(gapped).length, 1);
  assert.eq(detectFVGs(gapped, { intervalSec: 300 }).length, 0);
  assert.eq(detectFVGs(FVG_BARS.slice(0, 3), { intervalSec: 300 }).length, 1);
});

test('ATR mirrors backtest/src/data.py atr(): simple mean of 14 true ranges incl. the current bar', () => {
  const bars = randomWalk(20, 7);
  const a = atrSeries(bars, 14);
  assert.eq(a[12], null);
  const tr = bars.map((b, i) => (i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c))));
  assert.close(a[13], tr.slice(0, 14).reduce((x, y) => x + y, 0) / 14, 1e-9);
  assert.close(a[19], tr.slice(6, 20).reduce((x, y) => x + y, 0) / 14, 1e-9);
});

// ------------------------------------------------------------------ swings
test('swings are confirmed only n bars later; left side strict, right side allows equal highs (detect.py pivots)', () => {
  const highs = [1, 2, 3, 5, 5, 4, 3, 2, 1];
  const bars = withT(highs.map((h) => B(h - 0.5, h, h - 1, h - 0.25)));
  assert.deepEq(detectSwings(bars, { n: 2, asOf: 4 }).filter((s) => s.kind === 'high'), [], 'bar 3 not confirmed yet at bar 4');
  const sw = detectSwings(bars, { n: 2, asOf: 5 }).filter((s) => s.kind === 'high');
  assert.deepEq(sw.map((s) => [s.index, s.knownAt, s.lag, s.price]), [[3, 5, 2, 5]]);
  assert.eq(detectSwings(bars, { n: 2 }).filter((s) => s.kind === 'high').length, 1, 'the second equal high is not a swing');
});

test('CA-M14 repro: a steadily rising series has no confirmed swing highs, so nothing is called a BOS', () => {
  const bars = withT(Array.from({ length: 30 }, (_, i) => B(100 + i, 101.5 + i, 99.5 + i, 101 + i)));
  const a = analyze(bars);
  assert.eq(a.swings.length, 0);
  assert.eq(a.liquidity.filter((x) => x.status === 'broken').length, 0);
});

// ------------------------------------------------------------------ order blocks
test('order blocks: bullish and bearish, known one bar late and labelled as using the next bar', () => {
  const bars = withT([
    B(100, 100.5, 98.8, 99), // down-close, body 1
    B(99, 101.5, 98.9, 101.2), // up-close, body 2.2 > 1.4 x 1 -> bullish OB at 0
    B(101.2, 102, 101, 101.8), // up-close, body 0.6
    B(101.8, 101.9, 100.5, 100.6), // down-close, body 1.2 > 0.84 -> bearish OB at 2
  ]);
  const obs = detectOrderBlocks(bars);
  assert.deepEq(obs.map((o) => [o.direction, o.index, o.knownAt, o.usesFutureBar]), [['bullish', 0, 1, true], ['bearish', 2, 3, true]]);
  assert.deepEq([obs[1].top, obs[1].bottom, obs[1].bodyTop, obs[1].bodyBottom], [102, 101, 101.8, 101.2]);
  assert.eq(detectOrderBlocks(bars, { asOf: 2 }).length, 1, 'the bearish OB needs bar 3');
  assert.ok(PATTERN_RULES.orderBlock.includes('not a sourced ICT definition'));
});

// ------------------------------------------------------------------ liquidity
test('liquidity at confirmed swings: swept (closes back inside) vs broken (closes beyond)', () => {
  const highs = [1, 2, 3, 6, 4, 3, 2, 6.5, 5, 4, 3, 7];
  const closes = [0.8, 1.8, 2.8, 5.5, 3.5, 2.5, 1.5, 5.8, 4.5, 3.5, 2.5, 6.9];
  const bars = withT(highs.map((h, i) => B(closes[i] - 0.2, h, Math.min(closes[i] - 0.2, closes[i]) - 0.5, closes[i])));
  const bsl = liquidityLevels(bars, { n: 3 }).filter((x) => x.side === 'buy');
  assert.deepEq(bsl.map((x) => [x.swingIndex, x.knownAt, x.price, x.status, x.takenAt]), [[3, 6, 6, 'swept', 7], [7, 10, 6.5, 'broken', 11]]);
  assert.eq(liquidityLevels(bars, { n: 3, asOf: 6 })[0].status, 'resting', 'not yet taken at bar 6');
  assert.eq(bsl[0].label, 'BSL');
});

// ------------------------------------------------------------------ range
test('equilibrium uses bars up to asOf only (panel and X-Ray share one definition)', () => {
  const bars = withT([B(10, 12, 9, 11), B(11, 13, 10, 12), B(12, 20, 11, 19)]);
  assert.deepEq(equilibrium(bars, { asOf: 1 }), { high: 13, low: 9, eq: 11, from: 0, asOf: 1, zone: 'premium' });
  assert.eq(equilibrium(bars).high, 20);
  assert.eq(equilibrium(bars, { asOf: 1, from: 2 }), null);
});

// ------------------------------------------------------------------ no look-ahead
test('no look-ahead: analyze(bars.slice(0, t+1)) equals analyze(bars, {asOf: t}) for every t', () => {
  const bars = randomWalk(120, 20261208);
  for (let t = 0; t < bars.length; t++) {
    assert.deepEq(analyze(bars.slice(0, t + 1)), analyze(bars, { asOf: t }), `t=${t}`);
  }
});

test('no look-ahead: what is known at t never changes later (only FVG/liquidity states advance)', () => {
  const bars = randomWalk(150, 42);
  const full = analyze(bars);
  const geom = (f) => [f.id, f.direction, f.top, f.bottom, f.ce, f.knownAt];
  let checked = 0;
  for (const t of [10, 37, 64, 99, 149]) {
    const at = analyze(bars.slice(0, t + 1));
    assert.deepEq(at.fvgs.map(geom), full.fvgs.filter((f) => f.knownAt <= t).map(geom), `fvgs t=${t}`);
    assert.deepEq(at.swings, full.swings.filter((s) => s.knownAt <= t), `swings t=${t}`);
    assert.deepEq(at.orderBlocks, full.orderBlocks.filter((o) => o.knownAt <= t), `OBs t=${t}`);
    for (const f of at.fvgs) {
      const later = full.fvgs.find((x) => x.id === f.id);
      assert.ok(fvgStateRank(later.state) >= fvgStateRank(f.state), `${f.id} state went backwards`);
      if (f.filledAt !== null) assert.eq(later.filledAt, f.filledAt);
      for (const k of ['enteredAt', 'ceAt', 'filledAt', 'invertedAt']) if (f[k] !== null) assert.ok(f[k] <= t, `${f.id}.${k} after t`);
    }
    for (const lv of at.liquidity) if (lv.takenAt !== null) assert.ok(lv.takenAt <= t);
    checked += at.fvgs.length + at.swings.length;
  }
  assert.ok(checked > 20, `the random walk should produce patterns (got ${checked})`);
  assert.ok(full.fvgs.every((f) => f.knownAt === f.index) && full.swings.every((s) => s.knownAt === s.index + 3));
});

test('PATTERN_NOTES record where the JS rules differ from backtest/src/detect.py', () => {
  const text = PATTERN_NOTES.join(' ');
  for (const needle of ['detect.py', 'contiguous', 'pivots()', 'atr()', 'sweeps.py']) assert.ok(text.includes(needle), needle);
});
