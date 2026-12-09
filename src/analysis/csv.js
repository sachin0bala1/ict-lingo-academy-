// OHLC(V) CSV parsing [PURE] (PLAN P3-07; fixes CA-M7 and CA-m10).
//
// No DOM, no storage, no clock. Every function takes its input and returns plain data.
//
//   parseOHLC(text, options) -> { bars, columns, precision, warnings, rejected, ... }
//
// Output bars: { t, o, h, l, c, v } with t = UTC epoch SECONDS (PLAN §3.1 "Time"), sorted
// ascending, one bar per timestamp; v = volume or null when the file has none.
//
// What it handles (each item maps to CA-M7 a-g or CA-m10):
//  * Header row mapped by NAME, case-insensitive: time from Date / Datetime / Time / Timestamp
//    (also "Date"+"Time" in two columns, MetaTrader "<DATE>"); Open / High / Low / Close / Volume.
//    "Adj Close" is never taken for Close. No header -> positional time,open,high,low,close[,volume]
//    with a warning. (M7 d)
//  * Time: ISO-8601 with an offset ("2026-12-07 09:30:00-05:00", "...Z"), naive ISO (interpreted in
//    options.naiveTimeZone, default UTC, with a warning), date-only ("2026-12-07"), unix seconds and
//    unix milliseconds (TradingView). Never a .slice() of the string. (M7 a)
//  * Newest-first or unordered files are sorted ascending (and reported). Duplicate timestamps are
//    collapsed (the LAST row in file order wins, like backtest/src/data.py). (M7 e)
//  * OHLC sanity: finite, > 0, high >= max(open, close), low <= min(open, close). Bad rows are
//    REJECTED (listed with line number and reason); a bad or negative volume only FLAGS the row
//    (v = null). Yahoo does emit such bars: code_audit.md M7 (f). (M7 f)
//  * Quoted numbers with thousands separators ("1,234.50"); decimal commas in ';'/tab files. (M7 g)
//  * Price precision and tick inferred from the data (FX 5 dp, JPY 3 dp, ES 0.25 ticks), tolerant of
//    float32 noise in yfinance output. Use formatPrice()/precision.decimals everywhere. (M7 b, m10)
//  * Size limits: options.maxChars and options.maxRows; over either -> CsvError.

export const CSV_LIMITS = Object.freeze({
  maxChars: 10_000_000, // characters of text (the view should also check File.size before reading)
  maxRows: 250_000, // data lines (non-empty, non-comment)
  maxRejectedListed: 50, // rejected/flagged rows listed individually; the counts are always exact
  maxDecimals: 8,
});

export class CsvError extends Error {
  /**
   * @param {string} code  machine-readable: not-text | too-large | too-many-rows | empty |
   *                       missing-columns | no-valid-rows | bad-option
   * @param {string} message human-readable
   * @param {object} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'CsvError';
    this.code = code;
    this.details = details;
  }
}

// ------------------------------------------------------------------ header mapping
const ALIASES = Object.freeze({
  time: ['datetime', 'date time', 'date/time', 'timestamp', 'time', 'date', 'ts utc', 'ts', 'gmt time',
    'local time', 'open time', 'time utc', 'time (utc)', 'unix', 'unix time'],
  open: ['open', 'o', 'open price'],
  high: ['high', 'h', 'high price'],
  low: ['low', 'l', 'low price'],
  close: ['close', 'c', 'close price', 'last'],
  volume: ['volume', 'vol', 'v', 'tick volume', 'tickvol', 'real volume'],
});

export function normaliseHeader(name) {
  return String(name)
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[<>]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Map header cells to column indexes. Returns null when the row does not look like a header.
 * @param {string[]} cells
 * @returns {{time:number, date:number, timeOfDay:number, open:number, high:number, low:number,
 *            close:number, volume:number, names:object}|null}
 */
export function mapHeader(cells) {
  const norm = cells.map(normaliseHeader);
  const find = (aliases) => {
    for (const a of aliases) {
      const i = norm.indexOf(a);
      if (i !== -1) return i;
    }
    return -1;
  };
  const m = {
    open: find(ALIASES.open), high: find(ALIASES.high), low: find(ALIASES.low),
    close: find(ALIASES.close), volume: find(ALIASES.volume),
    time: -1, date: -1, timeOfDay: -1,
  };
  const dateIdx = norm.indexOf('date');
  const timeIdx = norm.indexOf('time');
  if (dateIdx !== -1 && timeIdx !== -1) {
    // MetaTrader-style: separate Date and Time columns.
    m.date = dateIdx;
    m.timeOfDay = timeIdx;
  } else {
    m.time = find(ALIASES.time);
  }
  const hasTime = m.time !== -1 || m.date !== -1;
  const any = hasTime || m.open !== -1 || m.high !== -1 || m.low !== -1 || m.close !== -1;
  if (!any) return null;
  const pick = (i) => (i === -1 ? null : cells[i].replace(/^\uFEFF/, '').trim());
  m.names = {
    time: m.date !== -1 ? `${pick(m.date)} + ${pick(m.timeOfDay)}` : pick(m.time),
    open: pick(m.open), high: pick(m.high), low: pick(m.low), close: pick(m.close), volume: pick(m.volume),
  };
  return m;
}

// ------------------------------------------------------------------ CSV splitting
/** Split one CSV line on `delim`, honouring double quotes ("" = literal quote). */
export function splitCsvLine(line, delim = ',') {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function countOutsideQuotes(line, ch) {
  let n = 0;
  let q = false;
  for (const x of line) {
    if (x === '"') q = !q;
    else if (!q && x === ch) n++;
  }
  return n;
}

export function detectDelimiter(line) {
  const counts = [[',', countOutsideQuotes(line, ',')], [';', countOutsideQuotes(line, ';')], ['\t', countOutsideQuotes(line, '\t')]];
  let best = counts[0];
  for (const c of counts) if (c[1] > best[1]) best = c;
  return best[0];
}

// ------------------------------------------------------------------ numbers
const PLAIN_NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const THOUSANDS = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;
const DECIMAL_COMMA = /^[+-]?\d+,\d+$/;

/** Parse a numeric cell; NaN when it is not a number. */
export function parseNumber(raw, delim = ',') {
  let s = String(raw ?? '').trim();
  if (s === '') return NaN;
  if (THOUSANDS.test(s) && !(delim !== ',' && DECIMAL_COMMA.test(s))) s = s.replace(/,/g, '');
  else if (delim !== ',' && DECIMAL_COMMA.test(s)) s = s.replace(',', '.');
  if (!PLAIN_NUM.test(s)) return NaN;
  return Number(s);
}

// ------------------------------------------------------------------ time
const ISO_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:T|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?$/i;
const UNIX_RE = /^\d{9,13}(\.\d+)?$/;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;

const tzFormatters = new Map();
function tzFormatter(timeZone) {
  let f = tzFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    tzFormatters.set(timeZone, f);
  }
  return f;
}

/** Offset (ms) of an IANA zone from UTC at a given instant (whole seconds). */
export function zoneOffsetMs(epochMs, timeZone) {
  const parts = {};
  for (const p of tzFormatter(timeZone).formatToParts(new Date(epochMs))) parts[p.type] = p.value;
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** Wall-clock time in `timeZone` -> UTC epoch ms (DST-aware; a skipped/repeated hour resolves to one instant). */
export function wallTimeToUtcMs(y, mo, d, h, mi, s, ms, timeZone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s, ms);
  if (timeZone === 'UTC') return guess;
  const off1 = zoneOffsetMs(guess, timeZone);
  let t = guess - off1;
  const off2 = zoneOffsetMs(t, timeZone);
  if (off2 !== off1) t = guess - off2;
  return t;
}

/**
 * Parse one time cell.
 * @returns {{ms:number, kind:'iso-offset'|'iso-naive'|'date'|'unix-s'|'unix-ms'}|null}
 */
export function parseTime(raw, naiveTimeZone = 'UTC') {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  if (UNIX_RE.test(s)) {
    const n = Number(s);
    const kind = n >= 1e11 ? 'unix-ms' : 'unix-s';
    const ms = kind === 'unix-ms' ? n : n * 1000;
    const y = new Date(ms).getUTCFullYear();
    if (y < 1970 || y > MAX_YEAR) return null;
    return { ms: Math.floor(ms), kind };
  }
  const m = ISO_RE.exec(s);
  if (!m) return null;
  const [, Y, Mo, D, H, Mi, S, F, Z] = m;
  const y = +Y, mo = +Mo, d = +D;
  if (y < MIN_YEAR || y > MAX_YEAR || mo < 1 || mo > 12 || d < 1) return null;
  const dayCheck = new Date(Date.UTC(y, mo - 1, d));
  if (dayCheck.getUTCMonth() !== mo - 1 || dayCheck.getUTCDate() !== d) return null;
  if (H === undefined) {
    return { ms: Date.UTC(y, mo - 1, d), kind: 'date' };
  }
  const h = +H, mi = +Mi, sec = S === undefined ? 0 : +S;
  const ms = F === undefined ? 0 : Math.floor(Number(`0.${F}`) * 1000);
  if (h > 23 || mi > 59 || sec > 59) return null;
  if (Z !== undefined) {
    let offMin = 0;
    const z = Z.toUpperCase();
    if (z !== 'Z' && z !== 'UTC' && z !== 'GMT') {
      const sign = z[0] === '-' ? -1 : 1;
      const digits = z.slice(1).replace(':', '');
      const oh = +digits.slice(0, 2), om = digits.length > 2 ? +digits.slice(2, 4) : 0;
      if (oh > 14 || om > 59) return null;
      offMin = sign * (oh * 60 + om);
    }
    return { ms: Date.UTC(y, mo - 1, d, h, mi, sec, ms) - offMin * 60000, kind: 'iso-offset' };
  }
  return { ms: wallTimeToUtcMs(y, mo, d, h, mi, sec, ms, naiveTimeZone), kind: 'iso-naive' };
}

// ------------------------------------------------------------------ precision
const FLOAT32_REL = 1.2e-7; // relative rounding noise of float32 values (yfinance FX output)

function minDecimals(v, maxDecimals) {
  const tol = Math.max(1e-12, Math.abs(v) * FLOAT32_REL);
  for (let d = 0; d <= maxDecimals; d++) {
    const p = 10 ** d;
    if (Math.abs(v - Math.round(v * p) / p) <= tol) return d;
  }
  return -1;
}

function gcd(a, b) {
  a = Math.abs(a); b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Infer display precision and tick size from prices.
 * decimals = the smallest number of decimals that represents every price (float32 noise tolerated);
 * tick = the greatest common step between prices at that precision (e.g. ES 0.25).
 * @param {number[]} values
 * @returns {{decimals:number, tick:number, distinctPrices:number, exact:boolean}}
 */
export function inferPrecision(values, maxDecimals = CSV_LIMITS.maxDecimals) {
  const vals = values.filter((v) => Number.isFinite(v));
  if (!vals.length) return { decimals: 2, tick: 0.01, distinctPrices: 0, exact: false };
  let decimals = 0;
  let exact = true;
  for (const v of vals) {
    const d = minDecimals(v, maxDecimals);
    if (d === -1) { exact = false; decimals = maxDecimals; break; }
    if (d > decimals) decimals = d;
  }
  const p = 10 ** decimals;
  const units = [...new Set(vals.map((v) => Math.round(v * p)))];
  let g = 0;
  for (let i = 1; i < units.length; i++) g = gcd(g, units[i] - units[0]);
  if (g === 0) g = 1;
  const tick = Number((g / p).toFixed(decimals));
  return { decimals, tick, distinctPrices: units.length, exact };
}

/** Format a price with a precision from inferPrecision() (or a plain number of decimals). */
export function formatPrice(value, precision) {
  const d = typeof precision === 'number' ? precision : (precision && Number.isInteger(precision.decimals) ? precision.decimals : 2);
  if (!Number.isFinite(value)) return '-';
  return Number(value).toFixed(Math.max(0, Math.min(CSV_LIMITS.maxDecimals, d)));
}

/** Round a price to the nearest multiple of `tick`, printed with `decimals` (avoids float tails). */
export function roundToTick(value, tick, decimals) {
  if (!Number.isFinite(value) || !(tick > 0)) return value;
  const d = Number.isInteger(decimals) ? decimals : Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9));
  return Number((Math.round(value / tick) * tick).toFixed(d));
}

// ------------------------------------------------------------------ main
/**
 * Parse OHLC(V) CSV text.
 *
 * @param {string} text
 * @param {{naiveTimeZone?: string, maxChars?: number, maxRows?: number}} [options]
 *   naiveTimeZone: IANA zone for timestamps WITHOUT an offset (default 'UTC'; e.g.
 *   'America/New_York' for an exchange-local export). Date-only rows are never shifted.
 * @returns {{
 *   bars: {t:number,o:number,h:number,l:number,c:number,v:(number|null)}[],
 *   header: boolean, delimiter: string,
 *   columns: {time:string|null, open:string|null, high:string|null, low:string|null, close:string|null, volume:string|null},
 *   hasVolume: boolean,
 *   timeFormat: 'iso-offset'|'iso-naive'|'date'|'unix-s'|'unix-ms'|'mixed',
 *   timeFormats: string[], naiveTimeZone: string|null, dateOnly: boolean,
 *   order: 'ascending'|'descending'|'unordered', reordered: boolean,
 *   duplicates: number, conflictingDuplicates: number,
 *   dataRows: number,
 *   rejected: {line:number, reason:string, text:string}[], rejectedCount: number,
 *   flagged: {line:number, reason:string}[], flaggedCount: number,
 *   precision: {decimals:number, tick:number, distinctPrices:number, exact:boolean},
 *   intervalSec: number|null, gaps: number,
 *   warnings: {code:string, message:string}[],
 * }}
 * @throws {CsvError}
 */
export function parseOHLC(text, options = {}) {
  const naiveTimeZone = options.naiveTimeZone ?? 'UTC';
  const maxChars = options.maxChars ?? CSV_LIMITS.maxChars;
  const maxRows = options.maxRows ?? CSV_LIMITS.maxRows;
  if (typeof text !== 'string') throw new CsvError('not-text', 'CSV input must be text');
  if (text.length > maxChars) {
    throw new CsvError('too-large', `CSV is too large (${text.length} characters; limit ${maxChars})`, { size: text.length, limit: maxChars });
  }
  if (naiveTimeZone !== 'UTC') {
    try { tzFormatter(naiveTimeZone); } catch { throw new CsvError('bad-option', `unknown time zone ${naiveTimeZone}`); }
  }

  // Lines with their 1-based line numbers; skip blanks and '#' comments.
  const raw = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i].trim();
    if (s === '' || s.startsWith('#')) continue;
    lines.push({ no: i + 1, s });
  }
  if (!lines.length) throw new CsvError('empty', 'CSV has no data');

  const delimiter = detectDelimiter(lines[0].s);
  const warnings = [];
  const warn = (code, message) => warnings.push({ code, message });

  let map = mapHeader(splitCsvLine(lines[0].s, delimiter));
  let header = true;
  let dataLines;
  if (map) {
    dataLines = lines.slice(1);
    const missing = ['open', 'high', 'low', 'close'].filter((k) => map[k] === -1);
    if (map.time === -1 && map.date === -1) missing.unshift('time');
    if (missing.length) {
      throw new CsvError('missing-columns', `CSV header is missing column(s): ${missing.join(', ')}`, { missing, header: lines[0].s });
    }
  } else {
    header = false;
    const first = splitCsvLine(lines[0].s, delimiter);
    map = { time: 0, date: -1, timeOfDay: -1, open: 1, high: 2, low: 3, close: 4, volume: first.length > 5 ? 5 : -1,
      names: { time: '#1', open: '#2', high: '#3', low: '#4', close: '#5', volume: first.length > 5 ? '#6' : null } };
    dataLines = lines;
    warn('no-header', 'No header row: columns read by position as time, open, high, low, close[, volume].');
  }
  if (dataLines.length > maxRows) {
    throw new CsvError('too-many-rows', `CSV has too many rows (${dataLines.length}; limit ${maxRows})`, { rows: dataLines.length, limit: maxRows });
  }

  const need = Math.max(map.time, map.date, map.timeOfDay, map.open, map.high, map.low, map.close) + 1;
  const rejected = [];
  let rejectedCount = 0;
  const flagged = [];
  let flaggedCount = 0;
  const reject = (ln, reason) => {
    rejectedCount++;
    if (rejected.length < CSV_LIMITS.maxRejectedListed) rejected.push({ line: ln.no, reason, text: ln.s.slice(0, 200) });
  };
  const flag = (ln, reason) => {
    flaggedCount++;
    if (flagged.length < CSV_LIMITS.maxRejectedListed) flagged.push({ line: ln.no, reason });
  };

  const parsed = []; // file order
  const kinds = new Set();
  for (const ln of dataLines) {
    const cells = splitCsvLine(ln.s, delimiter);
    if (cells.length < need) { reject(ln, 'too few columns'); continue; }
    const timeText = map.date !== -1 ? `${cells[map.date]} ${cells[map.timeOfDay]}` : cells[map.time];
    const tm = parseTime(timeText, naiveTimeZone);
    if (!tm) { reject(ln, `unrecognised time "${String(timeText).slice(0, 40)}"`); continue; }
    const o = parseNumber(cells[map.open], delimiter);
    const h = parseNumber(cells[map.high], delimiter);
    const l = parseNumber(cells[map.low], delimiter);
    const c = parseNumber(cells[map.close], delimiter);
    if (![o, h, l, c].every(Number.isFinite)) { reject(ln, 'open/high/low/close is not a number'); continue; }
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) { reject(ln, 'price is zero or negative'); continue; }
    if (h < l) { reject(ln, 'high is below low'); continue; }
    if (h < Math.max(o, c)) { reject(ln, 'high is below open or close'); continue; }
    if (l > Math.min(o, c)) { reject(ln, 'low is above open or close'); continue; }
    let v = null;
    if (map.volume !== -1) {
      const vr = cells[map.volume];
      const vn = parseNumber(vr, delimiter);
      if (vr === undefined || vr === '') flag(ln, 'volume missing');
      else if (!Number.isFinite(vn)) flag(ln, 'volume is not a number');
      else if (vn < 0) flag(ln, 'volume is negative');
      else v = vn;
    }
    kinds.add(tm.kind);
    parsed.push({ t: Math.floor(tm.ms / 1000), o, h, l, c, v, line: ln.no });
  }
  if (!parsed.length) {
    throw new CsvError('no-valid-rows', `No valid OHLC rows (${rejectedCount} rejected)`, { rejected, rejectedCount });
  }

  // Order as found in the file.
  let asc = 0, desc = 0;
  for (let i = 1; i < parsed.length; i++) {
    if (parsed[i].t > parsed[i - 1].t) asc++;
    else if (parsed[i].t < parsed[i - 1].t) desc++;
  }
  const order = desc === 0 ? 'ascending' : asc === 0 ? 'descending' : 'unordered';
  const reordered = order !== 'ascending';
  if (order === 'descending') warn('newest-first', 'Rows were newest-first; they were sorted oldest-first for replay.');
  if (order === 'unordered') warn('unordered', 'Rows were out of time order; they were sorted oldest-first.');

  // Stable sort by time, then collapse duplicates (last row in file order wins).
  const sorted = parsed.map((b, i) => ({ b, i })).sort((x, y) => x.b.t - y.b.t || x.i - y.i).map((x) => x.b);
  const bars = [];
  let duplicates = 0, conflictingDuplicates = 0;
  for (const b of sorted) {
    const prev = bars[bars.length - 1];
    if (prev && prev.t === b.t) {
      duplicates++;
      if (prev.o !== b.o || prev.h !== b.h || prev.l !== b.l || prev.c !== b.c || prev.v !== b.v) conflictingDuplicates++;
      bars[bars.length - 1] = { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    } else {
      bars.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    }
  }
  if (duplicates) {
    warn('duplicates', `${duplicates} duplicate timestamp(s) collapsed (${conflictingDuplicates} with different prices; the last row in the file was kept).`);
  }
  if (rejectedCount) warn('rejected-rows', `${rejectedCount} row(s) rejected (see rejected[]).`);
  if (flaggedCount) warn('flagged-rows', `${flaggedCount} row(s) kept with volume set to null (see flagged[]).`);

  const timeFormats = [...kinds].sort();
  const timeFormat = timeFormats.length === 1 ? timeFormats[0] : 'mixed';
  if (kinds.has('iso-naive')) {
    warn('naive-time', `Timestamps had no UTC offset; they were read as ${naiveTimeZone} time.`);
  }
  if (timeFormat === 'mixed') warn('mixed-time', `Mixed time formats: ${timeFormats.join(', ')}.`);
  const dateOnly = timeFormat === 'date';

  // Typical bar spacing (median of positive differences) and the number of larger gaps.
  let intervalSec = null, gaps = 0;
  if (bars.length > 1) {
    const diffs = [];
    for (let i = 1; i < bars.length; i++) diffs.push(bars[i].t - bars[i - 1].t);
    const s = [...diffs].sort((a, b) => a - b);
    intervalSec = s[Math.floor((s.length - 1) / 2)];
    gaps = diffs.filter((d) => d > intervalSec).length;
  }

  const prices = [];
  for (const b of bars) prices.push(b.o, b.h, b.l, b.c);
  const precision = inferPrecision(prices);
  if (!precision.exact) warn('precision', `Price precision could not be inferred exactly; using ${precision.decimals} decimals.`);

  return {
    bars,
    header,
    delimiter,
    columns: { ...map.names },
    hasVolume: map.volume !== -1,
    timeFormat,
    timeFormats,
    naiveTimeZone: kinds.has('iso-naive') ? naiveTimeZone : null,
    dateOnly,
    order,
    reordered,
    duplicates,
    conflictingDuplicates,
    dataRows: dataLines.length,
    rejected,
    rejectedCount,
    flagged,
    flaggedCount,
    precision,
    intervalSec,
    gaps,
    warnings,
  };
}
