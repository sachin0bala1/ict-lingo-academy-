"""fetch_yahoo_ict.py - export Yahoo Finance OHLCV bars to a CSV that ICT Lingo reads (PLAN P3-11).

Usage (needs network and yfinance; nothing in the app or the tests needs either):
    py -3.12 -m pip install yfinance
    py -3.12 tools/fetch_yahoo_ict.py --symbol ES=F --interval 15m --period 5d
    py -3.12 tools/fetch_yahoo_ict.py --symbol NQ=F --interval 5m --period 2d --out nq_5m.csv

Then open ICT Lingo -> Validation Lab or Chart Detective -> import CSV, and pick the file.

Output format (parsed by src/analysis/csv.js parseOHLC; checked by tests/content/test_fetch_tool.py):
    Datetime,Open,High,Low,Close,Volume
    2026-12-07T14:30:00Z,7300.25,7305.5,7298.5,7304.0,1200
  * Intraday: ISO-8601 in UTC with a trailing "Z", bar OPEN time. The app shows it in
    "ET (New York)". Daily bars ("1d", "5d", "1wk", "1mo"): header "Date" and the exchange session
    date (YYYY-MM-DD), because a midnight-in-New-York timestamp converted to UTC would look like an
    intraday time.
  * Volume is kept (the old root-level script dropped it). Missing volume -> empty cell.
  * Rows are oldest first, one per timestamp.
  * A sidecar <out>.json records the provenance: symbol, interval, period, retrieval time (UTC),
    yfinance version, row counts, dropped rows and the CSV's sha256.

Yahoo limits (observed, not a documented contract; Yahoo can change them without notice). The
backtest's probe on 2026-12-08 with yfinance 1.8.0 (backtest/results/yfinance_limits.json) got these
errors from Yahoo:
  * 1m:  "Only 8 days worth of 1m granularity data are allowed to be fetched per request" and
         "The requested range must be within the last 30 days".
  * 5m and 15m: "The requested range must be within the last 60 days".
  * 1h:  "The requested range must be within the last 730 days".
  * 1d:  period "max" worked.
Data licence: Yahoo's redistribution terms are unverified (PLAN §7.3); keep exported files for
personal study and do not publish them.

Known bad prints (why rows are checked):
  * Yahoo sometimes returns bars that break OHLC logic. The code audit queried ES=F daily for
    2026-12-08 and got open 7300.0 above high 7277.5 (docs/audit/code_audit.md, M7 (f)). Such rows
    (and rows with NaN or non-positive prices) are DROPPED by default and listed on stderr and in the
    sidecar; --bad-rows keep writes them anyway (the app will then reject them on import).
  * Intraday bars can carry a stale OPEN far from the previous close that is still OHLC-consistent
    (ES=F 2026-10-30 15:00 ET opened at the prior day's close; backtest/results/data_quality.json
    "stale_open_repairs"). This tool does NOT detect or repair those; inspect large gaps yourself.
  * The last bar of an intraday download may still be forming; it is dropped (bar end later than the
    download time), as in backtest/src/download.py.
  * Continuous futures (ES=F, NQ=F) are spliced at contract rolls without back-adjustment, so a
    roll day can show an artificial jump.

Importing this module does not import yfinance or pandas; the pure helpers below are unit-tested
without network.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import sys
from typing import Iterable, NamedTuple, Optional

DAILY_INTERVALS = {"1d", "5d", "1wk", "1mo", "3mo"}
INTERVAL_MINUTES = {"1m": 1, "2m": 2, "5m": 5, "15m": 15, "30m": 30, "60m": 60, "90m": 90, "1h": 60}


class Bar(NamedTuple):
    ts: dt.datetime  # timezone-aware bar OPEN time (or a date for daily bars)
    open: float
    high: float
    low: float
    close: float
    volume: Optional[float]


def is_daily(interval: str) -> bool:
    return interval in DAILY_INTERVALS


def iso_utc(ts: dt.datetime) -> str:
    """Timezone-aware datetime -> '2026-12-07T14:30:00Z' (whole seconds)."""
    if ts.tzinfo is None or ts.utcoffset() is None:
        raise ValueError(f"timestamp {ts!r} has no timezone; refusing to guess")
    u = ts.astimezone(dt.timezone.utc).replace(microsecond=0)
    return u.strftime("%Y-%m-%dT%H:%M:%SZ")


def format_number(x: float) -> str:
    """Shortest round-trip text for a float; integral volumes without '.0'."""
    return repr(float(x))


def format_volume(v: Optional[float]) -> str:
    if v is None:
        return ""
    f = float(v)
    if math.isnan(f) or f < 0:
        return ""
    return str(int(f)) if f.is_integer() else repr(f)


def bad_reason(b: Bar) -> Optional[str]:
    """Why a bar must not be used, or None. Same checks as parseOHLC in src/analysis/csv.js."""
    prices = (b.open, b.high, b.low, b.close)
    if any(p is None or not math.isfinite(float(p)) for p in prices):
        return "open/high/low/close is not a number"
    if any(float(p) <= 0 for p in prices):
        return "price is zero or negative"
    if b.high < b.low:
        return "high is below low"
    if b.high < max(b.open, b.close):
        return "high is below open or close"
    if b.low > min(b.open, b.close):
        return "low is above open or close"
    return None


def drop_forming(bars: list[Bar], interval: str, now_utc: dt.datetime) -> tuple[list[Bar], int]:
    """Drop intraday bars whose end is later than `now_utc` (still forming)."""
    mins = INTERVAL_MINUTES.get(interval)
    if mins is None or is_daily(interval):
        return bars, 0
    step = dt.timedelta(minutes=mins)
    kept = [b for b in bars if b.ts + step <= now_utc]
    return kept, len(bars) - len(kept)


def clean(bars: Iterable[Bar], bad_rows: str = "drop") -> tuple[list[Bar], list[dict]]:
    """Sort oldest first, keep the last row per timestamp, drop (or keep) bad prints."""
    by_ts: dict = {}
    for b in bars:
        by_ts[b.ts] = b
    out, dropped = [], []
    for ts in sorted(by_ts):
        b = by_ts[ts]
        why = bad_reason(b)
        if why and bad_rows == "drop":
            dropped.append({"time": str(ts), "reason": why,
                            "ohlc": [float(b.open), float(b.high), float(b.low), float(b.close)]})
            continue
        out.append(b)
    return out, dropped


def rows_to_csv(bars: Iterable[Bar], interval: str) -> str:
    """The exact CSV text this tool writes (LF line endings, trailing newline)."""
    daily = is_daily(interval)
    lines = [("Date" if daily else "Datetime") + ",Open,High,Low,Close,Volume"]
    for b in bars:
        t = b.ts.date().isoformat() if daily else iso_utc(b.ts)
        lines.append(",".join([t, format_number(b.open), format_number(b.high), format_number(b.low),
                               format_number(b.close), format_volume(b.volume)]))
    return "\n".join(lines) + "\n"


def dataframe_to_bars(df) -> list[Bar]:  # pragma: no cover - needs pandas + yfinance
    """yfinance DataFrame (tz-aware DatetimeIndex) -> list[Bar]."""
    if hasattr(df.columns, "levels"):
        df = df.copy()
        df.columns = [c[0] if isinstance(c, tuple) else c for c in df.columns]
    out = []
    for ts, row in df.iterrows():
        vol = row["Volume"] if "Volume" in df.columns else None
        py_ts = ts.to_pydatetime() if hasattr(ts, "to_pydatetime") else ts
        out.append(Bar(py_ts, float(row["Open"]), float(row["High"]), float(row["Low"]), float(row["Close"]),
                       None if vol is None or (isinstance(vol, float) and math.isnan(vol)) else float(vol)))
    return out


def export(symbol: str, interval: str, period: str, out_file: str, bad_rows: str = "drop") -> int:  # pragma: no cover
    try:
        import yfinance as yf
    except ImportError:
        print("Missing dependency. Install it with: py -3.12 -m pip install yfinance", file=sys.stderr)
        return 1
    retrieved = dt.datetime.now(dt.timezone.utc)
    print(f"Downloading {symbol} ({interval}, {period}) from Yahoo Finance...")
    df = yf.Ticker(symbol).history(interval=interval, period=period, auto_adjust=False,
                                   actions=False, prepost=False)
    if df is None or df.empty:
        print(f"No data returned for {symbol}. Check the ticker, interval and the Yahoo limits in this "
              f"file's docstring.", file=sys.stderr)
        return 1
    bars = dataframe_to_bars(df)
    bars, forming = drop_forming(bars, interval, retrieved)
    bars, dropped = clean(bars, bad_rows)
    if not bars:
        print("No usable bars after cleaning.", file=sys.stderr)
        return 1
    text = rows_to_csv(bars, interval)
    with open(out_file, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    sidecar = {
        "source": "Yahoo Finance via yfinance",
        "yfinance_version": getattr(yf, "__version__", "unknown"),
        "symbol": symbol, "interval": interval, "period_requested": period,
        "retrieved_at_utc": iso_utc(retrieved),
        "timestamp_convention": "daily: exchange session date" if is_daily(interval) else "bar OPEN time, UTC",
        "rows": len(bars), "forming_bars_dropped": forming,
        "bad_rows_policy": bad_rows, "bad_rows_dropped": dropped,
        "csv_file": out_file, "csv_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "licence_note": "Yahoo redistribution terms unverified; personal study only.",
    }
    with open(out_file + ".json", "w", encoding="utf-8") as f:
        json.dump(sidecar, f, indent=2)
    for d in dropped:
        print(f"dropped bad row {d['time']}: {d['reason']} {d['ohlc']}", file=sys.stderr)
    print(f"Saved {len(bars)} bars to {out_file} (+ {out_file}.json); dropped {forming} forming and "
          f"{len(dropped)} bad rows.")
    return 0


def main(argv: Optional[list[str]] = None) -> int:  # pragma: no cover
    parser = argparse.ArgumentParser(description="Export Yahoo Finance OHLCV CSV for ICT Lingo")
    parser.add_argument("--symbol", default="ES=F", help="Ticker (e.g. ES=F, NQ=F, SPY, QQQ, GC=F, EURUSD=X)")
    parser.add_argument("--interval", default="15m", help="Bar interval (1m, 5m, 15m, 1h, 1d)")
    parser.add_argument("--period", default="5d", help="Lookback period (1d, 5d, 1mo, 3mo; see the Yahoo limits)")
    parser.add_argument("--out", default="", help="Output CSV filename")
    parser.add_argument("--bad-rows", choices=["drop", "keep"], default="drop",
                        help="drop (default) or keep rows that fail the OHLC checks")
    args = parser.parse_args(argv)
    safe_sym = args.symbol.replace("=", "_").replace("^", "")
    out_path = args.out or f"{safe_sym}_{args.interval}.csv"
    return export(args.symbol, args.interval, args.period, out_path, args.bad_rows)


if __name__ == "__main__":
    raise SystemExit(main())
