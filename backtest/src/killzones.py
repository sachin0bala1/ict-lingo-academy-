"""Test 1 - Killzone timing of daily highs/lows.

Rule (mechanical)
-----------------
* Day = complete Globex trading day (18:00 ET prev. day -> 17:00 ET; FX: 17:00 -> 17:00), restricted
  to days with >= 90% of bars present between 00:00 and 16:00 ET.
* Day high bar = first bar with the maximum high; day low bar = first bar with the minimum low.
* A killzone "contains" the high (low) if that bar's OPEN time is inside [start, end) ET.
  (At 1h resolution only whole-hour killzones are evaluated; 08:30-11:00 needs 5m/15m.)

Baselines
---------
1. uniform-time: share of the day's bars that lie in the killzone.
2. range-share: share of the day's summed bar ranges (high-low) inside the killzone (a simple
   volatility weighting: busier hours mechanically produce more extremes).
3. sign-flip Monte Carlo (primary): for each day, 400 synthetic days built from that day's own bars,
   each bar mirrored up/down with prob. 0.5 (keeps every bar's size AND its time slot, removes
   direction). Gives P(extreme in killzone) under a driftless walk with the real intraday volatility
   profile, including the arcsine-law tendency for extremes to sit near the start/end of the day.
   Observed count vs the per-day null probabilities -> Poisson-binomial z.
Verdict: 'supported' if the Wilson 95% CI of the observed fraction lies above the MC baseline.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import INTRADAY_SYMBOLS, KILLZONES, SEED
from .data import complete_days, hm, load
from .stats import bh, poisson_binomial_z, precision, verdict, wilson

N_SIM = 400


def _kz_mask(minutes: np.ndarray, start: str, end: str, step: int) -> np.ndarray | None:
    a, b = hm(start), hm(end)
    if a % step or b % step:
        return None  # killzone boundary not representable at this resolution
    if b > a:
        return (minutes >= a) & (minutes < b)
    return (minutes >= a) | (minutes < b)


def _synthetic_extremes(o, h, l, c, rng):
    """Return (argmax-high, argmin-low) indices for N_SIM sign-flipped versions of one day."""
    pc = np.r_[o[0], c[:-1]]
    gap, body = o - pc, c - o
    up, dn = h - np.maximum(o, c), np.minimum(o, c) - l
    s = rng.choice([-1.0, 1.0], size=(N_SIM, len(o)))
    steps = (gap + body) * s
    steps[:, 0] = body[0] * s[:, 0]
    sc = np.cumsum(steps, axis=1)
    so = sc - body * s
    upw = np.where(s > 0, up, dn)
    dnw = np.where(s > 0, dn, up)
    sh = np.maximum(so, sc) + upw
    sl = np.minimum(so, sc) - dnw
    return sh.argmax(axis=1), sl.argmin(axis=1)


def run_one(symbol: str, interval: str, rng, window: str = "full_day") -> tuple[list, pd.DataFrame]:
    """window="full_day": whole trading day (Globex 18-17 ET; FX 17-17 ET); window='00-16': only bars 00:00-16:00 ET ("NY day")."""
    df = load(symbol, interval)
    step = {"5m": 5, "15m": 15, "1h": 60}[interval]
    days = set(complete_days(df, interval))
    rows, hourly = [], []
    per_day = []
    for tday, g in df.groupby("tday"):
        if tday not in days:
            continue
        if window == "00-16":
            g = g[g["minute"] < 16 * 60]
            g = g[g.index.tz_localize(None).normalize() == tday]
        o, h, l, c = (g[x].to_numpy() for x in ("open", "high", "low", "close"))
        mins = g["minute"].to_numpy()
        ih, il = int(h.argmax()), int(l.argmin())
        sh, sl = _synthetic_extremes(o, h, l, c, rng)
        rngs = h - l
        per_day.append((tday, mins, ih, il, sh, sl, rngs, g["hour"].to_numpy()))
    n = len(per_day)
    for kz, (a, b) in KILLZONES.items():
        stats_kz = {}
        valid = True
        obs = {"high": [], "low": [], "either": []}
        null = {"high": [], "low": [], "either": []}
        uni, rshare = [], []
        for (_, mins, ih, il, sh, sl, rngs, _) in per_day:
            m = _kz_mask(mins, a, b, step)
            if m is None:
                valid = False
                break
            obs["high"].append(m[ih]); obs["low"].append(m[il]); obs["either"].append(m[ih] or m[il])
            null["high"].append(m[sh].mean()); null["low"].append(m[sl].mean())
            null["either"].append((m[sh] | m[sl]).mean())
            uni.append(m.mean()); rshare.append(rngs[m].sum() / rngs.sum())
        if not valid or float(np.mean(uni)) == 0.0:
            continue  # boundary not representable at this resolution, or killzone outside window
        for ext in ("high", "low", "either"):
            k = int(np.sum(obs[ext]))
            lo, hi = wilson(k, n)
            mu, z, p = poisson_binomial_z(k, null[ext])
            base_uniform = float(np.mean(uni)) if ext != "either" else float(1 - np.mean((1 - np.array(uni)) ** 2))
            base_range = float(np.mean(rshare)) if ext != "either" else float(1 - np.mean((1 - np.array(rshare)) ** 2))
            rows.append({"symbol": symbol, "interval": interval, "day_window": window, "killzone": kz, "extreme": ext,
                         "days": n, "count": k, "observed_frac": k / n, "wilson_lo": lo, "wilson_hi": hi,
                         "baseline_uniform_time": base_uniform, "baseline_range_share": base_range,
                         "baseline_signflip_mc": mu / n, "z_vs_mc": z, "p_vs_mc": p,
                         "precision_vs_mc": precision(lo, hi, mu / n, "rate"),
                         "verdict_vs_mc": verdict(lo, hi, mu / n),
                         "verdict_vs_uniform_time": verdict(lo, hi, base_uniform)})
    # hour-of-day distribution of highs / lows vs MC
    for hr in range(24):
        oh = ol = 0; nh = nl = 0.0
        for (_, mins, ih, il, sh, sl, _, hours) in per_day:
            m = hours == hr
            oh += m[ih]; ol += m[il]; nh += m[sh].mean(); nl += m[sl].mean()
        hourly.append({"symbol": symbol, "interval": interval, "day_window": window, "hour_et": hr, "days": n,
                       "high_frac": oh / n, "high_mc": nh / n, "low_frac": ol / n, "low_mc": nl / n})
    return rows, pd.DataFrame(hourly)


def run() -> dict:
    rng = np.random.default_rng(SEED)
    rows, hourly = [], []
    for sym in INTRADAY_SYMBOLS:
        for iv in ("5m", "1h"):
            for window in ("full_day", "00-16"):
                r, hdf = run_one(sym, iv, rng, window)
                rows += r
                hourly.append(hdf)
    t = pd.DataFrame(rows)
    t["q_bh_vs_mc"] = bh(t["p_vs_mc"].to_numpy())
    t["verdict_vs_mc_bh"] = np.where((t["q_bh_vs_mc"] < 0.05) & (t["verdict_vs_mc"] != "inconclusive"),
                                     t["verdict_vs_mc"], "inconclusive")
    return {"table": t, "hourly": pd.concat(hourly, ignore_index=True)}
