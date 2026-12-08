"""Test 3 - Liquidity sweep (stop-hunt) reversal vs breakout.

Part A - daily bars: Yahoo daily 2000-2026 (ES=F, NQ=F); EURUSD=X uses FX days (17:00-17:00 ET)
aggregated from the saved 1h bars (~2024-07 to 2026-12 only), NOT Yahoo's EURUSD=X daily bars,
whose close is not an end-of-day close (data_quality.json). A diagnostic re-run on the raw Yahoo
EURUSD=X daily bars is logged in data_quality.json["eurusd_raw_yahoo_daily_sweep_diagnostic"] to
show the artifact it produces; it is not a test result.
----------------------------------------------------------------------------------------------
Day t relative to the previous day's high/low (PDH/PDL):
  sweep_high_reject : high_t > PDH and close_t <= PDH     (ICT expectation: bearish next)
  break_high        : close_t > PDH                        (continuation hypothesis: bullish next)
  sweep_low_reject  : low_t < PDL and close_t >= PDL       (ICT expectation: bullish next)
  break_low         : close_t < PDL                        (continuation hypothesis: bearish next)
Outcome: next-day close-to-close return (%), compared with the unconditional next-day return of all
days. Days within +/-3 calendar days of a quarterly 3rd Friday are excluded for futures because
Yahoo's continuous contract is spliced without back-adjustment (roll jumps). In-sample (< 2013) and
out-of-sample (>= 2013) halves are reported separately (no parameters are fitted; the split only
checks stability).

Part B - 1h bars, ~2.4 years (Yahoo 730-day limit)
--------------------------------------------------
Levels per trading day: PDH/PDL (previous complete trading day), Asian range H/L (20:00-24:00 ET),
London range H/L (02:00-05:00 ET). Sweep window: 02:00-12:00 ET for PDH/PDL and Asia, 07:00-12:00 ET
for London. The level must be untouched between its formation and the window start.
Event = first 1h bar in the window trading beyond the level. Close back inside -> 'reject' (trade the
reversal); close beyond -> 'break' (trade the continuation).
Trade: enter at the event bar's close; stop 1 tick beyond the event bar's opposite extreme; target
+1R; else exit at the 15:00 ET bar close (16:00). Same-bar target/stop -> stop. Costs per config.
Baseline: for each event, 20 random bars from the same ET hour within the window (any eligible day),
random direction, market entry at that bar's close with the SAME risk in points as the event (so
identical stop/target geometry and identical cost in R), same time exit. Paired difference,
day-cluster bootstrap CI.
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from .config import FUTURES, INTRADAY_SYMBOLS, SEED, SPECS, cost_points
from .data import complete_days, daily_from_intraday, load
from .detect import race
from .quality import third_friday
from .stats import apply_bh, bootstrap_mean, mde80, precision, verdict, wilson

K_BASE = 20


def near_expiry(d: dt.date, days: int = 3) -> bool:
    for m in (3, 6, 9, 12):
        for y in (d.year - 1, d.year, d.year + 1):
            if abs((third_friday(y, m) - d).days) <= days:
                return True
    return False


# ---------------------------------------------------------------- Part A (daily)
def daily(symbol: str, raw_yahoo_fx: bool = False) -> list[dict]:
    if raw_yahoo_fx:
        df = load(symbol, "1d").copy()
        src = "Yahoo daily (RAW, diagnostic only - known bad close)"
    elif symbol.endswith("=X"):
        # Yahoo's EURUSD=X daily CLOSE is not an end-of-day close (median 20+ bps away from the
        # 1h-aggregated close, see data_quality.json) -> use FX-day bars built from 1h data instead.
        df = daily_from_intraday(symbol).copy()
        src = "1h-aggregated FX day (17:00-17:00 ET)"
    else:
        df = load(symbol, "1d").copy()
        src = "Yahoo daily"
    df["pdh"], df["pdl"] = df["high"].shift(1), df["low"].shift(1)
    df["ret_next"] = (df["close"].shift(-1) / df["close"] - 1) * 100
    if symbol in FUTURES:
        bad = np.array([near_expiry(d.date()) for d in df.index])
        bad_next = np.r_[bad[1:], True]
        df = df[~(bad | bad_next)]
    df = df.dropna(subset=["pdh", "pdl", "ret_next"])
    ev = {
        "sweep_high_reject": (df["high"] > df["pdh"]) & (df["close"] <= df["pdh"]),
        "break_high": df["close"] > df["pdh"],
        "sweep_low_reject": (df["low"] < df["pdl"]) & (df["close"] >= df["pdl"]),
        "break_low": df["close"] < df["pdl"],
    }
    claim_higher = {"sweep_high_reject": False, "break_high": True, "sweep_low_reject": True, "break_low": False}
    rows = []
    split = 2013 if df.index[0].year < 2010 else int(df.index[len(df) // 2].year)
    for period, mask_p in (("all", np.ones(len(df), bool)), (f"<{split} (first part)", df.index.year < split),
                           (f">={split} (second part)", df.index.year >= split)):
        base = df[mask_p]
        b_mean = float(base["ret_next"].mean())
        b_up = float((base["ret_next"] > 0).mean())
        for name, m in ev.items():
            x = base[m[mask_p]]["ret_next"].to_numpy()
            mean, lo, hi, pp = bootstrap_mean(x, seed=SEED, null=b_mean)
            k = int((x > 0).sum())
            wl, wh = wilson(k, len(x))
            rows.append({"symbol": symbol, "bars": src, "period": period, "event": name, "n": len(x),
                         "days_in_period": len(base), "mean_next_ret_pct": mean,
                         "ci_lo": lo, "ci_hi": hi, "base_mean_next_ret_pct": b_mean,
                         "p_up": k / len(x) if len(x) else np.nan, "p_up_wilson_lo": wl, "p_up_wilson_hi": wh,
                         "base_p_up": b_up, "p_boot_vs_base": pp,
                         "mde80_pct": mde80(lo, hi), "precision": precision(lo, hi, b_mean, "pct"),
                         "hypothesis": "next day higher than base" if claim_higher[name] else "next day lower than base",
                         "verdict": verdict(lo, hi, b_mean, support_if_higher=claim_higher[name])})
    return rows


# ---------------------------------------------------------------- Part B (1h)
def _trade(h, l, c, i, d, tick, exit_idx, risk=None):
    """Market entry at close[i]. Stop 1 tick beyond bar i's opposite extreme, or `risk` points away
    if given (used by the baseline so random trades share the event's exact stop/target geometry)."""
    entry = c[i]
    if risk is None:
        stop = (l[i] - tick) if d == 1 else (h[i] + tick)
        risk = abs(entry - stop)
    else:
        stop = entry - d * risk
    if risk <= 0 or exit_idx <= i:
        return None
    tgt = entry + d * risk
    out, _ = race(h, l, c, i + 1, exit_idx + 1, d, tgt, stop, flag_ambiguous=True)
    if out == 1:
        g = g0 = 1.0
    elif out in (0, 2):
        g = -1.0                      # conservative: ambiguous same-bar -> stop
        g0 = 0.0 if out == 2 else -1.0  # alternative: ambiguous -> 0R (symmetric 1:1 bracket)
    else:
        g = g0 = (c[exit_idx] - entry) * d / risk
    return g, risk, g0, out == 2


def intraday(symbol: str, rng) -> tuple[list[dict], pd.DataFrame]:
    df = load(symbol, "1h")
    h, l, c = (df[x].to_numpy() for x in ("high", "low", "close"))
    mins = df["minute"].to_numpy()
    tick = SPECS[symbol]["tick"]
    cost = cost_points(symbol)
    full = complete_days(df, "1h")
    fullset = set(full)
    pos = {d: np.nonzero(df["tday"].to_numpy() == np.datetime64(d))[0] for d in full}
    # per-day info
    days = []
    for k, d in enumerate(full):
        ix = pos[d]
        wall_date = df.index[ix].tz_localize(None).normalize()
        cal = ix[wall_date == d]                 # bars on the calendar date (00:00 onward)
        eve = ix[wall_date != d]                 # previous evening bars
        exit_c = cal[(mins[cal] == 15 * 60)]
        if len(exit_c) == 0:
            continue
        info = {"tday": d, "ix": ix, "cal": cal, "exit": int(exit_c[0])}
        prev = full[k - 1] if k > 0 else None
        if prev is not None and (pd.Timestamp(d) - pd.Timestamp(prev)).days <= 4 and prev in fullset:
            pix = pos[prev]
            info["PDH"], info["PDL"] = h[pix].max(), l[pix].min()
        asia = eve[mins[eve] >= 20 * 60]
        if len(asia) >= 3:
            info["AsiaH"], info["AsiaL"] = h[asia].max(), l[asia].min()
        lon = cal[(mins[cal] >= 120) & (mins[cal] < 300)]
        if len(lon) == 3:
            info["LonH"], info["LonL"] = h[lon].max(), l[lon].min()
        days.append(info)
    specs = [("PDH/PDL", "PDH", "PDL", None, 120, 720),
             ("Asia H/L", "AsiaH", "AsiaL", 0, 120, 720),
             ("London H/L", "LonH", "LonL", 300, 420, 720)]
    events = []
    for name, kh, kl, form_end, w0, w1 in specs:
        for info in days:
            if kh not in info:
                continue
            ix, cal = info["ix"], info["cal"]
            win = cal[(mins[cal] >= w0) & (mins[cal] < w1)]
            if form_end is None:
                pre = ix[(ix < win[0])] if len(win) else ix
            else:
                pre = cal[(mins[cal] >= form_end) & (mins[cal] < w0)]
            for side, lvl in ((1, info[kh]), (-1, info[kl])):
                if len(pre) and ((side == 1 and h[pre].max() > lvl) or (side == -1 and l[pre].min() < lvl)):
                    continue  # level already taken before the window
                hit = [j for j in win if (side == 1 and h[j] > lvl) or (side == -1 and l[j] < lvl)]
                if not hit:
                    continue
                j = hit[0]
                reject = (c[j] <= lvl) if side == 1 else (c[j] >= lvl)
                d = -side if reject else side
                tr = _trade(h, l, c, j, d, tick, info["exit"])
                if tr is None:
                    continue
                g, risk, g0, amb = tr
                events.append({"levels": name, "tday": str(info["tday"].date()), "ts": str(df.index[j]),
                               "side": "high" if side == 1 else "low", "type": "reject" if reject else "break",
                               "dir": d, "R_gross": g, "R_net": g - cost / risk, "risk_points": risk,
                               "ambiguous": amb, "R_net_ambig0": g0 - cost / risk,
                               "j": j, "hour": int(mins[j] // 60), "exit": info["exit"]})
    ev = pd.DataFrame(events)
    # random baseline pool: window bars of eligible days, keyed by hour, with that day's exit index
    pool = {}
    for info in days:
        for j in info["cal"]:
            if 120 <= mins[j] < 720 and j < info["exit"]:
                pool.setdefault(int(mins[j] // 60), []).append((j, info["exit"]))
    base_net, base_net0 = [], []
    for e in ev.itertuples(index=False):
        cands = pool[e.hour]
        vals, vals0 = [], []
        for pick in rng.integers(0, len(cands), size=K_BASE):
            j, ex = cands[pick]
            d = 1 if rng.random() < 0.5 else -1
            tr = _trade(h, l, c, j, d, tick, ex, risk=e.risk_points)
            if tr is not None:
                vals.append(tr[0] - cost / tr[1])
                vals0.append(tr[2] - cost / tr[1])
        base_net.append(float(np.mean(vals)) if vals else np.nan)
        base_net0.append(float(np.mean(vals0)) if vals0 else np.nan)
    ev["base_R_net"] = base_net
    ev["base_R_net_ambig0"] = base_net0
    rows = []
    for (lv, typ), g in ev.groupby(["levels", "type"]):
        tm = g["R_net"].to_numpy()
        k = int((g["R_gross"] == 1.0).sum())
        wl, wh = wilson(k, len(g))
        diff = g["R_net"] - g["base_R_net"]
        dm, dlo, dhi, pp = bootstrap_mean(diff.dropna(), clusters=g.loc[diff.notna(), "tday"], seed=SEED, null=0.0)
        m, lo, hi = bootstrap_mean(tm, seed=SEED)
        rows.append({"symbol": symbol, "levels": lv, "type": typ, "n": len(g), "days": int(g["tday"].nunique()),
                     "avg_R_gross": float(g["R_gross"].mean()), "target_hit_rate": k / len(g), "target_wilson_lo": wl, "target_wilson_hi": wh,
                     "avg_R_net": m, "avg_R_net_ci_lo": lo, "avg_R_net_ci_hi": hi,
                     "baseline_avg_R_net": float(g["base_R_net"].mean()),
                     "diff_vs_baseline": dm, "diff_ci_lo": dlo, "diff_ci_hi": dhi,
                     "median_risk_points": float(g["risk_points"].median()),
                     "ambiguous_share": float(g["ambiguous"].mean()),
                     "p_boot": pp, "mde80_R": mde80(dlo, dhi), "precision": precision(dlo, dhi, 0.0, "R"),
                     "verdict": verdict(dlo, dhi, 0.0),
                     **_alt(g)})
    ev.insert(0, "symbol", symbol)
    return rows, ev


def _alt(g: pd.DataFrame) -> dict:
    """Sensitivity: ambiguous same-bar outcomes scored 0R instead of -1R (events and baseline alike)."""
    diff = (g["R_net_ambig0"] - g["base_R_net_ambig0"]).dropna()
    dm, dlo, dhi = bootstrap_mean(diff, clusters=g.loc[diff.index, "tday"], seed=SEED)
    return {"alt_avg_R_net_ambig0": float(g["R_net_ambig0"].mean()),
            "alt_baseline_ambig0": float(g["base_R_net_ambig0"].mean()),
            "alt_diff_ci_lo": dlo, "alt_diff_ci_hi": dhi, "alt_verdict": verdict(dlo, dhi, 0.0)}


def run() -> dict:
    rng = np.random.default_rng(SEED + 3)
    drows = []
    for sym in INTRADAY_SYMBOLS:
        drows += daily(sym)
    irows, evs = [], []
    for sym in INTRADAY_SYMBOLS:
        r, e = intraday(sym, rng)
        irows += r
        evs.append(e)
    # Diagnostic (not a test): the same daily rule on Yahoo's RAW EURUSD=X daily bars.
    diag = pd.DataFrame(daily("EURUSD=X", raw_yahoo_fx=True))
    diag = diag[["symbol", "bars", "period", "event", "n", "days_in_period", "p_up", "p_up_wilson_lo",
                 "p_up_wilson_hi", "base_p_up", "mean_next_ret_pct", "base_mean_next_ret_pct"]]
    return {"daily": apply_bh(pd.DataFrame(drows), [("p_boot_vs_base", "verdict")]),
            "intraday": apply_bh(pd.DataFrame(irows), [("p_boot", "verdict")]),
            "intraday_events": pd.concat(evs, ignore_index=True),
            "eurusd_raw_daily_diagnostic": diag}
