// Validation Lab order model [PURE] (PLAN P3-08; fixes CA-M8).
//
// No DOM, no storage, no clock. State objects are plain JSON (persistable); every function
// returns a NEW state and never mutates its input.
//
//   let s = createReplay({ bars, datasetId, startIndex: 3 });
//   s = placeOrder(s, { side: 'long', type: 'limit', entry: 7200, stop: 7190, target: 7325 });
//   ({ state: s, events } = step(s));        // reveal one bar, fill / exit by the rules below
//   summarize(s.journal)                      // win rate, expectancy (seen-data trades excluded)
//
// Bars: { t, o, h, l, c } (t = UTC epoch seconds, as produced by analysis/csv.js parseOHLC).
//
// The rules are written for the learner in ORDER_RULES (show them next to the scorecard).
// Principle: whenever the bar data cannot tell what happened first, the model assumes the
// outcome that is WORSE for the trader.

export const ORDER_RULES_VERSION = 1;

export const ORDER_RULES = Object.freeze([
  'Orders are placed after the current bar has closed and can fill from the NEXT bar on.',
  'Market order: fills at the next bar\'s open. 1R = distance from the last close to the stop.',
  'Limit order: fills only if price trades THROUGH the limit (a buy limit needs a low below it, a sell limit a high above it); a touch is not a fill. If the bar opens beyond the limit, the fill is at the open. 1R = distance from the limit price to the stop.',
  'Stop-loss: triggers when price touches it. If a bar opens beyond the stop (a gap), the exit is at the open, so the loss can be larger than 1R.',
  'Target: a limit order, so price must trade through it. The exit is at the target price (no better fill is credited, even after a gap).',
  'Stop and target in the same bar: the stop is assumed to have been hit first.',
  'On the bar where a limit order fills inside the bar, only the stop can trigger (the order of moves inside the bar is unknown).',
  'A position still open at the end of the data is closed at the last close (marked to market).',
  'An order that never fills is recorded as "unfilled" and is not a trade.',
  'Reset closes an open position at the current close. Trades placed on bars you had already seen before a reset are tagged "seen data" and left out of the scorecard.',
]);

export class OrderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OrderError';
    this.code = code;
  }
}

const SIDES = new Set(['long', 'short']);
const TYPES = new Set(['market', 'limit']);
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// ------------------------------------------------------------------ helpers
/** 32-bit FNV-1a of a string, as 8 hex digits. */
function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Deterministic dataset id from the bars (same file -> same id), so trades from different
 * datasets are never mixed. Format: "<name-slug>:<n>:<hash>".
 */
export function datasetIdFor(bars, name = 'data') {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'data';
  const body = bars.map((b) => `${b.t},${b.o},${b.h},${b.l},${b.c}`).join(';');
  return `${slug}:${bars.length}:${fnv1a(body)}`;
}

/** Simple-mean ATR over the last `period` bars up to and including `index` (fewer at the start). */
export function atrAt(bars, index, period = 14) {
  if (!bars.length || index < 0) return null;
  const end = Math.min(index, bars.length - 1);
  const start = Math.max(0, end - period + 1);
  let sum = 0;
  for (let i = start; i <= end; i++) {
    const b = bars[i];
    const pc = i > 0 ? bars[i - 1].c : null;
    sum += pc === null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  }
  return sum / (end - start + 1);
}

function roundTo(value, tick) {
  if (!(tick > 0)) return value;
  const d = Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9));
  return Number((Math.round(value / tick) * tick).toFixed(d));
}

/**
 * Data-driven default levels for the order form (replaces the legacy close-10 / close+20).
 * Stop = atrMult x ATR from the last close, target = minRR x risk (app-wide minimum R:R 1:2).
 * @returns {{entry:number, stop:number, target:number, atr:number|null}}
 */
export function suggestLevels(bars, index, { side = 'long', atrPeriod = 14, atrMult = 1, minRR = 2, tick = 0 } = {}) {
  const i = Math.min(index, bars.length - 1);
  const close = bars[i].c;
  let atr = atrAt(bars, i, atrPeriod);
  let risk = atr * atrMult;
  if (!(risk > 0)) risk = tick > 0 ? tick : Math.abs(close) * 0.001;
  if (tick > 0) risk = Math.max(tick, roundTo(risk, tick));
  const dir = side === 'short' ? -1 : 1;
  const entry = tick > 0 ? roundTo(close, tick) : close;
  const stop = tick > 0 ? roundTo(entry - dir * risk, tick) : entry - dir * risk;
  const target = tick > 0 ? roundTo(entry + dir * risk * minRR, tick) : entry + dir * risk * minRR;
  return { entry, stop, target, atr };
}

// ------------------------------------------------------------------ order validation
/**
 * Check an order against the reference price (the last visible close).
 * @param {{side:'long'|'short', type:'market'|'limit', entry?:number, stop:number, target:number}} order
 * @param {number} refPrice
 * @returns {{ok:boolean, errors:{code:string,message:string}[], riskPrice:number|null, plannedRR:number|null}}
 */
export function validateOrder(order, refPrice) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  const o = order || {};
  if (!SIDES.has(o.side)) err('bad-side', 'side must be "long" or "short"');
  if (!TYPES.has(o.type)) err('bad-type', 'type must be "market" or "limit"');
  if (!Number.isFinite(o.stop)) err('bad-stop', 'stop must be a number');
  if (!Number.isFinite(o.target)) err('bad-target', 'target must be a number');
  if (o.type === 'limit' && !Number.isFinite(o.entry)) err('bad-entry', 'a limit order needs an entry price');
  if (errors.length) return { ok: false, errors, riskPrice: null, plannedRR: null };
  const riskPrice = o.type === 'limit' ? o.entry : refPrice;
  const dir = o.side === 'long' ? 1 : -1;
  if (!(dir * (riskPrice - o.stop) > 0)) {
    err('stop-wrong-side', o.side === 'long' ? 'a long needs the stop below the entry' : 'a short needs the stop above the entry');
  }
  if (!(dir * (o.target - riskPrice) > 0)) {
    err('target-wrong-side', o.side === 'long' ? 'a long needs the target above the entry' : 'a short needs the target below the entry');
  }
  if (errors.length) return { ok: false, errors, riskPrice, plannedRR: null };
  const plannedRR = r6(Math.abs(o.target - riskPrice) / Math.abs(riskPrice - o.stop));
  return { ok: true, errors, riskPrice, plannedRR };
}

// ------------------------------------------------------------------ bar rules (exported for tests)
/**
 * Does a working order fill on `bar`? Returns null or { price, mode: 'open'|'intrabar' }.
 * Market -> open. Limit -> only on trade-through; at the open if the bar opens beyond the limit.
 */
export function fillOnBar(order, bar) {
  if (order.type === 'market') return { price: bar.o, mode: 'open' };
  const e = order.entry;
  if (order.side === 'long') {
    if (bar.o < e) return { price: bar.o, mode: 'open' };
    if (bar.l < e) return { price: e, mode: 'intrabar' };
  } else {
    if (bar.o > e) return { price: bar.o, mode: 'open' };
    if (bar.h > e) return { price: e, mode: 'intrabar' };
  }
  return null;
}

/**
 * Exit check for an open position on one bar. Returns null or { price, outcome }.
 * fillMode: 'open' (whole bar after the fill), 'intrabar' (fill bar of a limit: only the stop
 * can trigger) or null (a later bar).
 */
export function exitOnBar(pos, bar, fillMode = null) {
  const long = pos.side === 'long';
  const stopHit = long ? bar.l <= pos.stop : bar.h >= pos.stop;
  const targetHit = long ? bar.h > pos.target : bar.l < pos.target;
  const openBeyondStop = long ? bar.o <= pos.stop : bar.o >= pos.stop;
  if (fillMode === 'open') {
    // The fill happened at this bar's open. If the open is already beyond a bracket level,
    // that bracket order is marketable immediately and exits at the same open price.
    if (openBeyondStop) return { price: bar.o, outcome: 'stop_breached_at_fill' };
    const openBeyondTarget = long ? bar.o >= pos.target : bar.o <= pos.target;
    if (openBeyondTarget) return { price: bar.o, outcome: 'target_breached_at_fill' };
  }
  if (stopHit) {
    if (fillMode === null && openBeyondStop) return { price: bar.o, outcome: 'stop_gap' };
    return { price: pos.stop, outcome: targetHit && fillMode !== 'intrabar' ? 'stop_same_bar' : 'stop' };
  }
  if (targetHit && fillMode !== 'intrabar') return { price: pos.target, outcome: 'target' };
  return null;
}

// ------------------------------------------------------------------ replay state
/**
 * @param {{bars:object[], datasetId:string, startIndex?:number, journal?:object[], seenUntil?:number}} args
 *   startIndex: index of the last visible bar (default min(3, n-1)).
 *   seenUntil: highest bar index this learner has already seen for this dataset (persist it per
 *   datasetId; -1 = never seen). Trades placed before it are tagged seenData.
 */
export function createReplay({ bars, datasetId, startIndex, journal = [], seenUntil = -1 }) {
  if (!Array.isArray(bars) || bars.length < 2) throw new OrderError('bad-bars', 'a replay needs at least 2 bars');
  if (!datasetId) throw new OrderError('bad-dataset', 'a replay needs a datasetId');
  const cursor = clampIndex(startIndex ?? Math.min(3, bars.length - 1), bars.length);
  return {
    rulesVersion: ORDER_RULES_VERSION,
    datasetId: String(datasetId),
    bars,
    cursor,
    seenUntil: Math.max(seenUntil, cursor),
    working: null, // pending order
    position: null, // open position
    journal: [...journal],
    nextId: journal.reduce((m, r) => Math.max(m, Number(String(r.id).split('#').pop()) || 0), 0) + 1,
  };
}

function clampIndex(i, n) {
  return Math.max(0, Math.min(n - 1, Math.floor(Number(i) || 0)));
}

/** True when the cursor is on the last bar. */
export function atEnd(state) {
  return state.cursor >= state.bars.length - 1;
}

/**
 * Place an order after the current (cursor) bar. One working order or open position at a time.
 * @throws {OrderError} codes: busy | at-end | bad-* | stop-wrong-side | target-wrong-side
 */
export function placeOrder(state, order) {
  if (state.working || state.position) throw new OrderError('busy', 'an order or position is already open');
  if (atEnd(state)) throw new OrderError('at-end', 'no bars left to trade');
  const bar = state.bars[state.cursor];
  const v = validateOrder(order, bar.c);
  if (!v.ok) throw new OrderError(v.errors[0].code, v.errors[0].message);
  const working = {
    id: `${state.datasetId}#${state.nextId}`,
    datasetId: state.datasetId,
    rulesVersion: ORDER_RULES_VERSION,
    side: order.side,
    type: order.type,
    entry: order.type === 'limit' ? order.entry : null,
    stop: order.stop,
    target: order.target,
    refPrice: bar.c,
    riskPrice: v.riskPrice,
    risk: Math.abs(v.riskPrice - order.stop),
    plannedRR: v.plannedRR,
    placedAt: state.cursor,
    placedTime: bar.t ?? null,
    seenData: state.cursor < state.seenUntil,
  };
  return { ...state, working, nextId: state.nextId + 1 };
}

/** Cancel the working (unfilled) order; it is journaled with status "cancelled". */
export function cancelOrder(state) {
  if (!state.working) return state;
  return { ...state, working: null, journal: [...state.journal, record(state.working, { status: 'cancelled' })] };
}

function record(w, extra) {
  return {
    id: w.id, datasetId: w.datasetId, rulesVersion: w.rulesVersion,
    side: w.side, type: w.type, entry: w.entry, stop: w.stop, target: w.target,
    refPrice: w.refPrice, risk: w.risk, plannedRR: w.plannedRR,
    placedAt: w.placedAt, placedTime: w.placedTime, seenData: w.seenData,
    filledAt: null, fillTime: null, fillPrice: null, fillMode: null,
    exitAt: null, exitTime: null, exitPrice: null, outcome: null, r: null,
    status: 'closed',
    ...extra,
  };
}

function closeRecord(pos, k, bar, price, outcome) {
  const dir = pos.side === 'long' ? 1 : -1;
  return record(pos, {
    filledAt: pos.filledAt, fillTime: pos.fillTime, fillPrice: pos.fillPrice, fillMode: pos.fillMode,
    exitAt: k, exitTime: bar.t ?? null, exitPrice: price, outcome,
    r: r6((dir * (price - pos.fillPrice)) / pos.risk),
    status: 'closed',
  });
}

/**
 * Reveal the next bar and apply the order rules. At the last bar, an open position is marked to
 * market at the close and a working order is journaled as "unfilled".
 * @returns {{state:object, events:{type:string, record?:object, fill?:object}[]}}
 */
export function step(state) {
  if (atEnd(state)) return { state, events: [] };
  const k = state.cursor + 1;
  const bar = state.bars[k];
  const events = [];
  let { working, position } = state;
  const journal = [...state.journal];

  if (working) {
    const fill = fillOnBar(working, bar);
    if (fill) {
      position = { ...working, filledAt: k, fillTime: bar.t ?? null, fillPrice: fill.price, fillMode: fill.mode };
      working = null;
      events.push({ type: 'filled', fill: { index: k, price: fill.price, mode: fill.mode } });
      const ex = exitOnBar(position, bar, fill.mode);
      if (ex) {
        const rec = closeRecord(position, k, bar, ex.price, ex.outcome);
        journal.push(rec);
        events.push({ type: 'closed', record: rec });
        position = null;
      }
    }
  } else if (position) {
    const ex = exitOnBar(position, bar, null);
    if (ex) {
      const rec = closeRecord(position, k, bar, ex.price, ex.outcome);
      journal.push(rec);
      events.push({ type: 'closed', record: rec });
      position = null;
    }
  }

  if (k >= state.bars.length - 1) {
    if (position) {
      const rec = closeRecord(position, k, bar, bar.c, 'end_of_data_mark');
      journal.push(rec);
      events.push({ type: 'closed', record: rec });
      position = null;
    }
    if (working) {
      const rec = record(working, { status: 'unfilled', outcome: 'unfilled_end_of_data' });
      journal.push(rec);
      events.push({ type: 'unfilled', record: rec });
      working = null;
    }
    events.push({ type: 'end' });
  }

  return {
    state: { ...state, cursor: k, seenUntil: Math.max(state.seenUntil, k), working, position, journal },
    events,
  };
}

/**
 * Rewind to `startIndex`. An open position is closed at the CURRENT close ("reset_mark", it
 * counts), a working order is journaled as "cancelled". seenUntil is kept, so trades placed on
 * bars already seen are tagged seenData. clearJournal: true drops this dataset's journal records.
 */
export function reset(state, { startIndex = Math.min(3, state.bars.length - 1), clearJournal = false } = {}) {
  let journal = [...state.journal];
  const bar = state.bars[state.cursor];
  if (state.position) journal.push(closeRecord(state.position, state.cursor, bar, bar.c, 'reset_mark'));
  if (state.working) journal.push(record(state.working, { status: 'cancelled', outcome: 'cancelled_on_reset' }));
  if (clearJournal) journal = journal.filter((r) => r.datasetId !== state.datasetId);
  return {
    ...state,
    cursor: clampIndex(startIndex, state.bars.length),
    working: null,
    position: null,
    journal,
  };
}

/** Unrealised R of the open position at the current close (null when flat). */
export function openR(state) {
  const p = state.position;
  if (!p) return null;
  const dir = p.side === 'long' ? 1 : -1;
  return r6((dir * (state.bars[state.cursor].c - p.fillPrice)) / p.risk);
}

/**
 * Scorecard from journal records.
 * @param {object[]} journal
 * @param {{datasetId?:string, includeSeen?:boolean}} [opts]
 * @returns {{trades:number, wins:number, losses:number, breakeven:number, winRate:number|null,
 *            expectancyR:number|null, totalR:number, excludedSeen:number, unfilled:number,
 *            cancelled:number, byOutcome:Object<string,number>}}
 */
export function summarize(journal, { datasetId = null, includeSeen = false } = {}) {
  const rows = journal.filter((r) => datasetId === null || r.datasetId === datasetId);
  const closed = rows.filter((r) => r.status === 'closed');
  const counted = closed.filter((r) => includeSeen || !r.seenData);
  const byOutcome = {};
  let wins = 0, losses = 0, breakeven = 0, totalR = 0;
  for (const r of counted) {
    byOutcome[r.outcome] = (byOutcome[r.outcome] || 0) + 1;
    totalR += r.r;
    if (r.r > 0) wins++;
    else if (r.r < 0) losses++;
    else breakeven++;
  }
  const n = counted.length;
  return {
    trades: n,
    wins,
    losses,
    breakeven,
    winRate: n ? wins / n : null,
    expectancyR: n ? r6(totalR / n) : null,
    totalR: r6(totalR),
    excludedSeen: closed.length - counted.length,
    unfilled: rows.filter((r) => r.status === 'unfilled').length,
    cancelled: rows.filter((r) => r.status === 'cancelled').length,
    byOutcome,
  };
}
