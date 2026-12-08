"""Data-quality inspection of the daily series used by the mean-reversion test -> results/meanrev/data_quality.json.

Per series: cleaning log, NaN / non-positive / duplicate rows, degenerate bars (high == low, i.e. no genuine
intraday range), share of opens equal to the previous close (by decade), calendar gaps, extreme close-to-close
moves (with the next-day move, to spot one-day bad prints), wick spikes, and for futures a roll-jump diagnostic:
residual of the futures return vs the ^GSPC return on the same date, robust z-score, and the day of the largest
residual within +/-12 calendar days of every quarterly 3rd Friday (to check that the pre-registered +/-3 day
exclusion window covers where Yahoo actually splices contracts).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import meanrev as mr
from .data import atr as atr14
from .quality import third_friday


def _decade_share(mask: pd.Series) -> dict:
    g = mask.groupby(mask.index.year // 10 * 10).mean()
    return {f"{int(k)}s": float(v) for k, v in g.items()}


def series_report(symbol: str) -> dict:
    raw = mr.load_raw_daily(symbol)
    df, info = mr.market_frame(symbol, genuine_only=True)
    o, h, l, c = (raw[x] for x in ("open", "high", "low", "close"))
    flat = h == l
    rep = {"symbol": symbol, "cleaning": mr.LOAD_LOG.get(symbol), "rows_after_cleaning_full_history": int(len(raw)),
           "first_bar_full_history": str(raw.index[0].date()), "last_bar_full_history": str(raw.index[-1].date()),
           "period_used": info,
           "degenerate_bars_high_eq_low_full_history": int(flat.sum()),
           "degenerate_bar_share_by_decade": {k: v for k, v in _decade_share(flat).items() if v > 0},
           "degenerate_bars_inside_period_used": int((df["high"] == df["low"]).sum()),
           "degenerate_bars_inside_period_used_dates_first20": [str(d.date()) for d in df.index[(df["high"] == df["low"]).to_numpy()][:20]],
           "open_equals_prev_close_share_by_decade": _decade_share(o == c.shift(1)),
           "zero_volume_share_period_used": float((df["volume"] == 0).mean()) if "volume" in df else None}
    # calendar gaps inside the period used
    gap = df.index.to_series().diff().dt.days
    big = gap[gap > 5]
    rep["calendar_gaps_gt5_days_period_used"] = {"count": int(len(big)),
                                                 "largest": [{"to": str(d.date()), "days": int(v)} for d, v in big.sort_values(ascending=False).head(15).items()]}
    # extreme moves and possible one-day bad prints
    r = df["close"].pct_change() * 100
    rn = r.shift(-1)
    ext = r[r.abs() > 7].index
    rep["abs_close_to_close_gt7pct_period_used"] = [
        {"date": str(d.date()), "ret_pct": float(r[d]), "next_ret_pct": (float(rn[d]) if not np.isnan(rn[d]) else None),
         "reversal_signature": bool(not np.isnan(rn[d]) and np.sign(rn[d]) != np.sign(r[d]) and abs(rn[d]) > 0.7 * abs(r[d]))}
        for d in ext]
    a = pd.Series(atr14(df), index=df.index).shift(1)
    up_w = df["high"] - df[["open", "close"]].max(axis=1)
    dn_w = df[["open", "close"]].min(axis=1) - df["low"]
    spk = df.index[((up_w > 4 * a) | (dn_w > 4 * a)).to_numpy()]
    rep["wick_gt_4x_prior_ATR14_period_used"] = {"count": int(len(spk)), "dates_first30": [str(d.date()) for d in spk[:30]],
                                                "note": "candidate bad high/low prints; not repaired (no rule pre-registered); they can only affect setups through low[t-1] and XH exits through high[t+k-1]"}
    if mr.MARKETS[symbol]["kind"] == "futures":
        rep["roll_jump_diagnostic"] = roll_diagnostic(symbol)
    return rep


def roll_diagnostic(symbol: str) -> dict:
    fut = mr.load_raw_daily(symbol)["close"].pct_change() * 100
    spx = mr.load_raw_daily("^GSPC")["close"].pct_change() * 100
    j = pd.concat([fut.rename("f"), spx.rename("s")], axis=1, sort=True).dropna()
    beta = float(np.polyfit(j["s"], j["f"], 1)[0])
    res = j["f"] - beta * j["s"]
    scale = 1.4826 * float(np.median(np.abs(res - res.median())))
    z = res / scale
    rows = []
    first, last = j.index[0], j.index[-1]
    for y in range(first.year, last.year + 1):
        for m in (3, 6, 9, 12):
            F = pd.Timestamp(third_friday(y, m))
            w = z[(z.index >= F - pd.Timedelta(days=12)) & (z.index <= F + pd.Timedelta(days=12))]
            if len(w) < 10:
                continue
            k = w.abs().idxmax()
            rows.append({"third_friday": str(F.date()), "max_resid_date": str(k.date()), "offset_days": int((k - F).days),
                         "robust_z": float(w[k]), "resid_pct": float(res[k])})
    t = pd.DataFrame(rows)
    det = t[t["robust_z"].abs() >= 4]
    outside = det[det["offset_days"].abs() > mr.ROLL_DAYS]
    return {"method": "residual = futures close-to-close % - beta x ^GSPC close-to-close % (same date); robust z = resid / (1.4826 x MAD); "
                      "per quarterly 3rd Friday F, the day with max |z| in [F-12, F+12]; 'detected jump' = |z| >= 4",
            "beta": beta, "resid_scale_pct": scale, "quarters_checked": int(len(t)),
            "quarters_with_detected_jump": int(len(det)),
            "detected_jump_offset_counts": {int(k): int(v) for k, v in det["offset_days"].value_counts().sort_index().items()},
            "detected_jumps_outside_pm3_window": outside.to_dict(orient="records"),
            "median_abs_z_of_quarterly_max": float(t["robust_z"].abs().median())}


def affected_by_unexcluded_jumps(trades: pd.DataFrame, dq: dict, symbol: str) -> dict:
    """Kept trades whose window [date(t), date(exit)] contains a detected roll jump that lies OUTSIDE the
    +/-3 day exclusion window (jump on day d moves close[d-1] -> close[d]; d = t contaminates the setup)."""
    jumps = [pd.Timestamp(r["max_resid_date"]) for r in dq.get("roll_jump_diagnostic", {}).get("detected_jumps_outside_pm3_window", [])]
    if not jumps or trades.empty:
        return {"n_trades": int(len(trades)), "n_affected": 0, "dates": []}
    hit = np.zeros(len(trades), bool)
    for d in jumps:
        hit |= ((trades["date"] <= d) & (trades["exit_date"] >= d)).to_numpy()
    return {"n_trades": int(len(trades)), "n_affected": int(hit.sum()),
            "dates": [str(x.date()) for x in trades.loc[hit, "date"]]}


def run(symbols) -> dict:
    out = {"generated_by": "src.meanrev_quality (called from src.meanrev_run)", "series": {}}
    for s in symbols:
        out["series"][s] = series_report(s)
    return out
