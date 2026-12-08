"""Test 2 - Fair Value Gap behaviour (5m / 15m / 1h).

Rule (mechanical, no lookahead)
-------------------------------
* FVG detected at the close of bar i (see detect.fvgs). Direction +1 bullish / -1 bearish.
* CE = 50% of the gap. TOUCH = some bar in i+1 .. i+N trades through CE (low <= CE for bullish,
  high >= CE for bearish). Primary N = 20 bars (fixed a priori); N = 10 and 50 reported too.
* HOLD (conditional on the first touch at bar t): R = |CE - far edge| (= half the gap).
  Success = price reaches CE + 1R in the FVG direction (i.e. the near edge) before any bar CLOSES
  beyond the far edge, within 50 bars after t. Bar t itself can only fail (close beyond far edge);
  if success and failure happen in the same bar it counts as failure (conservative). Unresolved
  after 50 bars -> excluded from the hold rate.
* Events whose forward window would run past the end of the data are dropped.

Matched random-level baseline
-----------------------------
For each FVG, K = 10 random bars j drawn from bars with the same ET hour of day. A pseudo-level is
placed at the same distance from close[j] as the CE was from close[i], in ATR14 units and in the same
direction, with a pseudo-zone of the same half-size (ATR units). The identical touch/hold rules are
applied. The paired per-event difference (FVG outcome - mean baseline outcome) is averaged, with a
trading-day cluster bootstrap 95% CI (events on the same day are not independent).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import INTRADAY_SYMBOLS, SEED, cost_points
from .data import atr, load
from .detect import fvgs, race
from .stats import apply_bh, bootstrap_mean, mde80, precision, verdict, wilson

N_TOUCH = 20
N_ALT = (10, 50)
H_HOLD = 50
K_BASE = 10


def touch_hold(h, l, c, i, d, lvl, far, tgt, n_touch):
    """Return (touched_within_n_touch, hold_outcome) with hold_outcome in {1, 0, -1 unresolved, nan}."""
    t = -1
    for j in range(i + 1, i + 1 + n_touch):
        if (d == 1 and l[j] <= lvl) or (d == -1 and h[j] >= lvl):
            t = j
            break
    if t < 0:
        return 0, np.nan
    if (d == 1 and c[t] < far) or (d == -1 and c[t] > far):
        return 1, 0
    out, _ = race(h, l, c, t + 1, t + 1 + H_HOLD, d, tgt, far, stop_on_close=True)
    return 1, out


def first_touch_within(h, l, i, d, lvl, n):
    for j in range(i + 1, i + 1 + n):
        if (d == 1 and l[j] <= lvl) or (d == -1 and h[j] >= lvl):
            return 1
    return 0


def run_one(symbol: str, interval: str, rng) -> tuple[dict, pd.DataFrame]:
    df = load(symbol, interval)
    h, l, c = (df[x].to_numpy() for x in ("high", "low", "close"))
    a = atr(df)
    hours = df["hour"].to_numpy()
    tdays = df["tday"].to_numpy()
    maxfwd = max(N_TOUCH, max(N_ALT)) + H_HOLD + 2
    ev = fvgs(df, interval)
    ev = ev[(ev["i"] + maxfwd < len(df)) & ev["atr"].notna() & (ev["atr"] > 0)].reset_index(drop=True)
    pool_ok = (~np.isnan(a)) & (a > 0) & (np.arange(len(df)) + maxfwd < len(df))
    pool_by_hour = {hr: np.nonzero(pool_ok & (hours == hr))[0] for hr in range(24)}
    recs = []
    for e in ev.itertuples(index=False):
        i, d = int(e.i), int(e.dir)
        tch, hold = touch_hold(h, l, c, i, d, e.ce, e.far, e.ce + d * (e.size / 2), N_TOUCH)
        alt = {n: first_touch_within(h, l, i, d, e.ce, n) for n in N_ALT}
        dist = d * (c[i] - e.ce) / e.atr
        hs = (e.size / 2) / e.atr
        pool = pool_by_hour[hours[i]]
        js = rng.choice(pool, size=K_BASE, replace=True)
        bt, bh_ = [], []
        balt = {n: [] for n in N_ALT}
        for j in js:
            lvl = c[j] - d * dist * a[j]
            far = lvl - d * hs * a[j]
            tgt = lvl + d * hs * a[j]
            t2, h2 = touch_hold(h, l, c, j, d, lvl, far, tgt, N_TOUCH)
            bt.append(t2)
            if t2 and h2 in (0, 1):
                bh_.append(h2)
            for n in N_ALT:
                balt[n].append(first_touch_within(h, l, j, d, lvl, n))
        recs.append({"i": i, "ts": str(df.index[i]), "tday": str(pd.Timestamp(tdays[i]).date()), "dir": d,
                     "half_gap_points": e.size / 2,
                     "size_atr": e.size / e.atr, "dist_ce_atr": dist,
                     "touch": tch, "hold": hold, "base_touch": float(np.mean(bt)),
                     "base_hold": (float(np.mean(bh_)) if bh_ else np.nan), "base_hold_n": len(bh_),
                     **{f"touch_{n}": alt[n] for n in N_ALT},
                     **{f"base_touch_{n}": float(np.mean(balt[n])) for n in N_ALT}})
    r = pd.DataFrame(recs)
    out = {"symbol": symbol, "interval": interval, "fvg_events": int(len(r)),
           "trading_days": int(r["tday"].nunique()) if len(r) else 0}
    if not len(r):
        return out, r
    # Tradability context: the 'hold' target is only +1R = half the gap. Compare with round-trip cost.
    out["median_half_gap_points"] = float(r["half_gap_points"].median())
    out["round_trip_cost_points"] = cost_points(symbol)
    out["share_half_gap_below_cost"] = float((r["half_gap_points"] <= cost_points(symbol)).mean())
    # touch
    k, n = int(r["touch"].sum()), len(r)
    lo, hi = wilson(k, n)
    diff = r["touch"] - r["base_touch"]
    m, dlo, dhi, pp = bootstrap_mean(diff, clusters=r["tday"], seed=SEED, null=0.0)
    out.update({"touch_N": N_TOUCH, "touch_rate": k / n, "touch_wilson_lo": lo, "touch_wilson_hi": hi,
                "touch_baseline": float(r["base_touch"].mean()), "touch_diff": m,
                "touch_diff_ci_lo": dlo, "touch_diff_ci_hi": dhi,
                "touch_p": pp, "touch_mde80": mde80(dlo, dhi), "touch_precision": precision(dlo, dhi, 0.0, "rate"),
                "touch_verdict": verdict(dlo, dhi, 0.0)})
    for nn in N_ALT:
        out[f"touch_rate_N{nn}"] = float(r[f"touch_{nn}"].mean())
        out[f"touch_baseline_N{nn}"] = float(r[f"base_touch_{nn}"].mean())
    # hold
    res = r[(r["touch"] == 1) & r["hold"].isin([0, 1])]
    kh, nh = int((res["hold"] == 1).sum()), len(res)
    lo, hi = wilson(kh, nh)
    paired = res[res["base_hold"].notna()]
    dh = paired["hold"] - paired["base_hold"]
    m, dlo, dhi, pp = bootstrap_mean(dh, clusters=paired["tday"], seed=SEED, null=0.0)
    out.update({"hold_resolved_n": nh, "hold_unresolved_n": int(((r["touch"] == 1) & (r["hold"] == -1)).sum()),
                "hold_rate": (kh / nh if nh else np.nan), "hold_wilson_lo": lo, "hold_wilson_hi": hi,
                "hold_baseline": float(paired["base_hold"].mean()) if len(paired) else np.nan,
                "hold_paired_n": int(len(paired)), "hold_diff": m, "hold_diff_ci_lo": dlo, "hold_diff_ci_hi": dhi,
                "hold_p": pp, "hold_mde80": mde80(dlo, dhi), "hold_precision": precision(dlo, dhi, 0.0, "rate"),
                "hold_verdict": verdict(dlo, dhi, 0.0)})
    # Sensitivity: only gaps whose half-size (the +1R target distance) exceeds 2x round-trip cost.
    big = paired[paired["half_gap_points"] > 2 * cost_points(symbol)]
    db = big["hold"] - big["base_hold"]
    m, blo, bhi, pp = bootstrap_mean(db, clusters=big["tday"], seed=SEED, null=0.0)
    out.update({"hold_big_gap_n": int(len(big)),
                "hold_big_gap_rate": float(big["hold"].mean()) if len(big) else np.nan,
                "hold_big_gap_baseline": float(big["base_hold"].mean()) if len(big) else np.nan,
                "hold_big_gap_diff_ci_lo": blo, "hold_big_gap_diff_ci_hi": bhi,
                "hold_big_gap_diff": m, "hold_big_gap_p": pp,
                "hold_big_gap_precision": precision(blo, bhi, 0.0, "rate"),
                "hold_big_gap_verdict": verdict(blo, bhi, 0.0)})
    return out, r


def run() -> dict:
    rng = np.random.default_rng(SEED + 2)
    rows, events = [], []
    for sym in INTRADAY_SYMBOLS:
        for iv in ("5m", "15m", "1h"):
            o, r = run_one(sym, iv, rng)
            rows.append(o)
            r.insert(0, "interval", iv); r.insert(0, "symbol", sym)
            events.append(r)
    t = apply_bh(pd.DataFrame(rows), [("touch_p", "touch_verdict"), ("hold_p", "hold_verdict"),
                                      ("hold_big_gap_p", "hold_big_gap_verdict")])
    return {"table": t, "events": pd.concat(events, ignore_index=True)}
