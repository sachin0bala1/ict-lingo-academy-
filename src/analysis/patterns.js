// Mechanical pattern detectors [PURE] (PLAN P3-09; fixes CA-M14 and CA-m16).
//
// No DOM, no storage, no clock. Input bars: { t, o, h, l, c } in time order.
//
// No look-ahead: every detector takes `asOf` (default: the last bar) and reads ONLY bars
// 0..asOf. Every result carries
//   index    the bar the pattern is anchored to (the FVG's third candle, the swing bar, the OB candle)
//   knownAt  the first bar at whose CLOSE the pattern is known (>= index)
//   lag      knownAt - index ("uses N later bars"; the Detective must label lag > 0)
// so detect(bars.slice(0, t + 1)) === detect(bars, { asOf: t }) for every t (tested).
//
// These are mechanical app definitions used to teach ICT VOCABULARY; they are not claims that
// the patterns predict anything (PLAN §7 D6). Definitions mirror backtest/src/detect.py where the
// two overlap; the differences are listed in PATTERN_NOTES.

export const PATTERN_RULES = Object.freeze({
  fvg: 'Three-candle gap. Bullish at bar i: low[i] > high[i-2], zone high[i-2]..low[i]. Bearish at bar i: high[i] < low[i-2], zone high[i]..low[i-2]. Known at the close of bar i. CE = 50% of the zone.',
  fvgState: 'After bar i: partially_filled when price enters the zone (touches the near edge), ce_reached when it touches the 50% level, filled when it touches the far edge, inverted when a bar CLOSES beyond the far edge.',
  swing: 'Swing high at bar k: high[k] above each of the n highs before it and at least as high as each of the n highs after it (swing low mirrored). Confirmed only at the close of bar k+n.',
  orderBlock: 'App heuristic, not a sourced ICT definition: bullish OB = a down-close candle followed by an up-close candle whose body is more than bodyMultiple x its body; bearish OB mirrored. Needs the NEXT bar, so it is known one bar late.',
  liquidity: 'Buy-side liquidity rests above each confirmed swing high, sell-side below each confirmed swing low. After confirmation, the first bar trading beyond the level takes it: "swept" if that bar closes back on the original side (or at the level), "broken" if it closes beyond.',
  range: 'Range high/low of the bars considered (up to asOf only); equilibrium = 50%. Close above = premium, below = discount.',
});

export const PATTERN_NOTES = Object.freeze([
  'FVG geometry, the "known at the close of bar i" timing and the touch comparison (low <= level) match backtest/src/detect.py fvgs() and fvg.py.',
  'detect.py also requires bars i-2..i to be contiguous (no session gap); here that check runs only when intervalSec is passed, because Detective/Lab windows may come without a reliable interval.',
  'Swing definition, default n = 3 and confirmation at k+n match detect.py pivots().',
  'ATR = simple mean of the true range over 14 bars including the current bar, null until 14 bars exist, as in backtest/src/data.py atr().',
  'FVG mitigation states, order blocks and liquidity-level states are not in the backtest; the swept/broken split reuses the close rule of backtest/src/sweeps.py (wick beyond and close back inside or at the level = sweep).',
]);

const STATE_ORDER = ['untouched', 'partially_filled', 'ce_reached', 'filled', 'inverted'];

function lastIndex(bars, asOf) {
  if (!Array.isArray(bars) || !bars.length) return -1;
  if (asOf === undefined || asOf === null) return bars.length - 1;
  return Math.max(-1, Math.min(bars.length - 1, Math.floor(asOf)));
}

/** ATR (simple mean of true range, `period` bars incl. the current one); null before `period` bars. */
export function atrSeries(bars, period = 14, asOf) {
  const end = lastIndex(bars, asOf);
  const out = [];
  let sum = 0;
  const tr = [];
  for (let i = 0; i <= end; i++) {
    const b = bars[i];
    const x = i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
    tr.push(x);
    sum += x;
    if (i >= period) sum -= tr[i - period];
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

// ------------------------------------------------------------------ FVG
/**
 * Fair value gaps known by bar `asOf`, each with its mitigation state as of `asOf`.
 * @param {object[]} bars
 * @param {{asOf?:number, intervalSec?:number|null, atrPeriod?:number}} [opts]
 * @returns {{id:string, type:'fvg', direction:'bullish'|'bearish', dir:1|-1, indices:number[],
 *   index:number, knownAt:number, lag:0, top:number, bottom:number, ce:number, size:number,
 *   near:number, far:number, c1Ext:number, atr:number|null, sizeAtr:number|null,
 *   state:'untouched'|'partially_filled'|'ce_reached'|'filled'|'inverted', stateAsOf:number,
 *   enteredAt:number|null, ceAt:number|null, filledAt:number|null, invertedAt:number|null,
 *   unmitigated:boolean, rule:string}[]}
 */
export function detectFVGs(bars, { asOf, intervalSec = null, atrPeriod = 14 } = {}) {
  const end = lastIndex(bars, asOf);
  const atr = atrSeries(bars, atrPeriod, end);
  const out = [];
  const contiguous = (i) => intervalSec === null || intervalSec === undefined
    || (bars[i].t - bars[i - 1].t === intervalSec && bars[i - 1].t - bars[i - 2].t === intervalSec);
  for (let i = 2; i <= end; i++) {
    if (!contiguous(i)) continue;
    const a = bars[i - 2], c3 = bars[i];
    let dir = 0, top, bottom, c1Ext;
    if (c3.l > a.h) { dir = 1; top = c3.l; bottom = a.h; c1Ext = a.l; }
    else if (c3.h < a.l) { dir = -1; top = a.l; bottom = c3.h; c1Ext = a.h; }
    if (!dir) continue;
    const ce = (top + bottom) / 2;
    const near = dir === 1 ? top : bottom;
    const far = dir === 1 ? bottom : top;
    const size = top - bottom;
    out.push({
      id: `fvg@${i}`,
      type: 'fvg',
      direction: dir === 1 ? 'bullish' : 'bearish',
      dir,
      indices: [i - 2, i - 1, i],
      index: i,
      knownAt: i,
      lag: 0,
      top, bottom, ce, size, near, far, c1Ext,
      atr: atr[i],
      sizeAtr: atr[i] ? size / atr[i] : null,
      ...fvgState({ dir, near, far, ce }, bars, i, end),
      rule: PATTERN_RULES.fvg,
    });
  }
  return out;
}

/**
 * Mitigation state of an FVG formed at bar `i`, using bars i+1..asOf only.
 * @returns {{state:string, stateAsOf:number, enteredAt:number|null, ceAt:number|null,
 *            filledAt:number|null, invertedAt:number|null, unmitigated:boolean}}
 */
export function fvgState(fvg, bars, i, asOf) {
  let enteredAt = null, ceAt = null, filledAt = null, invertedAt = null;
  const { dir, near, far, ce } = fvg;
  for (let j = i + 1; j <= asOf; j++) {
    const b = bars[j];
    const reach = dir === 1 ? b.l : b.h;
    const touches = (lvl) => (dir === 1 ? reach <= lvl : reach >= lvl);
    if (enteredAt === null && touches(near)) enteredAt = j;
    if (ceAt === null && touches(ce)) ceAt = j;
    if (filledAt === null && touches(far)) filledAt = j;
    if (invertedAt === null && (dir === 1 ? b.c < far : b.c > far)) { invertedAt = j; break; }
  }
  let state = 'untouched';
  if (enteredAt !== null) state = 'partially_filled';
  if (ceAt !== null) state = 'ce_reached';
  if (filledAt !== null) state = 'filled';
  if (invertedAt !== null) state = 'inverted';
  return { state, stateAsOf: asOf, enteredAt, ceAt, filledAt, invertedAt, unmitigated: state === 'untouched' || state === 'partially_filled' };
}

export function fvgStateRank(state) {
  return STATE_ORDER.indexOf(state);
}

// ------------------------------------------------------------------ swings
/**
 * Confirmed swing points (fractal pivots), known at k + n.
 * @param {object[]} bars
 * @param {{n?:number, asOf?:number}} [opts]
 * @returns {{id:string, type:'swing', kind:'high'|'low', index:number, knownAt:number, lag:number,
 *            price:number, rule:string}[]} sorted by knownAt, then index (high before low)
 */
export function detectSwings(bars, { n = 3, asOf } = {}) {
  const end = lastIndex(bars, asOf);
  const out = [];
  for (let k = n; k + n <= end; k++) {
    let isHigh = true, isLow = true;
    for (let j = k - n; j < k; j++) {
      if (!(bars[k].h > bars[j].h)) isHigh = false;
      if (!(bars[k].l < bars[j].l)) isLow = false;
    }
    for (let j = k + 1; j <= k + n; j++) {
      if (!(bars[k].h >= bars[j].h)) isHigh = false;
      if (!(bars[k].l <= bars[j].l)) isLow = false;
    }
    if (isHigh) out.push({ id: `swingH@${k}`, type: 'swing', kind: 'high', index: k, knownAt: k + n, lag: n, price: bars[k].h, rule: PATTERN_RULES.swing });
    if (isLow) out.push({ id: `swingL@${k}`, type: 'swing', kind: 'low', index: k, knownAt: k + n, lag: n, price: bars[k].l, rule: PATTERN_RULES.swing });
  }
  return out; // k ascending => knownAt ascending
}

// ------------------------------------------------------------------ order blocks
/**
 * Bullish and bearish order blocks (app heuristic, see PATTERN_RULES.orderBlock). Known at k+1.
 * @param {object[]} bars
 * @param {{asOf?:number, bodyMultiple?:number}} [opts]
 * @returns {{id:string, type:'order_block', direction:'bullish'|'bearish', index:number,
 *   knownAt:number, lag:1, usesFutureBar:true, top:number, bottom:number, bodyTop:number,
 *   bodyBottom:number, rule:string}[]}
 */
export function detectOrderBlocks(bars, { asOf, bodyMultiple = 1.4 } = {}) {
  const end = lastIndex(bars, asOf);
  const out = [];
  for (let k = 0; k + 1 <= end; k++) {
    const b = bars[k], nx = bars[k + 1];
    const body = Math.abs(b.c - b.o);
    const nextBody = Math.abs(nx.c - nx.o);
    let direction = null;
    if (b.c < b.o && nx.c > nx.o && nextBody > body * bodyMultiple) direction = 'bullish';
    else if (b.c > b.o && nx.c < nx.o && nextBody > body * bodyMultiple) direction = 'bearish';
    if (!direction) continue;
    out.push({
      id: `ob@${k}`,
      type: 'order_block',
      direction,
      index: k,
      knownAt: k + 1,
      lag: 1,
      usesFutureBar: true,
      top: b.h,
      bottom: b.l,
      bodyTop: Math.max(b.o, b.c),
      bodyBottom: Math.min(b.o, b.c),
      rule: PATTERN_RULES.orderBlock,
    });
  }
  return out;
}

// ------------------------------------------------------------------ liquidity
/**
 * Liquidity levels at confirmed swings, with their state as of `asOf`.
 * @param {object[]} bars
 * @param {{n?:number, asOf?:number}} [opts]
 * @returns {{id:string, type:'liquidity', side:'buy'|'sell', label:'BSL'|'SSL', price:number,
 *   swingIndex:number, index:number, knownAt:number, lag:number, status:'resting'|'swept'|'broken',
 *   takenAt:number|null, stateAsOf:number, rule:string}[]}
 */
export function liquidityLevels(bars, { n = 3, asOf } = {}) {
  const end = lastIndex(bars, asOf);
  return detectSwings(bars, { n, asOf: end }).map((s) => {
    const buy = s.kind === 'high';
    let status = 'resting', takenAt = null;
    for (let j = s.knownAt + 1; j <= end; j++) {
      const b = bars[j];
      if (buy ? b.h > s.price : b.l < s.price) {
        takenAt = j;
        status = (buy ? b.c <= s.price : b.c >= s.price) ? 'swept' : 'broken';
        break;
      }
    }
    return {
      id: `${buy ? 'bsl' : 'ssl'}@${s.index}`,
      type: 'liquidity',
      side: buy ? 'buy' : 'sell',
      label: buy ? 'BSL' : 'SSL',
      price: s.price,
      swingIndex: s.index,
      index: s.index,
      knownAt: s.knownAt,
      lag: s.lag,
      status,
      takenAt,
      stateAsOf: end,
      rule: PATTERN_RULES.liquidity,
    };
  });
}

// ------------------------------------------------------------------ range
/**
 * Range and equilibrium over bars from..asOf (both inclusive). The Detective panel and the X-Ray
 * line must use the SAME call so they cannot disagree (CA-M14).
 * @returns {{high:number, low:number, eq:number, from:number, asOf:number, zone:'premium'|'discount'|'equilibrium'}|null}
 */
export function equilibrium(bars, { asOf, from = 0 } = {}) {
  const end = lastIndex(bars, asOf);
  const start = Math.max(0, from);
  if (end < start) return null;
  let high = -Infinity, low = Infinity;
  for (let i = start; i <= end; i++) {
    if (bars[i].h > high) high = bars[i].h;
    if (bars[i].l < low) low = bars[i].l;
  }
  const eq = (high + low) / 2;
  const c = bars[end].c;
  return { high, low, eq, from: start, asOf: end, zone: c > eq ? 'premium' : c < eq ? 'discount' : 'equilibrium' };
}

// ------------------------------------------------------------------ all at once
/**
 * Everything known at the close of bar `asOf`.
 * @param {object[]} bars
 * @param {{asOf?:number, n?:number, intervalSec?:number|null, bodyMultiple?:number, rangeFrom?:number}} [opts]
 */
export function analyze(bars, { asOf, n = 3, intervalSec = null, bodyMultiple = 1.4, rangeFrom = 0 } = {}) {
  const end = lastIndex(bars, asOf);
  return {
    asOf: end,
    fvgs: detectFVGs(bars, { asOf: end, intervalSec }),
    swings: detectSwings(bars, { n, asOf: end }),
    orderBlocks: detectOrderBlocks(bars, { asOf: end, bodyMultiple }),
    liquidity: liquidityLevels(bars, { n, asOf: end }),
    range: equilibrium(bars, { asOf: end, from: rangeFrom }),
  };
}
