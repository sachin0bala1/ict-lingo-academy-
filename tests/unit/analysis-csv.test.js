// P3-07: analysis/csv.js parseOHLC (CA-M7, CA-m10) and P3-11 (tools/fetch_yahoo_ict.py output).
// Fixtures: tests/fixtures/csv/*.csv (synthetic data, see README.txt there).
import { test, assert } from './harness.js';
import {
  CsvError, CSV_LIMITS, formatPrice, inferPrecision, mapHeader, parseNumber, parseOHLC, parseTime,
  roundToTick, splitCsvLine, wallTimeToUtcMs,
} from '../../src/analysis/csv.js';

const fixture = async (name) => {
  const res = await fetch(new URL(`../fixtures/csv/${name}`, import.meta.url), { cache: 'no-store' });
  if (!res.ok) throw new Error(`fixture ${name}: HTTP ${res.status}`);
  return res.text();
};
const utc = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
const BOM = String.fromCharCode(0xfeff);

// ------------------------------------------------------------------ fixtures
test('yfinance tz-aware CSV: real UTC times (no "00-05:00" labels), Adj Close ignored, Volume kept (M7 a)', async () => {
  const r = parseOHLC(await fixture('yfinance_tz.csv'));
  assert.eq(r.bars.length, 5);
  assert.deepEq(r.bars.map((b) => b.t), [
    utc(2026, 10, 30, 19, 45), utc(2026, 10, 30, 20, 0), // -04:00 (EDT)
    utc(2026, 11, 2, 14, 30), utc(2026, 11, 2, 14, 45), utc(2026, 11, 2, 15, 0), // -05:00 (EST)
  ]);
  assert.eq(r.columns.time, 'Datetime');
  assert.eq(r.columns.close, 'Close', 'Adj Close must never be taken for Close');
  assert.eq(r.timeFormat, 'iso-offset');
  assert.eq(r.naiveTimeZone, null);
  assert.ok(r.hasVolume);
  assert.deepEq(r.bars[0], { t: utc(2026, 10, 30, 19, 45), o: 7300, h: 7305.5, l: 7298.25, c: 7304, v: 1200 });
  assert.deepEq(r.precision, { decimals: 2, tick: 0.25, distinctPrices: r.precision.distinctPrices, exact: true });
  assert.eq(r.order, 'ascending');
  assert.eq(r.reordered, false);
  assert.eq(r.rejectedCount, 0);
  assert.eq(r.intervalSec, 900);
  assert.eq(r.gaps, 1, 'the weekend gap');
});

test('TradingView export: unix seconds, lowercase headers, "Volume MA" not taken for Volume (M7 d)', async () => {
  const r = parseOHLC(await fixture('tradingview_unix.csv'));
  assert.eq(r.timeFormat, 'unix-s');
  assert.deepEq(r.bars.map((b) => b.t), [1796745600, 1796745900, 1796746200, 1796746500]);
  assert.eq(r.columns.volume, 'Volume');
  assert.deepEq(r.bars.map((b) => b.v), [1200, 1300, 900, 1000]);
  assert.eq(r.bars[0].o, 7300.25);
  assert.eq(r.precision.tick, 0.25);
  assert.eq(r.intervalSec, 300);
});

test('newest-first export is sorted oldest-first and reported (M7 e)', async () => {
  const r = parseOHLC(await fixture('newest_first.csv'));
  assert.eq(r.order, 'descending');
  assert.ok(r.reordered);
  assert.deepEq(r.bars.map((b) => b.t), [utc(2026, 12, 7, 15, 0), utc(2026, 12, 7, 15, 5), utc(2026, 12, 7, 15, 10), utc(2026, 12, 7, 15, 15)]);
  assert.deepEq(r.bars.map((b) => b.c), [7304, 7302, 7306, 7310]);
  assert.ok(r.warnings.some((w) => w.code === 'newest-first'));
});

test('FX with float32 noise: 5 decimals, tick 0.00001, prices format as 1.08345 not 1.08 (M7 b, m10)', async () => {
  const r = parseOHLC(await fixture('fx_eurusd_5dp.csv'));
  assert.eq(r.precision.decimals, 5);
  assert.eq(r.precision.tick, 0.00001);
  assert.ok(r.precision.exact);
  assert.eq(formatPrice(r.bars[0].o, r.precision), '1.08345');
  assert.eq(formatPrice(r.bars[0].l, r.precision), '1.08312');
  assert.deepEq(r.bars.map((b) => b.v), [0, 0, 0]);
});

test('JPY pair: 3 decimals, tick 0.001 (m10)', async () => {
  const r = parseOHLC(await fixture('jpy_3dp.csv'));
  assert.eq(r.precision.decimals, 3);
  assert.eq(r.precision.tick, 0.001);
  assert.eq(formatPrice(r.bars[0].c, r.precision), '155.190');
  assert.eq(r.hasVolume, false);
  assert.ok(r.bars.every((b) => b.v === null));
});

test('bad rows are rejected with line numbers and reasons; duplicates collapse; missing volume is flagged (M7 f)', async () => {
  const r = parseOHLC(await fixture('bad_rows.csv'));
  assert.eq(r.rejectedCount, 6);
  assert.deepEq(r.rejected.map((x) => [x.line, x.reason]), [
    [4, 'high is below open or close'],
    [5, 'low is above open or close'],
    [6, 'open/high/low/close is not a number'],
    [7, 'unrecognised time "not-a-date"'],
    [8, 'price is zero or negative'],
    [9, 'too few columns'],
  ]);
  assert.eq(r.bars.length, 3);
  assert.eq(r.duplicates, 1);
  assert.eq(r.conflictingDuplicates, 1);
  assert.deepEq(r.bars[1], { t: utc(2026, 12, 8, 15, 5), o: 7302, h: 7306, l: 7299, c: 7304.25, v: 120 }, 'last row in file order wins');
  assert.eq(r.flaggedCount, 1);
  assert.deepEq(r.flagged, [{ line: 12, reason: 'volume missing' }]);
  assert.eq(r.bars[2].v, null);
  for (const code of ['rejected-rows', 'duplicates', 'flagged-rows']) assert.ok(r.warnings.some((w) => w.code === code), code);
});

test('P3-11: tools/fetch_yahoo_ict.py output parses (Volume kept, ISO-8601 UTC)', async () => {
  const r = parseOHLC(await fixture('fetch_tool_output.csv'));
  assert.eq(r.timeFormat, 'iso-offset');
  assert.eq(r.columns.volume, 'Volume');
  assert.deepEq(r.bars.map((b) => b.t), [utc(2026, 10, 30, 19, 45), utc(2026, 10, 30, 20, 0), utc(2026, 11, 2, 14, 30), utc(2026, 11, 2, 14, 45)]);
  assert.deepEq(r.bars.map((b) => b.v), [1200, null, 5450, 3100]);
  assert.eq(r.rejectedCount, 0);
  assert.eq(r.precision.tick, 0.25);
});

test('legacy e2e fixtures still parse (yfinance_tz_10bars, synthetic_5m_12bars with a # comment)', async () => {
  const get = async (n) => (await fetch(new URL(`../e2e/fixtures/${n}`, import.meta.url), { cache: 'no-store' })).text();
  const a = parseOHLC(await get('yfinance_tz_10bars.csv'));
  assert.eq(a.bars.length, 10);
  assert.eq(a.bars[0].t, utc(2026, 12, 7, 14, 0));
  const b = parseOHLC(await get('synthetic_5m_12bars.csv'));
  assert.eq(b.bars.length, 12);
  assert.eq(b.timeFormat, 'iso-naive');
  assert.ok(b.warnings.some((w) => w.code === 'naive-time'));
});

// ------------------------------------------------------------------ inline formats
test('no header: positional time,open,high,low,close[,volume] with a warning', () => {
  const r = parseOHLC('1796745600,10,11,9,10.5,7\n1796745660,10.5,11,10,10.75,8\n');
  assert.eq(r.header, false);
  assert.ok(r.warnings.some((w) => w.code === 'no-header'));
  assert.deepEq(r.bars[1], { t: 1796745660, o: 10.5, h: 11, l: 10, c: 10.75, v: 8 });
});

test('unix milliseconds are detected', () => {
  const r = parseOHLC('timestamp,open,high,low,close\n1796745600000,10,11,9,10\n1796745660000,10,11,9,10\n');
  assert.eq(r.timeFormat, 'unix-ms');
  assert.deepEq(r.bars.map((b) => b.t), [1796745600, 1796745660]);
});

test('MetaTrader style: <DATE>,<TIME> columns, dotted dates, tab delimiter', () => {
  const r = parseOHLC('<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\n2026.12.07\t09:30\t1.1\t1.2\t1.0\t1.15\t5\n');
  assert.eq(r.delimiter, '\t');
  assert.eq(r.bars[0].t, utc(2026, 12, 7, 9, 30));
  assert.eq(r.bars[0].v, 5);
});

test('semicolon files with decimal commas; quoted thousands separators (M7 g)', () => {
  const a = parseOHLC('Date;Open;High;Low;Close\n2026-12-07T10:00:00Z;1,0834;1,0840;1,0830;1,0838\n');
  assert.eq(a.delimiter, ';');
  assert.deepEq([a.bars[0].o, a.bars[0].h, a.bars[0].l, a.bars[0].c], [1.0834, 1.084, 1.083, 1.0838]);
  const b = parseOHLC('Date,Open,High,Low,Close,Volume\n2026-12-07T10:00:00Z,"21,234.50","21,240.00","21,230.25","21,238.75","1,200"\n');
  assert.deepEq(b.bars[0], { t: utc(2026, 12, 7, 10), o: 21234.5, h: 21240, l: 21230.25, c: 21238.75, v: 1200 });
});

test('BOM, CRLF, case-insensitive headers, blank lines', () => {
  const r = parseOHLC(`${BOM}DATETIME,OPEN,HIGH,LOW,CLOSE\r\n\r\n2026-12-07 15:00:00Z,1,2,0.5,1.5\r\n`);
  assert.eq(r.bars.length, 1);
  assert.eq(r.columns.time, 'DATETIME');
});

test('naive timestamps: UTC by default (warned), or an IANA zone with DST', () => {
  const text = 'Date,Open,High,Low,Close\n2026-07-07 09:30:00,1,2,0.5,1.5\n2026-12-07 09:30:00,1,2,0.5,1.5\n';
  const a = parseOHLC(text);
  assert.eq(a.naiveTimeZone, 'UTC');
  assert.eq(a.bars[0].t, utc(2026, 7, 7, 9, 30));
  const b = parseOHLC(text, { naiveTimeZone: 'America/New_York' });
  assert.deepEq(b.bars.map((x) => x.t), [utc(2026, 7, 7, 13, 30), utc(2026, 12, 7, 14, 30)]);
  assert.throws(() => parseOHLC(text, { naiveTimeZone: 'Mars/Olympus' }), CsvError);
});

test('date-only rows are session dates (never shifted by a zone)', () => {
  const r = parseOHLC('Date,Open,High,Low,Close\n2026-12-07,1,2,0.5,1.5\n2026-12-08,1,2,0.5,1.5\n', { naiveTimeZone: 'America/New_York' });
  assert.ok(r.dateOnly);
  assert.eq(r.bars[0].t, utc(2026, 12, 7));
  assert.eq(r.intervalSec, 86400);
});

test('parseTime: offsets, fractions, invalid calendar dates and hours', () => {
  assert.eq(parseTime('2026-12-07T09:30:00+05:30').ms, Date.UTC(2026, 11, 7, 4, 0));
  assert.eq(parseTime('2026-12-07T09:30:00-0500').ms, Date.UTC(2026, 11, 7, 14, 30));
  assert.eq(parseTime('2026-12-07 09:30:00.250Z').ms, Date.UTC(2026, 11, 7, 9, 30, 0, 250));
  assert.eq(parseTime('2026-12-07T09:30Z').kind, 'iso-offset');
  assert.eq(parseTime('2026-02-30'), null);
  assert.eq(parseTime('2026-12-07 24:00:00Z'), null);
  assert.eq(parseTime('12/07/2026'), null, 'ambiguous US/EU dates are not guessed');
  assert.eq(parseTime(''), null);
  assert.eq(parseTime('99999999999999'), null);
});

test('wallTimeToUtcMs handles both DST edges in New York', () => {
  assert.eq(wallTimeToUtcMs(2026, 3, 8, 12, 0, 0, 0, 'America/New_York'), Date.UTC(2026, 2, 8, 16, 0));
  assert.eq(wallTimeToUtcMs(2026, 11, 1, 12, 0, 0, 0, 'America/New_York'), Date.UTC(2026, 10, 1, 17, 0));
});

// ------------------------------------------------------------------ errors and limits
test('fatal problems throw CsvError with a code', () => {
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof CsvError); return e.code; } return null; };
  assert.eq(code(() => parseOHLC(42)), 'not-text');
  assert.eq(code(() => parseOHLC('')), 'empty');
  assert.eq(code(() => parseOHLC('# only a comment\n')), 'empty');
  assert.eq(code(() => parseOHLC('Date,Open,High,Low\n2026-12-07,1,2,0.5\n')), 'missing-columns');
  assert.eq(code(() => parseOHLC('Open,High,Low,Close\n1,2,0.5,1.5\n')), 'missing-columns');
  assert.eq(code(() => parseOHLC('Date,Open,High,Low,Close\nx,1,2,0.5,1.5\n')), 'no-valid-rows');
  assert.eq(code(() => parseOHLC('x'.repeat(101), { maxChars: 100 })), 'too-large');
  const rows = 'Date,Open,High,Low,Close\n' + Array.from({ length: 6 }, (_, i) => `${1796745600 + i * 60},1,2,0.5,1.5`).join('\n');
  assert.eq(code(() => parseOHLC(rows, { maxRows: 5 })), 'too-many-rows');
  assert.eq(parseOHLC(rows, { maxRows: 6 }).bars.length, 6);
  assert.ok(CSV_LIMITS.maxChars >= 1_000_000 && CSV_LIMITS.maxRows >= 100_000);
});

test('rejected list is capped but the count is exact', () => {
  const lines = ['Date,Open,High,Low,Close', '2026-12-07T00:00:00Z,1,2,0.5,1.5'];
  for (let i = 0; i < 80; i++) lines.push(`bad${i},1,2,0.5,1.5`);
  const r = parseOHLC(lines.join('\n'));
  assert.eq(r.rejectedCount, 80);
  assert.eq(r.rejected.length, CSV_LIMITS.maxRejectedListed);
});

// ------------------------------------------------------------------ helpers
test('helpers: splitCsvLine, parseNumber, mapHeader, inferPrecision, formatPrice, roundToTick', () => {
  assert.deepEq(splitCsvLine('a,"b,c","d"""'), ['a', 'b,c', 'd"']);
  assert.eq(parseNumber('1,234.5'), 1234.5);
  assert.ok(Number.isNaN(parseNumber('12abc')));
  assert.ok(Number.isNaN(parseNumber('')));
  assert.eq(parseNumber('1,5', ';'), 1.5);
  assert.eq(mapHeader(['2026-12-07', '1', '2', '0.5', '1.5']), null);
  assert.eq(mapHeader(['Date', 'Open', 'High', 'Low', 'Close', 'Adj Close']).close, 4);
  assert.deepEq(inferPrecision([7300, 7300.25, 7301.5]), { decimals: 2, tick: 0.25, distinctPrices: 3, exact: true });
  assert.deepEq(inferPrecision([7300, 7301, 7305]), { decimals: 0, tick: 1, distinctPrices: 3, exact: true });
  assert.eq(inferPrecision([0.001234567891]).exact, false);
  assert.eq(formatPrice(1.5, 3), '1.500');
  assert.eq(formatPrice(NaN, 2), '-');
  assert.eq(roundToTick(7300.13, 0.25, 2), 7300.25);
  assert.eq(roundToTick(1.083449, 0.00001), 1.08345);
});
