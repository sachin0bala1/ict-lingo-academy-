"""Download raw OHLCV from Yahoo Finance (yfinance) into data/raw/ and write manifest.json.

Run from backtest/:  .venv/Scripts/python -m src.download
This is the ONLY step that touches the network. `src.run_all` works purely from the saved files.

Raw files store timestamps in UTC (ISO-8601, bar OPEN time) so they are unambiguous; conversion to
America/New_York happens at load time (src/data.py).
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import sys

import pandas as pd
import yfinance as yf

from .config import DOWNLOADS, MANIFEST, RAW_DIR, RESULTS_DIR


def fname(symbol: str, interval: str) -> str:
    return f"{symbol.replace('=', '_').replace('^', '')}_{interval}.csv"


def sha256(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(symbol: str, interval: str, period: str) -> pd.DataFrame:
    df = yf.Ticker(symbol).history(interval=interval, period=period, auto_adjust=False,
                                   actions=False, prepost=False)
    if df.empty:
        return df
    df = df[["Open", "High", "Low", "Close", "Volume"]].copy()
    idx = df.index
    if interval == "1d":
        # Daily bars: keep the session date (exchange-local date), store as date string.
        df.index = pd.Index([t.strftime("%Y-%m-%d") for t in idx], name="date")
    else:
        df.index = idx.tz_convert("UTC")
        df.index.name = "ts_utc"
    return df


def probe_limits() -> dict:
    """Empirically record which request sizes yfinance accepts (documents the limits used)."""
    now = dt.datetime.now(dt.timezone.utc)
    tests = [
        ("ES=F", "1m", {"period": "8d"}), ("ES=F", "1m", {"period": "1mo"}),
        ("ES=F", "1m", {"start": now - dt.timedelta(days=29), "end": now - dt.timedelta(days=22)}),
        ("ES=F", "1m", {"start": now - dt.timedelta(days=40), "end": now - dt.timedelta(days=34)}),
        ("ES=F", "5m", {"period": "60d"}), ("ES=F", "5m", {"period": "3mo"}),
        ("ES=F", "15m", {"period": "60d"}), ("ES=F", "15m", {"period": "3mo"}),
        ("ES=F", "1h", {"period": "730d"}), ("ES=F", "1h", {"period": "max"}),
        ("ES=F", "1h", {"start": now - dt.timedelta(days=760), "end": now - dt.timedelta(days=700)}),
        ("ES=F", "1d", {"period": "max"}),
    ]
    import logging

    class _Cap(logging.Handler):
        def __init__(self):
            super().__init__()
            self.msgs = []

        def emit(self, record):
            self.msgs.append(record.getMessage())

    cap = _Cap()
    logging.getLogger("yfinance").addHandler(cap)
    out = []
    for sym, iv, kw in tests:
        cap.msgs = []
        rec = {"symbol": sym, "interval": iv, "request": {k: str(v) for k, v in kw.items()}}
        try:
            df = yf.Ticker(sym).history(interval=iv, auto_adjust=False, actions=False, **kw)
            rec["rows"] = int(len(df))
            if len(df):
                rec["first"] = str(df.index[0]); rec["last"] = str(df.index[-1])
        except Exception as e:  # noqa: BLE001
            rec["error"] = repr(e)[:300]
        if cap.msgs:
            rec["yfinance_messages"] = [m[:300] for m in cap.msgs]
        out.append(rec)
    return {"probed_at_utc": now.isoformat(), "yfinance_version": yf.__version__, "tests": out}


def main_probe_only() -> int:
    """Re-run only the limits probe (does not touch data/raw)."""
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    limits = probe_limits()
    (RESULTS_DIR / "yfinance_limits.json").write_text(json.dumps(limits, indent=2))
    return 0


def main() -> int:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {"source": "Yahoo Finance via yfinance", "yfinance_version": yf.__version__,
                "timestamp_convention": "intraday: bar OPEN time in UTC; daily: exchange session date",
                "files": []}
    for sym, iv, per in DOWNLOADS:
        ts = dt.datetime.now(dt.timezone.utc)
        df = fetch(sym, iv, per)
        if df.empty:
            print(f"WARNING: no data for {sym} {iv}", file=sys.stderr)
            continue
        if iv != "1d":
            # Drop a possibly still-forming last bar (bar end later than download time).
            step = pd.Timedelta(iv.replace("m", "min"))
            df = df[df.index + step <= pd.Timestamp(ts)]
        path = RAW_DIR / fname(sym, iv)
        df.to_csv(path)
        rec = {"symbol": sym, "interval": iv, "period_requested": per, "file": path.name,
               "downloaded_at_utc": ts.isoformat(), "first_bar": str(df.index[0]),
               "last_bar": str(df.index[-1]), "rows": int(len(df)), "sha256": sha256(path)}
        manifest["files"].append(rec)
        print(rec)
    MANIFEST.write_text(json.dumps(manifest, indent=2))
    limits = probe_limits()
    (RESULTS_DIR / "yfinance_limits.json").write_text(json.dumps(limits, indent=2))
    print("limits probe:", json.dumps(limits["tests"], indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main_probe_only() if "--probe-only" in sys.argv else main())
