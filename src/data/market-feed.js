// Public crypto klines for Chart Detective (CA-B5, CA-M6, CA-m11, PLAN P2-15).
//
// * Hosts are tried in order: data-api.binance.vision (public market data, sends CORS
//   headers) first, api.binance.com second (HTTP 451 from some locations).
// * Every request has its own AbortController with a timeout; an outer AbortSignal
//   (createRequestGate) cancels everything.
// * Responses are validated: an array of klines with finite, positive, consistent OHLC.
//   Bad rows are dropped; fewer than MARKET_FEED.minBars good rows is an error.
// * The last kline is usually still forming (its close time is in the future). It is
//   dropped, so no unfinished candle is diagnosed as if it were complete.
// fetch and the clock are passed in, so the module is unit-testable without a network.
import { MARKET_FEED } from '../config.js';

export const FEED_SYMBOLS = Object.freeze(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
export const FEED_INTERVALS = Object.freeze({ '5m': 300000, '15m': 900000, '1h': 3600000 });

export class FeedError extends Error {
  constructor(message, attempts = []) {
    super(message);
    this.name = 'FeedError';
    this.attempts = attempts;
  }
}

export function buildKlinesUrl(host, { symbol, interval, limit }) {
  if (!FEED_SYMBOLS.includes(symbol)) throw new FeedError(`unsupported symbol ${symbol}`);
  if (!Object.hasOwn(FEED_INTERVALS, interval)) throw new FeedError(`unsupported interval ${interval}`);
  const n = Math.max(1, Math.min(1000, Math.floor(Number(limit) || MARKET_FEED.limit)));
  return `${host}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${n}`;
}

const positive = (v) => Number.isFinite(v) && v > 0;

// One Binance kline row -> bar, or null when it is malformed.
export function parseKline(row) {
  if (!Array.isArray(row) || row.length < 7) return null;
  const openTime = Number(row[0]);
  const closeTime = Number(row[6]);
  const o = Number.parseFloat(row[1]);
  const h = Number.parseFloat(row[2]);
  const l = Number.parseFloat(row[3]);
  const c = Number.parseFloat(row[4]);
  if (!Number.isInteger(openTime) || !Number.isInteger(closeTime) || closeTime < openTime) return null;
  if (![o, h, l, c].every(positive)) return null;
  if (h < Math.max(o, c) || l > Math.min(o, c)) return null;
  return { openTime, closeTime, o, h, l, c };
}

/**
 * @returns {{ok: true, bars: object[], dropped: number} | {ok: false, error: string}}
 *   bars sorted by openTime, duplicates removed
 */
export function validateKlines(payload, minBars = MARKET_FEED.minBars) {
  if (!Array.isArray(payload)) return { ok: false, error: 'response is not a kline array' };
  const byTime = new Map();
  let dropped = 0;
  for (const row of payload) {
    const bar = parseKline(row);
    if (bar && !byTime.has(bar.openTime)) byTime.set(bar.openTime, bar);
    else dropped += 1;
  }
  const bars = [...byTime.values()].sort((a, b) => a.openTime - b.openTime);
  if (bars.length < minBars) return { ok: false, error: `only ${bars.length} valid candles (need ${minBars})` };
  return { ok: true, bars, dropped };
}

// Drop the last bar if it has not closed yet at nowMs.
export function dropFormingCandle(bars, nowMs) {
  const last = bars[bars.length - 1];
  if (last && last.closeTime >= nowMs) return { bars: bars.slice(0, -1), droppedForming: true };
  return { bars, droppedForming: false };
}

function abortError() {
  return new DOMException('The request was cancelled', 'AbortError');
}

async function fetchJsonWithTimeout(url, { fetchImpl, timeoutMs, signal }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onOuterAbort, { once: true });
  try {
    const res = await fetchImpl(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new FeedError(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (signal && signal.aborted) throw abortError();
    if (timedOut) throw new FeedError(`timed out after ${timeoutMs} ms`);
    if (err instanceof FeedError) throw err;
    if (err instanceof SyntaxError) throw new FeedError('response is not JSON');
    throw new FeedError('network error');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * Fetch klines, trying each host in order.
 * @param {{symbol: string, interval: string, limit?: number, nowMs: number,
 *          fetchImpl?: typeof fetch, hosts?: string[], timeoutMs?: number, signal?: AbortSignal}} opts
 * @returns {Promise<{bars: object[], host: string, droppedForming: boolean, dropped: number}>}
 * @throws {FeedError} when every host failed; AbortError (DOMException) when cancelled
 */
export async function fetchKlines(opts) {
  const {
    symbol, interval, nowMs,
    limit = MARKET_FEED.limit,
    fetchImpl = globalThis.fetch.bind(globalThis),
    hosts = MARKET_FEED.hosts,
    timeoutMs = MARKET_FEED.timeoutMs,
    signal,
  } = opts;
  const attempts = [];
  for (const host of hosts) {
    if (signal && signal.aborted) throw abortError();
    const url = buildKlinesUrl(host, { symbol, interval, limit });
    try {
      const payload = await fetchJsonWithTimeout(url, { fetchImpl, timeoutMs, signal });
      const checked = validateKlines(payload);
      if (!checked.ok) throw new FeedError(checked.error);
      const { bars, droppedForming } = dropFormingCandle(checked.bars, nowMs);
      if (bars.length < MARKET_FEED.minBars) throw new FeedError(`only ${bars.length} complete candles`);
      return { bars, host, droppedForming, dropped: checked.dropped };
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      attempts.push(`${new URL(host).hostname}: ${err.message}`);
    }
  }
  throw new FeedError(attempts.join('; ') || 'no feed hosts configured', attempts);
}

// Only the latest request may update the view: a new request (or cancel()) aborts the
// previous one, and isCurrent(token) tells a finishing request whether it is still wanted.
export function createRequestGate() {
  let current = null;
  return {
    next() {
      if (current) current.controller.abort();
      const controller = new AbortController();
      current = { controller, signal: controller.signal };
      return current;
    },
    isCurrent(token) {
      return token !== null && token === current;
    },
    cancel() {
      if (current) current.controller.abort();
      current = null;
    },
  };
}
