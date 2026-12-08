"""Derive the specific numbers quoted in the written report from the regenerated outputs.

Everything here is computed from the result tables / exercise index produced in the same run, so a
report quoting results/report_facts.json cannot drift from the CSVs (e.g. the count of losing
Silver Bullet exercise windows is counted, not typed).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import cost_points
from .stats import MEANINGFUL

KEYS = {"killzones": ["symbol", "interval", "day_window", "killzone", "extreme"],
        "fvg": ["symbol", "interval"],
        "sweeps_daily": ["symbol", "period", "event"],
        "sweeps_intraday": ["symbol", "levels", "type"],
        "silver_bullet": ["symbol", "fill_model", "entry_mode", "exit_mode"],
        "judas": ["symbol", "interval", "session", "metric"],
        "ote": ["symbol", "interval", "band"]}

# (table, verdict column, BH verdict column, CI lo/hi columns or None, baseline column or 0)
VERDICTS = [("killzones", "verdict_vs_mc", "verdict_vs_mc_bh", ("wilson_lo", "wilson_hi"), "baseline_signflip_mc"),
            ("fvg", "touch_verdict", "touch_verdict_bh", ("touch_diff_ci_lo", "touch_diff_ci_hi"), 0.0),
            ("fvg", "hold_verdict", "hold_verdict_bh", ("hold_diff_ci_lo", "hold_diff_ci_hi"), 0.0),
            ("fvg", "hold_big_gap_verdict", "hold_big_gap_verdict_bh",
             ("hold_big_gap_diff_ci_lo", "hold_big_gap_diff_ci_hi"), 0.0),
            ("sweeps_daily", "verdict", "verdict_bh", ("ci_lo", "ci_hi"), "base_mean_next_ret_pct"),
            ("sweeps_intraday", "verdict", "verdict_bh", ("diff_ci_lo", "diff_ci_hi"), 0.0),
            ("silver_bullet", "verdict_vs_same_dir_random_entry", "verdict_vs_same_dir_random_entry_bh",
             ("diff_same_ci_lo", "diff_same_ci_hi"), 0.0),
            ("silver_bullet", "verdict_expectancy_gt_0", "verdict_expectancy_gt_0_bh", None, 0.0),
            ("judas", "verdict_vs_permute", "verdict_vs_permute_bh", ("wilson_lo", "wilson_hi"), "baseline_permute"),
            ("ote", "cont_verdict_vs_shuffled", "cont_verdict_vs_shuffled_bh",
             ("cont_wilson_lo", "cont_wilson_hi"), "cont_baseline_shuffled"),
            ("ote", "hold_verdict_vs_shuffled", "hold_verdict_vs_shuffled_bh",
             ("hold_wilson_lo", "hold_wilson_hi"), "hold_baseline_shuffled")]

PRECISION = [("killzones", "precision_vs_mc", ("wilson_lo", "wilson_hi"), "baseline_signflip_mc", "rate"),
             ("fvg", "touch_precision", ("touch_diff_ci_lo", "touch_diff_ci_hi"), 0.0, "rate"),
             ("fvg", "hold_precision", ("hold_diff_ci_lo", "hold_diff_ci_hi"), 0.0, "rate"),
             ("sweeps_daily", "precision", ("ci_lo", "ci_hi"), "base_mean_next_ret_pct", "pct"),
             ("sweeps_intraday", "precision", ("diff_ci_lo", "diff_ci_hi"), 0.0, "R"),
             ("silver_bullet", "precision_vs_same_dir", ("diff_same_ci_lo", "diff_same_ci_hi"), 0.0, "R"),
             ("judas", "precision_vs_permute", ("wilson_lo", "wilson_hi"), "baseline_permute", "rate"),
             ("ote", "cont_precision", ("cont_wilson_lo", "cont_wilson_hi"), "cont_baseline_shuffled", "rate"),
             ("ote", "hold_precision", ("hold_wilson_lo", "hold_wilson_hi"), "hold_baseline_shuffled", "rate")]


def _rows(df, mask, keys, extra):
    out = []
    for _, r in df[mask].iterrows():
        out.append({**{k: r[k] for k in keys}, **{k: r[k] for k in extra if k in df.columns}})
    return out


def build(tables: dict, idx: list, dq: dict) -> dict:
    f: dict = {"meaningful_effect_thresholds_post_hoc": MEANINGFUL}
    # --- non-inconclusive verdicts, before and after BH
    nz = {}
    for tab, v, vbh, ci, base in VERDICTS:
        df = tables[tab]
        if tab == "silver_bullet":
            df = df[df["fill_model"] == "touch_unrounded"]
        m = df[v] != "inconclusive"
        extra = [v, vbh, "q_bh_" + v if ("q_bh_" + v) in df.columns else None]
        if ci:
            extra += list(ci)
        if isinstance(base, str):
            extra.append(base)
        if tab == "killzones":
            extra += ["observed_frac", "q_bh_vs_mc"]
        if tab == "judas":
            extra += ["observed", "q_bh_permute"]
        if tab == "silver_bullet":
            extra += ["trades", "avg_R", "avg_R_ci95_bootstrap", "p_boot_vs_same_dir", "p_t_vs_same_dir",
                      "p_boot_expectancy", "p_t_expectancy"]
        extra = [e for e in extra if e]
        nz[f"{tab}:{v}"] = {"rows_total": int(len(df)), "non_inconclusive_per_row": int(m.sum()),
                            "non_inconclusive_after_BH": int((df[vbh] != "inconclusive").sum()),
                            "rows": _rows(df, m, KEYS[tab], extra)}
    f["non_inconclusive_verdicts"] = nz
    # --- precision groups (does the CI exclude an economically meaningful effect?)
    pr = {}
    for tab, col, (lo, hi), base, unit in PRECISION:
        df = tables[tab]
        if tab == "silver_bullet":
            df = df[df["fill_model"] == "touch_unrounded"]
        half = (df[hi] - df[lo]) / 2
        g = {}
        for lab, sub in df.groupby(col):
            hh = half[sub.index]
            g[lab] = {"n_rows": int(len(sub)), "ci_halfwidth_min": float(hh.min()), "ci_halfwidth_max": float(hh.max())}
        pr[f"{tab}:{col}"] = {"unit": unit, "threshold": MEANINGFUL[unit], "groups": g}
        if tab in ("killzones", "judas"):
            byiv = {}
            for iv, sub in df.groupby("interval"):
                byiv[iv] = {"labels": {k: int(v) for k, v in sub[col].value_counts().items()},
                            "days_min": int(sub["days"].min()), "days_max": int(sub["days"].max()),
                            "ci_halfwidth_max": float(half[sub.index].max())}
            pr[f"{tab}:{col}"]["by_interval"] = byiv
    f["precision"] = pr
    # --- FVG cost context
    fv = tables["fvg"]
    f["fvg_median_half_gap_vs_cost"] = [
        {"symbol": r.symbol, "interval": r.interval, "median_half_gap_points": r.median_half_gap_points,
         "round_trip_cost_points": cost_points(r.symbol),
         "median_half_gap_in_cost_units": r.median_half_gap_points / cost_points(r.symbol),
         "share_half_gap_below_cost": r.share_half_gap_below_cost}
        for r in fv.itertuples(index=False)]
    # --- intraday sweep ambiguity ranges, by symbol and type
    si = tables["sweeps_intraday"]
    f["sweeps_intraday_ambiguous_share_range"] = {
        f"{s}:{t}": {"min": float(g["ambiguous_share"].min()), "max": float(g["ambiguous_share"].max())}
        for (s, t), g in si.groupby(["symbol", "type"])}
    # --- Judas opp_first definition and values
    jd = tables["judas"]
    f["judas_opp_first_definition"] = ("share of NON-FLAT days on which the extreme against the day's direction "
                                       "(low on up days, high on down days) prints in an earlier bar; up and down "
                                       "days pooled (mirrored)")
    f["judas_opp_first_rows"] = _rows(jd, jd["metric"] == "opp_first", KEYS["judas"],
                                      ["days", "observed", "baseline_permute", "wilson_lo", "wilson_hi"])
    # --- Silver Bullet exercise windows (counted from index.json)
    sbx = [e for e in idx if e["category"] == "silver_bullet"]
    f["silver_bullet_exercise_windows"] = {
        "n": len(sbx),
        "losers_R_net_lt_0": int(sum(e["outcome"]["R_net_after_costs"] < 0 for e in sbx)),
        "winners_R_net_gt_0": int(sum(e["outcome"]["R_net_after_costs"] > 0 for e in sbx)),
        "windows": [{"id": e["id"], "R_net": e["outcome"]["R_net_after_costs"]} for e in sbx]}
    f["exercise_candidates_by_category"] = pd.Series([e["category"] for e in idx]).value_counts().to_dict()
    # --- Silver Bullet primary and sensitivity rows
    sb = tables["silver_bullet"]
    cols = ["symbol", "fill_model", "entry_mode", "exit_mode", "primary", "setups", "trades", "win_rate",
            "avg_R", "avg_R_ci95_bootstrap", "diff_vs_same_dir", "diff_same_ci_lo", "diff_same_ci_hi",
            "p_boot_vs_same_dir", "p_t_vs_same_dir", "q_bh_verdict_vs_same_dir_random_entry",
            "verdict_vs_same_dir_random_entry", "verdict_vs_same_dir_random_entry_bh",
            "verdict_expectancy_gt_0", "total_pnl_usd_1_contract"]
    f["silver_bullet_rows"] = [{c: r[c] for c in cols if c in sb.columns} for _, r in sb.iterrows()]
    # --- data cleaning facts
    clean = {}
    for rec in dq.get("intraday", []) + dq.get("daily", []):
        c = rec.get("cleaning") or {}
        key = f"{rec['symbol']}:{rec['interval']}"
        clean[key] = {k: v for k, v in c.items() if v not in (None, [], 0)}
    f["cleaning"] = {k: v for k, v in clean.items() if v}
    diag = dq.get("eurusd_raw_yahoo_daily_sweep_diagnostic", {}).get("rows", [])
    f["eurusd_raw_yahoo_daily_diagnostic_all_period"] = [r for r in diag if r["period"] == "all"]
    # --- data scope of daily sweeps
    sd = tables["sweeps_daily"]
    f["sweeps_daily_scope"] = [{"symbol": s, "bars": g["bars"].iloc[0],
                                "periods": sorted(g["period"].unique().tolist()),
                                "n_range_all_period": [int(g[g["period"] == "all"]["n"].min()),
                                                       int(g[g["period"] == "all"]["n"].max())],
                                "days_in_all_period": int(g[g["period"] == "all"]["days_in_period"].iloc[0])}
                               for s, g in sd.groupby("symbol", sort=False)]
    return f
