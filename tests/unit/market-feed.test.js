// P2-15: data/market-feed.js (CA-B5, CA-M6, CA-m11) with a fake fetch; no network.
import { test, assert } from './harness.js';
import {
  FeedError, buildKlinesUrl, createRequestGate, dropFormingCandle, fetchKlines, parseKline, validateKlines,
} from '../../src/data/market-feed.js';
import { MARKET_FEED } from '../../src/config.js';
import { formatNyTime, NY_TIME_LABEL } from '../../src/core/nytime.js';

const T0 = Date.UTC(2026, 11, 8, 15, 0, 0); // 2026-12-08 15:00 UTC = 10:00 ET
const MIN15 = 900000;
const kline = (i, o = 100 + i) => [T0 + i * MIN15, String(o), String(o + 2), String(o - 1), String(o + 1), '1', T0 + (i + 1) * MIN15 - 1, '0', 1, '0', '0', '0'];
const klines = (n) => Array.from({ length: n }, (_, i) => kline(i));
const AFTER_ALL = T0 + 100 * MIN15;

function fakeFetch(handlers) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push(url);
    const host = new URL(url).hostname;
    const h = handlers[host];
    if (!h) throw new TypeError('Failed to fetch');
    return h(url, init);
  };
  impl.calls = calls;
  return impl;
}
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const status = (code) => async () => ({ ok: false, status: code, json: async () => ({}) });

test('host order: data-api.binance.vision first, api.binance.com second (B5)', () => {
  assert.deepEq([...MARKET_FEED.hosts], ['https://data-api.binance.vision', 'https://api.binance.com']);
});

test('buildKlinesUrl whitelists symbol and interval', () => {
  assert.eq(buildKlinesUrl('https://data-api.binance.vision', { symbol: 'BTCUSDT', interval: '15m', limit: 33 }),
    'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=15m&limit=33');
  assert.throws(() => buildKlinesUrl('https://x', { symbol: 'BTC&x=1', interval: '15m', limit: 3 }), FeedError);
  assert.throws(() => buildKlinesUrl('https://x', { symbol: 'BTCUSDT', interval: '2d', limit: 3 }), FeedError);
});

test('parseKline rejects malformed rows', () => {
  assert.deepEq(parseKline(kline(0)), { openTime: T0, closeTime: T0 + MIN15 - 1, o: 100, h: 102, l: 99, c: 101 });
  assert.eq(parseKline(null), null);
  assert.eq(parseKline([1, 2, 3]), null);
  assert.eq(parseKline([T0, 'x', '2', '1', '1', '0', T0 + 1]), null);
  assert.eq(parseKline([T0, '1', '0.5', '0.4', '1', '0', T0 + 1]), null, 'high below open');
  assert.eq(parseKline([T0, '-1', '2', '-2', '1', '0', T0 + 1]), null, 'negative price');
  assert.eq(parseKline([T0, '1', '2', '0.5', '1', '0', T0 - 1]), null, 'close time before open time');
});

test('validateKlines: needs an array with >= 3 good rows; drops bad rows; sorts and dedupes', () => {
  assert.ok(!validateKlines({ code: 0 }).ok);
  assert.ok(!validateKlines([]).ok, 'empty array (M6)');
  assert.ok(!validateKlines([kline(0), kline(1)]).ok);
  const r = validateKlines([kline(2), kline(0), ['junk'], kline(1), kline(1)]);
  assert.ok(r.ok);
  assert.deepEq(r.bars.map((b) => b.openTime), [T0, T0 + MIN15, T0 + 2 * MIN15]);
  assert.eq(r.dropped, 2);
});

test('dropFormingCandle drops the last bar only while it has not closed (m11)', () => {
  const bars = validateKlines(klines(4)).bars;
  const forming = dropFormingCandle(bars, T0 + 3 * MIN15 + 60000);
  assert.ok(forming.droppedForming);
  assert.eq(forming.bars.length, 3);
  const closed = dropFormingCandle(bars, AFTER_ALL);
  assert.ok(!closed.droppedForming);
  assert.eq(closed.bars.length, 4);
});

test('fetchKlines uses binance.vision when it works', async () => {
  const f = fakeFetch({ 'data-api.binance.vision': ok(klines(33)), 'api.binance.com': status(451) });
  const r = await fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: AFTER_ALL, fetchImpl: f });
  assert.eq(r.host, 'https://data-api.binance.vision');
  assert.eq(r.bars.length, 33);
  assert.eq(f.calls.length, 1);
});

test('fetchKlines falls back to api.binance.com, then fails with both reasons', async () => {
  const f = fakeFetch({ 'data-api.binance.vision': status(503), 'api.binance.com': ok(klines(5)) });
  const r = await fetchKlines({ symbol: 'ETHUSDT', interval: '5m', nowMs: AFTER_ALL, fetchImpl: f });
  assert.eq(r.host, 'https://api.binance.com');
  const g = fakeFetch({ 'data-api.binance.vision': ok([]), 'api.binance.com': status(451) });
  const err = await assert.rejects(fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: AFTER_ALL, fetchImpl: g }), FeedError);
  assert.ok(/data-api\.binance\.vision: only 0 valid candles/.test(err.message), err.message);
  assert.ok(/api\.binance\.com: HTTP 451/.test(err.message), err.message);
});

test('network errors and non-JSON bodies become FeedErrors', async () => {
  const f = fakeFetch({ 'api.binance.com': async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }) });
  const err = await assert.rejects(fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: AFTER_ALL, fetchImpl: f }), FeedError);
  assert.ok(/data-api\.binance\.vision: network error/.test(err.message));
  assert.ok(/api\.binance\.com: response is not JSON/.test(err.message));
});

test('each host request times out (AbortController)', async () => {
  const hang = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const f = fakeFetch({ 'data-api.binance.vision': hang, 'api.binance.com': hang });
  const started = performance.now();
  const err = await assert.rejects(fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: AFTER_ALL, fetchImpl: f, timeoutMs: 50 }), FeedError);
  assert.ok(/timed out after 50 ms/.test(err.message), err.message);
  assert.ok(performance.now() - started < 2000);
});

test('an outer abort cancels without trying the next host', async () => {
  const gate = createRequestGate();
  const token = gate.next();
  const hang = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const f = fakeFetch({ 'data-api.binance.vision': hang, 'api.binance.com': hang });
  const p = fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: AFTER_ALL, fetchImpl: f, signal: token.signal, timeoutMs: 5000 });
  gate.cancel();
  const err = await assert.rejects(p);
  assert.eq(err.name, 'AbortError');
  assert.eq(f.calls.length, 1);
});

test('the forming candle is dropped from a fetched response', async () => {
  const f = fakeFetch({ 'data-api.binance.vision': ok(klines(33)) });
  const r = await fetchKlines({ symbol: 'BTCUSDT', interval: '15m', nowMs: T0 + 32 * MIN15 + 1000, fetchImpl: f });
  assert.ok(r.droppedForming);
  assert.eq(r.bars.length, 32);
});

test('request gate: only the newest token is current (M6)', () => {
  const gate = createRequestGate();
  const a = gate.next();
  assert.ok(gate.isCurrent(a));
  const b = gate.next();
  assert.ok(a.signal.aborted, 'older request is aborted');
  assert.ok(!gate.isCurrent(a));
  assert.ok(gate.isCurrent(b));
  gate.cancel();
  assert.ok(!gate.isCurrent(b));
  assert.ok(b.signal.aborted);
});

test('times are shown in ET (New York), DST-aware (m11)', () => {
  assert.eq(NY_TIME_LABEL, 'ET (New York)');
  assert.eq(formatNyTime(T0), '10:00');                                  // EST, UTC-5
  assert.eq(formatNyTime(Date.UTC(2026, 6, 1, 14, 30)), '10:30');        // EDT, UTC-4
  assert.eq(formatNyTime(Date.UTC(2026, 2, 8, 6, 30)), '01:30');         // before spring-forward
  assert.eq(formatNyTime(Date.UTC(2026, 2, 8, 7, 30)), '03:30');         // after spring-forward
});
