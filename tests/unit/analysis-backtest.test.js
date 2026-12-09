// P3-08: analysis/backtest.js Lab order model (CA-M8).
import { test, assert } from './harness.js';
import {
  ORDER_RULES, OrderError, atEnd, cancelOrder, createReplay, datasetIdFor, exitOnBar, fillOnBar, openR,
  placeOrder, reset, step, suggestLevels, summarize, validateOrder,
} from '../../src/analysis/backtest.js';

// The legacy Lab's default bars (src/app/app.js labState.allBars; illustrative, not market data).
const LAB = [
  { t: 0, o: 7305.00, h: 7312.00, l: 7298.00, c: 7301.00 },
  { t: 300, o: 7301.00, h: 7303.00, l: 7288.25, c: 7294.00 },
  { t: 600, o: 7294.00, h: 7310.50, l: 7293.00, c: 7309.00 },
  { t: 900, o: 7309.00, h: 7324.00, l: 7308.00, c: 7321.50 },
  { t: 1200, o: 7321.50, h: 7326.00, l: 7314.00, c: 7317.00 },
  { t: 1500, o: 7317.00, h: 7320.00, l: 7306.00, c: 7315.50 },
  { t: 1800, o: 7315.50, h: 7331.00, l: 7314.50, c: 7328.00 },
  { t: 2100, o: 7328.00, h: 7330.00, l: 7316.00, c: 7319.00 },
];
const bar = (o, h, l, c, t = 0) => ({ t, o, h, l, c });
const run = (s, n) => { let st = s; const ev = []; for (let i = 0; i < n; i++) { const r = step(st); st = r.state; ev.push(...r.events); } return { state: st, events: ev }; };
const toEnd = (s) => run(s, s.bars.length);
const lab = (opts = {}) => createReplay({ bars: LAB, datasetId: 'legacy-default', startIndex: 3, ...opts });

// ------------------------------------------------------------------ the audit case
test('CA-M8 audit case: long limit 7200 / SL 7190 / TP 7325 at price ~7321 is NOT filled (legacy booked +12.50R)', () => {
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7200, stop: 7190, target: 7325 });
  assert.eq(s.working.plannedRR, 12.5, 'same order as the audit repro');
  const one = step(s);
  assert.deepEq(one.events, [], 'no fill on the next bar (low 7314 never trades through 7200)');
  assert.eq(summarize(one.state.journal).trades, 0);
  s = toEnd(one.state).state;
  assert.ok(atEnd(s));
  const card = summarize(s.journal);
  assert.eq(card.trades, 0);
  assert.eq(card.expectancyR, null);
  assert.eq(card.unfilled, 1);
  assert.eq(s.journal[0].status, 'unfilled');
  assert.eq(s.journal[0].outcome, 'unfilled_end_of_data');
  assert.eq(s.journal[0].r, null);
});

test('e2e-compatible: long limit at the last close 7321.5 / SL 7315 fills and is stopped on the next bar (-1R)', () => {
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7321.5, stop: 7315, target: 7340 });
  const r = step(s);
  assert.deepEq(r.events.map((e) => e.type), ['filled', 'closed']);
  const rec = r.events[1].record;
  assert.eq(rec.fillPrice, 7321.5);
  assert.eq(rec.fillMode, 'intrabar');
  assert.eq(rec.outcome, 'stop');
  assert.eq(rec.r, -1);
  assert.eq(summarize(r.state.journal).expectancyR, -1);
});

// ------------------------------------------------------------------ fill rules
test('limit fills only on trade-through: a touch of the low is not a fill', () => {
  // Bar 4 low is exactly 7314: no fill. Bar 5 trades down to 7306: fill at 7314.
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7314, stop: 7300, target: 7340 });
  let r = step(s);
  assert.deepEq(r.events, []);
  r = step(r.state);
  assert.deepEq(r.events, [{ type: 'filled', fill: { index: 5, price: 7314, mode: 'intrabar' } }]);
  assert.eq(r.state.position.fillPrice, 7314);
  assert.close(openR(r.state), (7315.5 - 7314) / 14, 1e-6);
});

test('end of data: an open position is marked to market at the last close', () => {
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7314, stop: 7300, target: 7340 });
  const { state, events } = toEnd(s);
  assert.eq(events[events.length - 1].type, 'end');
  const rec = state.journal[0];
  assert.eq(rec.outcome, 'end_of_data_mark');
  assert.eq(rec.exitPrice, 7319);
  assert.close(rec.r, (7319 - 7314) / 14, 1e-6);
  assert.eq(state.position, null);
  assert.eq(summarize(state.journal).trades, 1);
});

test('gap through a limit fills at the open (better price); R unit stays the planned entry-stop distance', () => {
  const bars = [bar(100, 101, 99, 100), bar(100, 101, 99, 100), bar(95, 96, 94, 95.5), bar(96, 112, 95, 111), bar(111, 112, 110, 111)];
  let s = createReplay({ bars, datasetId: 'gap', startIndex: 1 });
  s = placeOrder(s, { side: 'long', type: 'limit', entry: 98, stop: 90, target: 110 });
  let r = step(s);
  assert.deepEq(r.events, [{ type: 'filled', fill: { index: 2, price: 95, mode: 'open' } }]);
  r = step(r.state);
  const rec = r.events[0].record;
  assert.eq(rec.outcome, 'target');
  assert.eq(rec.exitPrice, 110, 'target fills at the target, never better');
  assert.close(rec.r, (110 - 95) / 8, 1e-9);
});

test('gap through the stop exits at the open (loss larger than 1R)', () => {
  const bars = [bar(100, 101, 99, 100), bar(100, 101, 99.5, 100.5), bar(90, 91, 89, 90.5), bar(90, 91, 89, 90)];
  let s = createReplay({ bars, datasetId: 'gapstop', startIndex: 0 });
  s = placeOrder(s, { side: 'long', type: 'market', stop: 95, target: 110 });
  let r = step(s);
  assert.eq(r.state.position.fillPrice, 100);
  r = step(r.state);
  const rec = r.events[0].record;
  assert.eq(rec.outcome, 'stop_gap');
  assert.eq(rec.exitPrice, 90);
  assert.eq(rec.r, -2);
});

test('market order fills at the next open; 1R = last close to stop', () => {
  const bars = [bar(100, 100.5, 99.5, 100), bar(101, 104.5, 100.5, 104), bar(104, 105, 103, 104)];
  let s = createReplay({ bars, datasetId: 'mkt', startIndex: 0 });
  s = placeOrder(s, { side: 'long', type: 'market', stop: 98, target: 104 });
  assert.eq(s.working.risk, 2);
  const r = step(s);
  const rec = r.events[1].record;
  assert.eq(rec.fillPrice, 101);
  assert.eq(rec.outcome, 'target');
  assert.eq(rec.r, 1.5);
});

test('stop and target inside the same bar: the stop is taken first', () => {
  const bars = [bar(100, 100.5, 99.5, 100), bar(100, 105, 97, 103), bar(103, 104, 102, 103)];
  let s = createReplay({ bars, datasetId: 'same', startIndex: 0 });
  s = placeOrder(s, { side: 'long', type: 'market', stop: 98, target: 104 });
  const rec = step(s).events[1].record;
  assert.eq(rec.outcome, 'stop_same_bar');
  assert.eq(rec.r, -1);
});

test('target needs trade-through: a high exactly at the target is not an exit', () => {
  const pos = { side: 'long', stop: 98, target: 104 };
  assert.eq(exitOnBar(pos, bar(101, 104, 100, 103)), null);
  assert.deepEq(exitOnBar(pos, bar(101, 104.25, 100, 103)), { price: 104, outcome: 'target' });
  assert.deepEq(exitOnBar(pos, bar(101, 103, 98, 99)), { price: 98, outcome: 'stop' }, 'a stop triggers on a touch');
});

test('on an intrabar limit-fill bar only the stop can trigger', () => {
  const pos = { side: 'long', stop: 97, target: 100.5 };
  const b = bar(100, 101, 98.5, 100.8); // fills a buy limit at 99 intrabar; the high beyond 100.5 may have come first
  assert.deepEq(fillOnBar({ side: 'long', type: 'limit', entry: 99 }, b), { price: 99, mode: 'intrabar' });
  assert.eq(exitOnBar(pos, b, 'intrabar'), null);
  assert.deepEq(exitOnBar(pos, bar(100, 101, 96, 100.8), 'intrabar'), { price: 97, outcome: 'stop' });
});

test('short side mirrors the rules', () => {
  const bars = [bar(100, 100.5, 99.5, 100), bar(101, 106, 100.5, 104), bar(104, 104.5, 94, 95), bar(95, 96, 94, 95)];
  let s = createReplay({ bars, datasetId: 'short', startIndex: 0 });
  s = placeOrder(s, { side: 'short', type: 'limit', entry: 105, stop: 108, target: 96 });
  let r = step(s);
  assert.deepEq(r.events, [{ type: 'filled', fill: { index: 1, price: 105, mode: 'intrabar' } }]);
  r = step(r.state);
  assert.eq(r.events[0].record.outcome, 'target');
  assert.eq(r.events[0].record.r, 3);
  assert.deepEq(fillOnBar({ side: 'short', type: 'limit', entry: 105 }, bar(106, 107, 105.5, 106)), { price: 106, mode: 'open' });
  assert.eq(fillOnBar({ side: 'short', type: 'limit', entry: 105 }, bar(104, 105, 103, 104)), null, 'touch only');
});

test('a market order that opens beyond the stop exits at the same open (0R, flagged)', () => {
  const bars = [bar(100, 100.5, 99.5, 100), bar(97, 98, 96, 97.5), bar(97, 98, 96, 97)];
  let s = createReplay({ bars, datasetId: 'breach', startIndex: 0 });
  s = placeOrder(s, { side: 'long', type: 'market', stop: 98, target: 104 });
  const rec = step(s).events[1].record;
  assert.eq(rec.outcome, 'stop_breached_at_fill');
  assert.eq(rec.r, 0);
});

// ------------------------------------------------------------------ reset, seen data, datasets
test('reset keeps the "seen" mark: trades placed on already-seen bars are tagged and excluded', () => {
  let s = run(lab(), 3).state; // cursor 6, seen up to 6
  assert.eq(s.seenUntil, 6);
  s = reset(s, { startIndex: 3 });
  assert.eq(s.cursor, 3);
  assert.eq(s.seenUntil, 6);
  s = placeOrder(s, { side: 'long', type: 'limit', entry: 7321.5, stop: 7315, target: 7340 });
  assert.eq(s.working.seenData, true);
  s = step(s).state;
  const card = summarize(s.journal);
  assert.eq(card.trades, 0);
  assert.eq(card.excludedSeen, 1);
  assert.eq(summarize(s.journal, { includeSeen: true }).trades, 1);
  // After stepping past the old seen mark, new trades count again.
  s = run(s, 2).state; // cursor 6
  s = placeOrder(s, { side: 'short', type: 'market', stop: 7335, target: 7310 });
  assert.eq(s.working.seenData, false);
});

test('reset closes an open position at the current close and it counts (no escaping a loser by resetting)', () => {
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7314, stop: 7300, target: 7340 });
  s = run(s, 2).state; // filled on bar 5, cursor 5 close 7315.5
  s = reset(s, { startIndex: 3 });
  const rec = s.journal[0];
  assert.eq(rec.outcome, 'reset_mark');
  assert.eq(rec.exitPrice, 7315.5);
  assert.eq(rec.seenData, false);
  assert.eq(summarize(s.journal).trades, 1);
});

test('reset with clearJournal drops this dataset\'s records only; a working order is journaled as cancelled', () => {
  const other = { id: 'other:1#1', datasetId: 'other', status: 'closed', r: 1, outcome: 'target', seenData: false };
  let s = lab({ journal: [other] });
  s = placeOrder(s, { side: 'long', type: 'limit', entry: 7200, stop: 7190, target: 7325 });
  const kept = reset(s);
  assert.eq(kept.journal[1].status, 'cancelled');
  assert.eq(kept.journal[1].outcome, 'cancelled_on_reset');
  const cleared = reset(s, { clearJournal: true });
  assert.deepEq(cleared.journal, [other]);
  assert.eq(summarize(cleared.journal, { datasetId: 'legacy-default' }).trades, 0);
  assert.eq(summarize(cleared.journal, { datasetId: 'other' }).trades, 1);
});

test('datasetIdFor is deterministic and changes with the data; records carry the dataset id', () => {
  const a = datasetIdFor(LAB, 'ES 5m demo');
  assert.eq(a, datasetIdFor(LAB.map((b) => ({ ...b })), 'ES 5m demo'));
  assert.ok(/^es-5m-demo:8:[0-9a-f]{8}$/.test(a), a);
  assert.notEq(a, datasetIdFor([...LAB.slice(0, 7), { ...LAB[7], c: 7319.25 }], 'ES 5m demo'));
  const s = placeOrder(createReplay({ bars: LAB, datasetId: a, startIndex: 3 }), { side: 'long', type: 'market', stop: 7310, target: 7345 });
  assert.eq(s.working.datasetId, a);
  assert.ok(s.working.id.startsWith(`${a}#`));
});

test('cancelOrder journals the order as cancelled and frees the slot', () => {
  let s = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7200, stop: 7190, target: 7325 });
  s = cancelOrder(s);
  assert.eq(s.working, null);
  assert.eq(s.journal[0].status, 'cancelled');
  assert.eq(summarize(s.journal).cancelled, 1);
  assert.eq(cancelOrder(s), s, 'no-op when nothing is working');
});

// ------------------------------------------------------------------ validation and purity
test('order validation: wrong-side levels, busy slot, end of data', () => {
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof OrderError); return e.code; } return null; };
  assert.eq(code(() => placeOrder(lab(), { side: 'long', type: 'limit', entry: 7300, stop: 7310, target: 7340 })), 'stop-wrong-side');
  assert.eq(code(() => placeOrder(lab(), { side: 'short', type: 'limit', entry: 7300, stop: 7310, target: 7340 })), 'target-wrong-side');
  assert.eq(code(() => placeOrder(lab(), { side: 'long', type: 'limit', stop: 7310, target: 7340 })), 'bad-entry');
  assert.eq(code(() => placeOrder(lab(), { side: 'up', type: 'market', stop: 7310, target: 7340 })), 'bad-side');
  const busy = placeOrder(lab(), { side: 'long', type: 'market', stop: 7310, target: 7345 });
  assert.eq(code(() => placeOrder(busy, { side: 'long', type: 'market', stop: 7310, target: 7345 })), 'busy');
  assert.eq(code(() => placeOrder(toEnd(lab()).state, { side: 'long', type: 'market', stop: 7310, target: 7345 })), 'at-end');
  assert.eq(code(() => createReplay({ bars: [LAB[0]], datasetId: 'x' })), 'bad-bars');
  const v = validateOrder({ side: 'long', type: 'market', stop: 98, target: 104 }, 100);
  assert.deepEq(v, { ok: true, errors: [], riskPrice: 100, plannedRR: 2 });
});

test('pure: step/placeOrder/reset never mutate their input; journal records survive JSON', () => {
  const s0 = placeOrder(lab(), { side: 'long', type: 'limit', entry: 7314, stop: 7300, target: 7340 });
  const before = JSON.stringify(s0);
  const s1 = toEnd(s0).state;
  reset(s1);
  assert.eq(JSON.stringify(s0), before);
  const rec = s1.journal[0];
  assert.deepEq(JSON.parse(JSON.stringify(rec)), rec);
  for (const k of ['id', 'datasetId', 'rulesVersion', 'side', 'type', 'entry', 'stop', 'target', 'refPrice', 'risk', 'plannedRR',
    'placedAt', 'placedTime', 'seenData', 'filledAt', 'fillTime', 'fillPrice', 'fillMode', 'exitAt', 'exitTime', 'exitPrice',
    'outcome', 'r', 'status']) assert.ok(k in rec, k);
  assert.eq(rec.placedTime, 900);
  assert.eq(rec.fillTime, 1500);
  assert.eq(rec.exitTime, 2100);
  const resumed = createReplay({ bars: LAB, datasetId: 'legacy-default', journal: s1.journal, seenUntil: s1.seenUntil });
  assert.eq(resumed.seenUntil, 7);
  assert.eq(resumed.nextId, 2);
});

test('summarize: win rate, expectancy and outcome counts', () => {
  const j = [
    { datasetId: 'd', status: 'closed', r: 2, outcome: 'target', seenData: false },
    { datasetId: 'd', status: 'closed', r: -1, outcome: 'stop', seenData: false },
    { datasetId: 'd', status: 'closed', r: 0, outcome: 'stop_breached_at_fill', seenData: false },
    { datasetId: 'd', status: 'closed', r: 5, outcome: 'target', seenData: true },
    { datasetId: 'd', status: 'unfilled', r: null, outcome: 'unfilled_end_of_data', seenData: false },
  ];
  const c = summarize(j);
  assert.eq(c.trades, 3);
  assert.eq(c.wins, 1);
  assert.eq(c.losses, 1);
  assert.eq(c.breakeven, 1);
  assert.close(c.winRate, 1 / 3, 1e-12);
  assert.close(c.expectancyR, 1 / 3, 1e-6);
  assert.eq(c.excludedSeen, 1);
  assert.eq(c.unfilled, 1);
  assert.deepEq(c.byOutcome, { target: 1, stop: 1, stop_breached_at_fill: 1 });
  assert.eq(summarize([]).winRate, null);
});

test('suggestLevels: ATR-based stop, target at the app-wide minimum 1:2, rounded to the tick', () => {
  const lv = suggestLevels(LAB, 3, { side: 'long', tick: 0.25 });
  assert.eq(lv.entry, 7321.5);
  assert.ok(lv.stop < lv.entry && lv.target > lv.entry);
  assert.close(lv.target - lv.entry, 2 * (lv.entry - lv.stop), 1e-9);
  for (const p of [lv.entry, lv.stop, lv.target]) assert.close((p * 4) % 1, 0, 1e-9, `${p} on the 0.25 grid`);
  const fx = [bar(1.08345, 1.0837, 1.08312, 1.08352), bar(1.08352, 1.08391, 1.08341, 1.08386)];
  const s = suggestLevels(fx, 1, { side: 'short', tick: 0.00001 });
  assert.ok(s.stop > s.entry && s.target < s.entry);
  assert.ok(s.stop > 0, 'never a negative FX stop like the legacy -8.92');
  assert.close(s.entry - s.target, 2 * (s.stop - s.entry), 1e-9);
});

test('ORDER_RULES documents the same-bar and limit rules for the UI', () => {
  const text = ORDER_RULES.join(' ');
  for (const needle of ['same bar', 'stop is assumed to have been hit first', 'trades THROUGH', 'marked to market', 'seen data', 'gap']) {
    assert.ok(text.includes(needle), needle);
  }
});
