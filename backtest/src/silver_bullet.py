"""Test 4 - ICT Silver Bullet (10:00-11:00 ET), 5-minute bars, ~48 trading days per symbol.

Rule (fixed before looking at results; PRIMARY = entry at CE, exit by 12:00 ET)
------------------------------------------------------------------------------
1. Draw on liquidity (DOL), decided at 10:00 ET using only bars that closed by 10:00:
   PDH/PDL = high/low of the previous Globex trading day. A level is "taken" if any bar of the
   current trading day before 10:00 traded beyond it.
   - exactly one of PDH/PDL untaken -> DOL = that level;
   - both untaken -> DOL = the one nearer to the 09:55 bar's close;
   - both taken -> no trade that day.
   Direction = long if DOL is PDH, short if DOL is PDL.
2. Setup: the FIRST 3-candle FVG in the DOL direction whose three candles all open within
   10:00-10:55 ET (formed at the close of its third candle).
3. Entry: limit order at the FVG's CE (primary) or at its near edge (variant), valid only for bars
   opening before 11:00 ET, starting with the bar after the FVG forms. Fill assumed at the limit price
   (no price improvement).
4. Stop: 1 tick beyond the FVG's FIRST candle (its low for longs, high for shorts). Target: 2R.
5. Exit: stop / target, else at the close of the 11:55 bar (12:00 exit, primary) or of the 10:55 bar
   (11:00 exit, variant). On the fill bar only the stop can trigger; if stop and target are both
   inside one later bar, the stop is assumed first (conservative).
6. Costs: round-trip commission + 1 tick slippage per side (config.SPECS), charged in R.

Fill-model sensitivity (added in fix round 1; not the primary rule)
------------------------------------------------------------------
fill_model = "tick_tradethrough": limit price rounded to the tick AWAY from the market (long: down,
short: up), target rounded to the tick on the far side (long: up, short: down), and the limit only
fills if a bar trades THROUGH it (long: low < limit; short: high > limit). Primary fill_model =
"touch_unrounded" (fill on touch at the exact, possibly off-tick, CE/edge price). The sensitivity
uses its own random-baseline RNG stream, so primary numbers are unchanged by it.

Random-entry baseline (same days, same geometry)
------------------------------------------------
For each Silver Bullet trade, 200 random trades on the same day: market entry at the close of a
uniformly random 5m bar opening 10:00-10:50 ET, the SAME risk in points, 2R target, same exit time,
same costs. Two versions: same direction as the DOL, and random direction.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import FUTURES, INTRADAY_SYMBOLS, SEED, SPECS, cost_points
from .data import complete_days, contiguous, load
from .detect import race
from .stats import apply_bh, bootstrap_mean, precision, t_p, trade_metrics, verdict

M_RAND = 200
TARGET_R = 2.0


def _manage(h, l, c, j_fill, d, entry, stop, target, exit_idx, fill_bar_stop_only=True):
    """Return gross R for a filled position."""
    risk = abs(entry - stop)
    if (d == 1 and l[j_fill] <= stop) or (d == -1 and h[j_fill] >= stop):
        return -1.0
    if j_fill >= exit_idx:
        return (c[exit_idx] - entry) * d / risk
    out, _ = race(h, l, c, j_fill + 1, exit_idx + 1, d, target, stop)
    if out == 1:
        return TARGET_R
    if out == 0:
        return -1.0
    return (c[exit_idx] - entry) * d / risk


def _random_trade(h, l, c, j, d, risk, exit_idx):
    entry = c[j]
    stop, target = entry - d * risk, entry + d * TARGET_R * risk
    if j >= exit_idx:
        return 0.0
    out, _ = race(h, l, c, j + 1, exit_idx + 1, d, target, stop)
    if out == 1:
        return TARGET_R
    if out == 0:
        return -1.0
    return (c[exit_idx] - entry) * d / risk


def run_symbol(symbol: str, rng, rng_sens) -> tuple[list[dict], pd.DataFrame, dict]:
    df = load(symbol, "5m")
    h, l, c = (df[x].to_numpy() for x in ("high", "low", "close"))
    mins = df["minute"].to_numpy()
    cont = contiguous(df, "5m")
    tick = SPECS[symbol]["tick"]
    cost = cost_points(symbol)
    tday_arr = df["tday"].to_numpy()
    wall_date = df.index.tz_localize(None).normalize().to_numpy()
    full = complete_days(df, "5m", "00:00", "12:00", 0.95)
    all_days = sorted(df["tday"].unique())
    counts = {"days_evaluated": 0, "no_prev_day": 0, "no_dol_both_taken": 0, "no_fvg": 0}
    trades = []
    for d_ in full:
        k = all_days.index(d_)
        if k == 0 or (pd.Timestamp(d_) - pd.Timestamp(all_days[k - 1])).days > 4:
            counts["no_prev_day"] += 1
            continue
        counts["days_evaluated"] += 1
        pix = np.nonzero(tday_arr == all_days[k - 1])[0]
        pdh, pdl = h[pix].max(), l[pix].min()
        ix = np.nonzero(tday_arr == d_)[0]
        on_cal = wall_date[ix] == np.datetime64(d_)
        pre = ix[(~on_cal) | (mins[ix] < 600)]
        cal = ix[on_cal]
        taken_h, taken_l = h[pre].max() > pdh, l[pre].min() < pdl
        last_close = c[pre[-1]]
        if taken_h and taken_l:
            counts["no_dol_both_taken"] += 1
            continue
        if not taken_h and not taken_l:
            dirn = 1 if (pdh - last_close) <= (last_close - pdl) else -1
        else:
            dirn = -1 if taken_h else 1
        win = cal[(mins[cal] >= 600) & (mins[cal] < 660)]
        exit12 = cal[mins[cal] == 715]
        exit11 = cal[mins[cal] == 655]
        if len(exit12) == 0 or len(exit11) == 0 or len(win) < 3:
            counts["no_fvg"] += 1
            continue
        fvg = None
        for i in win[2:]:
            if not (cont[i] and cont[i - 1]) or mins[i - 2] < 600:
                continue
            if dirn == 1 and l[i] > h[i - 2]:
                fvg = (i, h[i - 2], l[i], l[i - 2] - tick)   # i, bottom, top, stop
                break
            if dirn == -1 and h[i] < l[i - 2]:
                fvg = (i, h[i], l[i - 2], h[i - 2] + tick)
                break
        if fvg is None:
            counts["no_fvg"] += 1
            continue
        i, bot, top, stop = fvg
        for fill_model, rgen in (("touch_unrounded", rng), ("tick_tradethrough", rng_sens)):
            for entry_mode in ("CE", "edge"):
                entry = (bot + top) / 2 if entry_mode == "CE" else (top if dirn == 1 else bot)
                strict = fill_model == "tick_tradethrough"
                if strict:
                    entry = (np.floor(entry / tick + 1e-9) if dirn == 1 else np.ceil(entry / tick - 1e-9)) * tick
                risk = abs(entry - stop)
                target = entry + dirn * TARGET_R * risk
                if strict:
                    target = (np.ceil(target / tick - 1e-9) if dirn == 1 else np.floor(target / tick + 1e-9)) * tick
                fill = None
                j = i + 1
                while j < len(df) and mins[j] < 660 and tday_arr[j] == d_:
                    if strict:
                        hit = (dirn == 1 and l[j] < entry) or (dirn == -1 and h[j] > entry)
                    else:
                        hit = (dirn == 1 and l[j] <= entry) or (dirn == -1 and h[j] >= entry)
                    if hit:
                        fill = j
                        break
                    j += 1
                for exit_mode, ex in (("12:00", int(exit12[0])), ("11:00", int(exit11[0]))):
                    rec = {"symbol": symbol, "tday": str(pd.Timestamp(d_).date()), "fill_model": fill_model,
                           "entry_mode": entry_mode,
                           "exit_mode": exit_mode, "dir": dirn, "dol": "PDH" if dirn == 1 else "PDL",
                           "fvg_bar_et": str(df.index[i]), "entry": entry, "stop": stop, "target": target,
                           "risk_points": risk, "filled": fill is not None}
                    if fill is None:
                        trades.append(rec)
                        continue
                    g = _manage(h, l, c, fill, dirn, entry, stop, target, ex)
                    if strict and g == TARGET_R:
                        g = (target - entry) * dirn / risk  # rounded target -> R slightly above 2
                    rand_pool = win[mins[win] <= 650]
                    same, rnd = [], []
                    for _ in range(M_RAND):
                        jj = int(rgen.choice(rand_pool))
                        same.append(_random_trade(h, l, c, jj, dirn, risk, ex) - cost / risk)
                        dd = 1 if rgen.random() < 0.5 else -1
                        rnd.append(_random_trade(h, l, c, jj, dd, risk, ex) - cost / risk)
                    stopped_fill = bool((dirn == 1 and l[fill] <= stop) or (dirn == -1 and h[fill] >= stop))
                    rec.update({"fill_bar_et": str(df.index[fill]), "R_gross": g, "cost_R": cost / risk,
                                "stopped_on_fill_bar": stopped_fill,
                                "R_net": g - cost / risk, "base_same_dir_R_net": float(np.mean(same)),
                                "base_random_dir_R_net": float(np.mean(rnd)),
                                # $ P&L only meaningful for the futures contracts
                                "pnl_usd_1_contract": ((g * risk - cost) * SPECS[symbol]["point_value"]
                                                       if symbol in FUTURES else np.nan)})
                    trades.append(rec)
    tr = pd.DataFrame(trades)
    rows = []
    for (fm, em, xm), g in tr.groupby(["fill_model", "entry_mode", "exit_mode"]):
        f = g[g["filled"]].sort_values("tday")
        met = trade_metrics(f["R_net"].to_numpy(), seed=SEED)
        _, _, _, p_exp = bootstrap_mean(f["R_net"].to_numpy(), seed=SEED, null=0.0)
        diff = f["R_net"] - f["base_same_dir_R_net"]
        dm, dlo, dhi, p_same = bootstrap_mean(diff, seed=SEED, null=0.0)
        diff2 = f["R_net"] - f["base_random_dir_R_net"]
        dm2, dlo2, dhi2 = bootstrap_mean(diff2, seed=SEED)
        half = len(f) // 2
        ci = met.get("avg_R_ci95_bootstrap", [np.nan, np.nan])
        rows.append({"symbol": symbol, "fill_model": fm, "entry_mode": em, "exit_mode": xm,
                     "primary": (fm == "touch_unrounded" and em == "CE" and xm == "12:00"),
                     "setups": int(len(g)), "filled": int(len(f)), **met,
                     "avg_R_gross": float(f["R_gross"].mean()) if len(f) else np.nan,
                     "avg_cost_R": float(f["cost_R"].mean()) if len(f) else np.nan,
                     "stopped_on_fill_bar": int(f["stopped_on_fill_bar"].sum()) if len(f) else 0,
                     "total_pnl_usd_1_contract": (float(f["pnl_usd_1_contract"].sum())
                                                  if len(f) and symbol in FUTURES else np.nan),
                     "baseline_same_dir_avg_R_net": float(f["base_same_dir_R_net"].mean()) if len(f) else np.nan,
                     "baseline_random_dir_avg_R_net": float(f["base_random_dir_R_net"].mean()) if len(f) else np.nan,
                     "diff_vs_same_dir": dm, "diff_same_ci_lo": dlo, "diff_same_ci_hi": dhi,
                     "diff_vs_random_dir": dm2, "diff_rand_ci_lo": dlo2, "diff_rand_ci_hi": dhi2,
                     "p_boot_vs_same_dir": p_same, "p_t_vs_same_dir": t_p(diff.to_numpy()),
                     "p_boot_expectancy": p_exp, "p_t_expectancy": t_p(f["R_net"].to_numpy()),
                     "precision_vs_same_dir": precision(dlo, dhi, 0.0, "R"),
                     "verdict_vs_same_dir_random_entry": verdict(dlo, dhi, 0.0),
                     "verdict_expectancy_gt_0": verdict(ci[0], ci[1], 0.0),
                     "first_half_avg_R": float(f["R_net"].iloc[:half].mean()) if half else np.nan,
                     "second_half_avg_R": float(f["R_net"].iloc[half:].mean()) if half else np.nan})
    rows = sorted(rows, key=lambda r: r["fill_model"] != "touch_unrounded")  # primary fill model first
    return rows, tr, counts


def run() -> dict:
    rng = np.random.default_rng(SEED + 4)
    rng_sens = np.random.default_rng(SEED + 44)
    rows, trs, counts = [], [], {}
    for sym in INTRADAY_SYMBOLS:
        r, t, cnt = run_symbol(sym, rng, rng_sens)
        rows += r
        trs.append(t)
        counts[sym] = cnt
    t = pd.DataFrame(rows)
    # BH family: the primary-fill-model rows (12 = 3 symbols x 2 entries x 2 exits), both verdicts.
    prim = t[t["fill_model"] == "touch_unrounded"].copy()
    prim = apply_bh(prim, [("p_boot_vs_same_dir", "verdict_vs_same_dir_random_entry"),
                           ("p_boot_expectancy", "verdict_expectancy_gt_0")])
    t = t.merge(prim[["symbol", "fill_model", "entry_mode", "exit_mode",
                      "q_bh_verdict_vs_same_dir_random_entry", "verdict_vs_same_dir_random_entry_bh",
                      "q_bh_verdict_expectancy_gt_0", "verdict_expectancy_gt_0_bh"]],
                on=["symbol", "fill_model", "entry_mode", "exit_mode"], how="left")
    return {"table": t, "trades": pd.concat(trs, ignore_index=True), "day_counts": counts}
