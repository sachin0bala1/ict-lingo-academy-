"""Data-quality audit of the saved raw files -> results/data_quality.json.

Checks: row counts, ET coverage, duplicates, NaNs, zero-volume share, intra-session missing bars,
day completeness (holidays / early closes / partial first-last day), Sunday-open bar times,
DST transitions covered, and the largest bar-to-bar price gaps (candidate continuous-contract roll
jumps for ES=F / NQ=F, which Yahoo splices WITHOUT back-adjustment).
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from .config import DOWNLOADS
from .data import REPAIRS, STEP, atr, complete_days, load


def third_friday(y: int, m: int) -> dt.date:
    d = dt.date(y, m, 15)
    return d + dt.timedelta(days=(4 - d.weekday()) % 7)


def in_roll_window(d: dt.date) -> bool:
    """True if date is within the 14 calendar days before the 3rd Friday of Mar/Jun/Sep/Dec
    (CME equity-index roll period; the exact day Yahoo switches ES=F/NQ=F is not documented)."""
    if d.month not in (3, 6, 9, 12):
        return False
    tf = third_friday(d.year, d.month)
    return 0 <= (tf - d).days <= 14


def audit_intraday(sym: str, iv: str) -> dict:
    df = load(sym, iv)
    step = STEP[iv]
    gaps = df.index.to_series().diff().dt.total_seconds().div(60).to_numpy()
    same_day = (df["tday"].to_numpy()[1:] == df["tday"].to_numpy()[:-1])
    g = gaps[1:]
    # missing bars inside the same trading day, excluding the 17:00-18:00 ET maintenance break
    mins = df["minute"].to_numpy()[1:]
    in_day_gap = same_day & (g > step) & ~((mins == 18 * 60) | (mins == 17 * 60))
    missing = int(np.sum((g[in_day_gap] / step) - 1))
    days_all = sorted(df["tday"].unique())
    full = complete_days(df, iv)
    incomplete = [str(pd.Timestamp(d).date()) for d in days_all if d not in set(full)]
    # Sunday opens: first bar of each week
    wk = df[df.index.dayofweek == 6]
    sunday_first = wk.groupby(wk.index.date).apply(lambda x: x.index[0].strftime("%H:%M")).value_counts()
    # DST transitions inside the data
    offs = pd.Series(df.index.map(lambda t: t.utcoffset().total_seconds() / 3600))
    dst = [str(df.index[i]) for i in np.nonzero(offs.diff().fillna(0).to_numpy() != 0)[0]]
    # largest bar-to-bar opening gaps in ATR units
    a = atr(df)
    o, c = df["open"].to_numpy(), df["close"].to_numpy()
    gapsz = np.abs(o[1:] - c[:-1]) / a[:-1]
    order = np.argsort(-np.nan_to_num(gapsz))[:8]
    top = []
    for k in order:
        t = df.index[k + 1]
        top.append({"bar_et": str(t), "gap_points": float(o[k + 1] - c[k]),
                    "gap_in_atr14": float(gapsz[k]), "prev_bar_et": str(df.index[k]),
                    "in_quarterly_roll_window": in_roll_window(t.date())})
    # bar slots (ET minute-of-day) present on < 80% of trading days -> systematic holes
    present = df.groupby("minute")["tday"].nunique() / len(days_all)
    low_cov = {f"{m // 60:02d}:{m % 60:02d}": round(float(v), 3) for m, v in present.items() if v < 0.8}
    return {"symbol": sym, "interval": iv, "rows_after_cleaning": int(len(df)),
            "bar_slots_present_on_lt_80pct_of_days": low_cov,
            "cleaning": REPAIRS.get((sym, iv)),
            "first_bar_et": str(df.index[0]), "last_bar_et": str(df.index[-1]),
            "nan_rows_dropped_or_none": int(df[["open", "high", "low", "close"]].isna().sum().sum()),
            "zero_volume_share": float((df["volume"] == 0).mean()),
            "trading_days_total": len(days_all), "complete_days_00_16": len(full),
            "incomplete_days_00_16": incomplete,
            "missing_bars_within_day_est": missing,
            "sunday_first_bar_time_counts": {k: int(v) for k, v in sunday_first.items()},
            "utc_offset_changes_at": dst,
            "largest_open_gaps": top}


def audit_daily(sym: str) -> dict:
    df = load(sym, "1d")
    d = df.index.to_series().diff().dt.days
    rng = (df["high"] - df["low"])
    bad = int(((df["high"] < df[["open", "close"]].max(axis=1)) | (df["low"] > df[["open", "close"]].min(axis=1))).sum())
    return {"symbol": sym, "interval": "1d", "rows": int(len(df)), "cleaning": REPAIRS.get((sym, "1d")),
            "first": str(df.index[0].date()), "last": str(df.index[-1].date()),
            "max_calendar_gap_days": int(d.max()), "zero_range_days": int((rng == 0).sum()),
            "ohlc_inconsistent_rows_after_fix": bad,
            "zero_volume_share": float((df["volume"] == 0).mean())}


def run() -> dict:
    out = {"intraday": [], "daily": [], "daily_vs_1h_aggregate": daily_vs_intraday()}
    for sym, iv, _ in DOWNLOADS:
        if iv == "1d":
            out["daily"].append(audit_daily(sym))
        else:
            out["intraday"].append(audit_intraday(sym, iv))
    return out


def daily_vs_intraday() -> list[dict]:
    """Compare Yahoo daily OHLC with daily bars aggregated from Yahoo 1h bars (same trading day).
    Median absolute difference in basis points of price, per field."""
    from .data import daily_from_intraday
    out = []
    for sym in ("ES=F", "NQ=F", "EURUSD=X"):
        d, a = load(sym, "1d"), daily_from_intraday(sym)
        j = d.merge(a, left_index=True, right_index=True, suffixes=("", "_1h"))
        rec = {"symbol": sym, "days_compared": int(len(j))}
        for c in ("open", "high", "low", "close"):
            rec[f"median_abs_diff_bps_{c}"] = float(((j[c] - j[c + "_1h"]).abs() / j["close_1h"] * 1e4).median())
        out.append(rec)
    return out
