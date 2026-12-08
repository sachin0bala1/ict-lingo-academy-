"""EXPLORATORY analyses of prereg/meanrev_v1.md. Clearly labelled; NOT used for the decision.

E1 - Intraday timing on ES/NQ 1h data (~2.4 years, Yahoo 730-day limit).
     Trading days are CME Globex days (18:00 ET previous day -> 17:00 ET) aggregated from the saved 1h bars
     (days with < 20 bars dropped). Setup: close[t] < low[t-1] on these aggregated days. Three entries, same exit
     (close of the last 1h bar of day t+1, i.e. the X1 analogue):
       close_t        : close of the last 1h bar of day t
       next_open      : open of the first 1h bar of day t+1 (18:00 ET Globex reopen)
       first_rth_hour : close of the 09:00 ET 1h bar of day t+1 (10:00 ET, first full hour containing the 09:30 cash open)
     MAE / MFE in points over the 1h bars between entry and exit. Same costs, same roll exclusion, same
     no-overlap rule (applied per entry type) as the main test. Baseline: same entry/exit on random eligible days.
E2 - Depth of the break: F0/X1 close-entry trades of the main test split by
     (low[t-1] - close[t]) / ATR14[t] > 0.5 versus <= 0.5 (ATR14 = simple mean true range incl. bar t, known at its close).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import meanrev as mr
from .data import atr as atr14
from .data import load


def _days(symbol: str):
    df = load(symbol, "1h")
    g = df.groupby("tday")
    agg = g.agg(open=("open", "first"), high=("high", "max"), low=("low", "min"), close=("close", "last"), nbars=("open", "size"))
    keep = agg.index[agg["nbars"] >= 20]
    return df[df["tday"].isin(keep)], agg.loc[keep]


def intraday_timing(symbol: str) -> list[dict]:
    bars, days = _days(symbol)
    by_day = {d: b for d, b in bars.groupby("tday")}
    dlist = list(days.index)
    n = len(dlist)
    h, l, c = (days[x].to_numpy(float) for x in ("high", "low", "close"))
    setup = mr.setup_mask(h, l, c)
    cost = mr.cost_points_fut(symbol)
    dd = np.array(dlist, dtype="datetime64[D]")
    roll = np.zeros(n, bool)
    roll[:-1] = mr.roll_touch(dd[:-1], dd[1:])
    roll[-1] = True
    valid = mr.valid_mask(h, l)
    out = []
    for kind in ("close_t", "next_open", "first_rth_hour"):
        rec = []
        for t in range(n - 1):
            b0, b1 = by_day[dlist[t]], by_day[dlist[t + 1]]
            exit_px = float(b1["close"].iloc[-1])
            if kind == "close_t":
                entry, after = float(b0["close"].iloc[-1]), b1
            elif kind == "next_open":
                entry, after = float(b1["open"].iloc[0]), b1
            else:
                nine = b1[b1["hour"] == 9]
                if nine.empty:
                    rec.append(None)
                    continue
                entry = float(nine["close"].iloc[0])
                after = b1[b1.index > nine.index[0]]
            if after.empty:
                rec.append(None)
                continue
            mae = min(0.0, float(after["low"].min()) - entry)
            mfe = max(0.0, float(after["high"].max()) - entry)
            rec.append({"t": t, "date": pd.Timestamp(dlist[t]), "entry": entry, "exit": exit_px,
                        "net_pts": exit_px - entry - cost, "net_pct": (exit_px - entry - cost) / entry * 100,
                        "mae_pts": mae, "mfe_pts": mfe})
        okm = np.array([r is not None for r in rec] + [False])
        exit_i = np.where(okm, np.arange(n) + 1, -1)
        taken = mr.simulate(setup & okm, exit_i)
        kept = [rec[t] for t in taken if not roll[t]]
        elig = np.nonzero(valid & okm & ~roll)[0]
        rng = np.random.default_rng(mr.seed_for("E1", symbol, kind))
        bidx = rng.choice(elig, size=mr.K_BASE * len(kept), replace=True) if len(kept) else np.array([], int)
        base = [rec[i] for i in bidx]
        tr = pd.DataFrame(kept)
        bs = pd.DataFrame(base)
        row = {"analysis": "E1_intraday_timing (EXPLORATORY, not used for the decision)", "market": symbol, "entry": kind,
               "exit": "close of day t+1", "first_day": str(pd.Timestamp(dlist[0]).date()), "last_day": str(pd.Timestamp(dlist[-1]).date()),
               "trades": int(len(tr)), "trades_roll_excluded": int(sum(1 for t in taken if roll[t]))}
        if len(tr):
            st = mr.mean_and_excess(tr["net_pct"], tr["date"], bs["net_pct"], bs["date"], mr.B_AUX, mr.seed_for("E1b", symbol, kind))
            w = int((tr["net_pct"] > 0).sum())
            lo, hi = mr.wilson(w, len(tr))
            row.update(win_rate=w / len(tr), win_rate_ci_lo=lo, win_rate_ci_hi=hi, avg_net_pts=float(tr["net_pts"].mean()),
                       avg_net_pct=st["mean"], avg_net_ci_lo=st["mean_ci_lo"], avg_net_ci_hi=st["mean_ci_hi"],
                       baseline_avg_net_pct=st.get("base_mean"), excess_pct=st.get("excess"),
                       excess_ci_lo=st.get("excess_ci_lo"), excess_ci_hi=st.get("excess_ci_hi"),
                       mae_pts_mean=float(tr["mae_pts"].mean()), mae_pts_median=float(tr["mae_pts"].median()),
                       mae_pts_worst=float(tr["mae_pts"].min()), mfe_pts_mean=float(tr["mfe_pts"].mean()),
                       mfe_pts_median=float(tr["mfe_pts"].median()))
        out.append(row)
    return out


def depth_split(symbol: str, df: pd.DataFrame, res: dict) -> list[dict]:
    """res = main-test result for F0/X1 close entry on this market."""
    a = atr14(df)
    lowp = np.r_[np.nan, df["low"].to_numpy(float)[:-1]]
    depth = (lowp - df["close"].to_numpy(float)) / a
    tr, base = res["trades"], res["baseline"]
    d = depth[tr["t"].to_numpy()]
    out = []
    for name, m in (("deep_gt_0.5ATR", d > 0.5), ("shallow_le_0.5ATR", d <= 0.5), ("atr_unavailable", np.isnan(d))):
        ts = tr[m]
        row = {"analysis": "E2_break_depth (EXPLORATORY, not used for the decision)", "market": symbol, "variant": "F0/X1",
               "entry": "close", "bucket": name, "trades": int(len(ts))}
        if len(ts):
            st = mr.mean_and_excess(ts["net_pct"], ts["date"], base["net_pct"], base["date"], mr.B_AUX,
                                    mr.seed_for("E2", symbol, name))
            w = int((ts["net_pct"] > 0).sum())
            lo, hi = mr.wilson(w, len(ts))
            row.update(win_rate=w / len(ts), win_rate_ci_lo=lo, win_rate_ci_hi=hi, avg_net_pct=st["mean"],
                       avg_net_ci_lo=st["mean_ci_lo"], avg_net_ci_hi=st["mean_ci_hi"],
                       baseline_avg_net_pct=st.get("base_mean"), excess_pct=st.get("excess"),
                       excess_ci_lo=st.get("excess_ci_lo"), excess_ci_hi=st.get("excess_ci_hi"),
                       baseline_note="baseline = the market's F0/X1 random-day baseline (all eligible days)")
        out.append(row)
    return out
