"""Load saved raw CSVs, convert to America/New_York (DST-aware via tz database), add session fields.

Conventions
-----------
* Intraday timestamps are bar OPEN times. A 5m bar stamped 10:00 covers [10:00, 10:05).
* A bar is "known" (usable for a decision) only after it closes, i.e. at ts + interval.
* Trading day ("tday"): futures use the CME Globex day 18:00 ET (prev. calendar day) -> 17:00 ET;
  EURUSD uses the FX day 17:00 ET -> 17:00 ET. tday is labelled by the calendar date it ends on.
  Computed on ET wall-clock time, so it is correct across DST changes.
"""
from __future__ import annotations

from functools import lru_cache

import numpy as np
import pandas as pd

from .config import RAW_DIR, TZ
from .download import fname

STEP = {"1m": 1, "5m": 5, "15m": 15, "1h": 60}


def day_start_hour(symbol: str) -> int:
    return 17 if symbol.endswith("=X") else 18


# Log of cleaning actions per (symbol, interval), filled by load(); reported in data_quality.json.
REPAIRS: dict = {}


def _fix_ohlc_consistency(df: pd.DataFrame) -> int:
    """Force high >= max(open, close) and low <= min(open, close). Returns rows changed."""
    hi = df[["open", "high", "close"]].max(axis=1)
    lo = df[["open", "low", "close"]].min(axis=1)
    bad = int(((hi != df["high"]) | (lo != df["low"])).sum())
    df["high"], df["low"] = hi, lo
    return bad


def _repair_stale_opens(df: pd.DataFrame, interval: str, fx: bool = False) -> tuple[list, list]:
    """Repair a Yahoo artifact seen in the data: an intraday bar whose OPEN is a stale price far away
    from the previous close (e.g. ES 2026-10-30 15:00 ET opened at the PRIOR DAY's close, +195 pts,
    then traded at normal levels). Signature (all required):
      * previous bar is at most 2 intervals earlier (not a session/weekend open, not a roll gap),
      * |open - prev_close| > 8 x ATR14 of the preceding bars,
      * the open is the bar's extreme on that side, and the close is back within half the jump.
    Repair: open := prev_close; the polluted extreme := max/min(open, close); then the other extreme
    is widened if needed so that low <= min(open, close) and high >= max(open, close). True extreme unknown.
    The 8 x ATR threshold was chosen AFTER inspecting the data (post hoc).
    FX (EURUSD=X): the 17:00 ET bar (FX day rollover, spreads widen) is NOT repaired - such jumps may be
    genuine rollover prints - but candidates there are returned separately in the second list.
    """
    o, h, l, c = (df[x].to_numpy().copy() for x in ("open", "high", "low", "close"))
    gapmin = df.index.to_series().diff().dt.total_seconds().div(60).to_numpy()
    a = atr(df)
    fixed, rollover = [], []
    wall_min = (df.index.hour * 60 + df.index.minute).to_numpy()
    for t in range(15, len(df)):
        if not (gapmin[t] <= 2 * STEP[interval]) or np.isnan(a[t - 1]):
            continue
        jump = o[t] - c[t - 1]
        if abs(jump) <= 8 * a[t - 1] or abs(c[t] - c[t - 1]) >= abs(jump) / 2:
            continue
        if (jump > 0 and h[t] == o[t]) or (jump < 0 and l[t] == o[t]):
            rec = {"bar_et": str(df.index[t]), "bad_open": float(o[t]), "prev_close": float(c[t - 1])}
            if fx and wall_min[t] == 17 * 60:
                rollover.append(rec)
                continue
            fixed.append(rec)
            o[t] = c[t - 1]
            if jump > 0:
                h[t] = max(o[t], c[t])
            else:
                l[t] = min(o[t], c[t])
            l[t] = min(l[t], o[t], c[t])
            h[t] = max(h[t], o[t], c[t])
    df["open"], df["high"], df["low"] = o, h, l
    return fixed, rollover


def _downloaded_date(symbol: str, interval: str):
    import datetime as _dt
    import json as _json
    from .config import MANIFEST
    for f in _json.loads(MANIFEST.read_text())["files"]:
        if f["symbol"] == symbol and f["interval"] == interval:
            return _dt.datetime.fromisoformat(f["downloaded_at_utc"]).date()
    return None


@lru_cache(maxsize=None)
def load(symbol: str, interval: str) -> pd.DataFrame:
    path = RAW_DIR / fname(symbol, interval)
    if interval == "1d":
        df = pd.read_csv(path, index_col=0)
        df.index = pd.to_datetime(df.index)
        df.columns = [c.lower() for c in df.columns]
        df = df[~df.index.duplicated(keep="last")].dropna(subset=["open", "high", "low", "close"])
        df = df.copy()
        rep = {"ohlc_consistency_fixed_rows": _fix_ohlc_consistency(df)}
        # The last daily row is an in-progress session if its date is not before the download date.
        dl = _downloaded_date(symbol, interval)
        rep["partial_last_daily_bar_dropped"] = None
        if dl is not None and len(df) and df.index[-1].date() >= dl:
            rep["partial_last_daily_bar_dropped"] = str(df.index[-1].date())
            df = df.iloc[:-1].copy()
        REPAIRS[(symbol, interval)] = rep
        return df
    df = pd.read_csv(path, index_col=0)
    df.index = pd.to_datetime(df.index, utc=True).tz_convert(TZ)
    df.columns = [c.lower() for c in df.columns]
    df = df[~df.index.duplicated(keep="last")].sort_index()
    df = df.dropna(subset=["open", "high", "low", "close"]).copy()
    rep = {}
    if not symbol.endswith("=X"):
        # CME equity futures halt 17:00-18:00 ET; Yahoo occasionally emits a stray 17:00 bar.
        w = df.index.tz_localize(None)
        stray = (w.hour == 17)
        rep["stray_17h_bars_dropped"] = [str(t) for t in df.index[stray]]
        df = df[~stray].copy()
    rep["ohlc_consistency_fixed_rows"] = _fix_ohlc_consistency(df)
    rep["stale_open_repairs"], rollover = _repair_stale_opens(df, interval, fx=symbol.endswith("=X"))
    if symbol.endswith("=X"):
        rep["fx_17h_rollover_jumps_left_unrepaired"] = rollover
    REPAIRS[(symbol, interval)] = rep
    wall = df.index.tz_localize(None)
    shift = pd.Timedelta(hours=24 - day_start_hour(symbol))
    df["tday"] = (wall + shift).normalize()
    df["minute"] = wall.hour * 60 + wall.minute  # minutes since ET midnight (wall clock)
    df["hour"] = wall.hour
    return df


def hm(s: str) -> int:
    h, m = s.split(":")
    return int(h) * 60 + int(m)


def complete_days(df: pd.DataFrame, interval: str, start="00:00", end="16:00", min_frac=0.9) -> list:
    """tdays whose [start, end) ET window has >= min_frac of the expected number of bars.

    Removes the partial first/last day of the download and holiday/early-close sessions.
    """
    step = STEP[interval]
    a, b = hm(start), hm(end)
    expected = (b - a) // step
    m = df["minute"]
    sub = df[(m >= a) & (m < b)]
    counts = sub.groupby("tday").size()
    return sorted(counts[counts >= min_frac * expected].index)


def atr(df: pd.DataFrame, n: int = 14) -> np.ndarray:
    """Simple-mean ATR over the last n bars INCLUDING the current bar (known at its close)."""
    h, l, c = df["high"].to_numpy(), df["low"].to_numpy(), df["close"].to_numpy()
    pc = np.r_[np.nan, c[:-1]]
    tr = np.nanmax(np.vstack([h - l, np.abs(h - pc), np.abs(l - pc)]), axis=0)
    return pd.Series(tr).rolling(n, min_periods=n).mean().to_numpy()


def contiguous(df: pd.DataFrame, interval: str) -> np.ndarray:
    """Boolean per bar: True if the bar starts exactly one interval after the previous bar."""
    d = df.index.to_series().diff().dt.total_seconds().to_numpy() / 60.0
    return d == STEP[interval]


def daily_from_intraday(symbol: str, interval: str = "1h", min_bars: int = 20) -> pd.DataFrame:
    """Trading-day OHLC aggregated from intraday bars (tday convention above). Days with fewer than
    `min_bars` bars are dropped. Used where Yahoo's own daily bars are unreliable (EURUSD=X)."""
    df = load(symbol, interval)
    agg = df.groupby("tday").agg(open=("open", "first"), high=("high", "max"), low=("low", "min"),
                                 close=("close", "last"), volume=("volume", "sum"), nbars=("open", "size"))
    return agg[agg["nbars"] >= min_bars]
