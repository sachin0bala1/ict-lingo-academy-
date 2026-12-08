"""Single entry point of the pre-registered mean-reversion test v1 (prereg/meanrev_v1.md, commit af35ffb).

    cd backtest
    .venv/Scripts/python -m src.meanrev_run

Works purely from the saved raw files (data/raw/*_1d.csv; hashes checked against data/raw/manifest.json and
data/raw/manifest_meanrev.json). Deterministic: every random draw uses a seed derived from config.SEED.

Outputs (results/meanrev/):
    data_quality.json                       data inspection of every series + roll-jump diagnostic
    summary_variants.csv                    every market x variant x entry mode (close = decision family, open = sensitivity)
                                            + POOLED_HOLDOUT rows; BH q-values on the decision family
    summary_decades.csv, summary_years.csv  breakdown by decade and for 2008 / 2020 / 2022 (close entry)
    summary_info_only.csv                   ^GSPC 1950-1999 including degenerate O=H=L=C bars (INFORMATION ONLY)
    exploratory_intraday_timing.csv         E1 (EXPLORATORY)
    exploratory_break_depth.csv             E2 (EXPLORATORY)
    trades_close_entry.csv                  every kept signal trade (close entry, all variants, all markets)
    decision.json                           success criteria 1-4, pass/fail, exact numbers, interpretations/deviations
    facts.json                              numbers for a report generator
    run_info.json                           versions, seed, raw-file verification, runtime
"""
from __future__ import annotations

import datetime as dt
import json
import math
import platform
import sys
import time

import numpy as np
import pandas as pd
import scipy

from . import meanrev as mr
from . import meanrev_explore as ex
from . import meanrev_quality as mq
from .config import RESULTS_DIR, SEED
from .stats import bh

OUT = RESULTS_DIR / "meanrev"
ALPHA = 0.05


def rnd(x, nd: int = 6):
    if isinstance(x, dict):
        return {str(k): rnd(v, nd) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [rnd(v, nd) for v in x]
    if isinstance(x, (np.floating, float)):
        x = float(x)
        return None if math.isnan(x) else (x if math.isinf(x) else round(x, nd))
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.bool_,)):
        return bool(x)
    if isinstance(x, pd.Timestamp):
        return str(x.date())
    return x


def pooled_row(results: dict, filt: str, rule: str, holdouts: list[str]) -> dict:
    tr = pd.concat([results[(s, filt, rule, "close")]["trades"] for s in holdouts], ignore_index=True)
    bs = pd.concat([results[(s, filt, rule, "close")]["baseline"] for s in holdouts], ignore_index=True)
    st = mr.mean_and_excess(tr["net_pct"], tr["date"], bs["net_pct"], bs["date"], mr.B_MAIN,
                            mr.seed_for("pooled", filt, rule))
    gst = mr.mean_and_excess(tr["gross_pct"], tr["date"], bs["gross_pct"], bs["date"], mr.B_AUX,
                             mr.seed_for("pooledg", filt, rule))
    row = {"market": "POOLED_HOLDOUT", "role": "holdout_pooled", "kind": "mixed",
           "cost_label": "per-market cost rule (index rows: cost approximated)", "filter": filt, "exit": rule,
           "variant": f"{filt}/{rule}", "entry": "close", "primary": (filt, rule) == mr.PRIMARY,
           "pooled_markets": "+".join(holdouts), "first_date": str(tr["date"].min().date()) if len(tr) else None,
           "last_date": str(tr["date"].max().date()) if len(tr) else None}
    row.update(mr.trade_stats(tr.sort_values("date", kind="stable")))
    row.update({"avg_net_pct": st.get("mean"), "avg_net_ci_lo": st.get("mean_ci_lo"), "avg_net_ci_hi": st.get("mean_ci_hi"),
                "p_net": st.get("p_mean"), "baseline_n": st.get("n_base"), "baseline_avg_net_pct": st.get("base_mean"),
                "excess_pct": st.get("excess"), "excess_ci_lo": st.get("excess_ci_lo"), "excess_ci_hi": st.get("excess_ci_hi"),
                "p_excess": st.get("p_excess"), "baseline_avg_gross_pct": gst.get("base_mean"),
                "excess_gross_pct": gst.get("excess"), "excess_gross_ci_lo": gst.get("excess_ci_lo"),
                "excess_gross_ci_hi": gst.get("excess_ci_hi"),
                "bootstrap": "day-cluster (entry date) bootstrap, signal and baseline resampled independently"})
    return row


def evaluate(summary: pd.DataFrame, decades: pd.DataFrame, missing: list[str]) -> dict:
    fam = summary[(summary["entry"] == "close") & summary["in_bh_family"]]

    def get(m, v="F0/X1"):
        r = fam[(fam["market"] == m) & (fam["variant"] == v)]
        return r.iloc[0].to_dict() if len(r) else None

    es = get("ES=F")
    c1 = {"criterion": 1, "text": "ES F0/X1 net average return per trade > 0 with bootstrap 95% CI lower bound > 0, and excess over baseline with CI lower bound > 0."}
    if es is None:
        c1.update(passed=False, reason="ES=F missing")
    else:
        c1["numbers"] = {k: es[k] for k in ("trades", "avg_net_pct", "avg_net_ci_lo", "avg_net_ci_hi", "baseline_avg_net_pct",
                                            "excess_pct", "excess_ci_lo", "excess_ci_hi", "avg_net_pts", "avg_net_usd")}
        c1["parts"] = {"avg_net_gt_0": bool(es["avg_net_pct"] > 0), "avg_net_ci_lo_gt_0": bool(es["avg_net_ci_lo"] > 0),
                       "excess_ci_lo_gt_0": bool(es["excess_ci_lo"] > 0)}
        c1["passed"] = all(c1["parts"].values())

    c2 = {"criterion": 2, "text": "F0/X1 excess over baseline positive in at least 3 of the 4 holdouts, and pooled holdout excess "
                                  "(day-cluster bootstrap) 95% CI lower bound > 0. A missing holdout counts as not positive."}
    per = {}
    for h in mr.HOLDOUTS:
        r = get(h)
        per[h] = None if r is None else {k: r[k] for k in ("trades", "excess_pct", "excess_ci_lo", "excess_ci_hi", "avg_net_pct",
                                                            "baseline_avg_net_pct", "first_date", "last_date")}
    npos = sum(1 for h in mr.HOLDOUTS if per[h] is not None and per[h]["excess_pct"] > 0)
    pooled = get("POOLED_HOLDOUT")
    c2["numbers"] = {"per_holdout": per, "holdouts_with_positive_excess": npos, "holdouts_required": 3, "holdouts_total": 4,
                     "missing_holdouts": missing,
                     "pooled": None if pooled is None else {k: pooled[k] for k in ("trades", "excess_pct", "excess_ci_lo", "excess_ci_hi",
                                                                                   "avg_net_pct", "baseline_avg_net_pct", "pooled_markets")}}
    c2["parts"] = {"at_least_3_of_4_positive": npos >= 3,
                   "pooled_excess_ci_lo_gt_0": bool(pooled is not None and pooled["excess_ci_lo"] > 0)}
    c2["passed"] = all(c2["parts"].values())

    c3 = {"criterion": 3, "text": "F0/X1 excess positive in at least 2/3 of decades on the design data (ES=F and NQ=F, each) and on ^GSPC "
                                  "(decades inside the genuine-OHLC holdout period)."}
    parts, nums = {}, {}
    for m in ("ES=F", "NQ=F", "^GSPC"):
        d = decades[(decades["market"] == m) & (decades["variant"] == "F0/X1") & (decades["entry"] == "close")]
        pos = int((d["excess_pct"].fillna(-np.inf) > 0).sum())
        tot = int(len(d))
        nums[m] = {"decades": {r["decade"]: {"trades": int(r["trades"]), "excess_pct": r.get("excess_pct")} for _, r in d.iterrows()},
                   "positive": pos, "total": tot, "share": (pos / tot) if tot else None}
        parts[f"{m}_share_ge_2_3"] = bool(tot > 0 and pos / tot >= 2 / 3 - 1e-12)
    c3["numbers"], c3["parts"] = nums, parts
    c3["passed"] = all(parts.values())

    c4 = {"criterion": 4, "text": "Criteria 1-2 still hold after Benjamini-Hochberg correction across the family (see interpretation I8)."}
    q = {}
    if es is not None:
        q["ES_F0X1_q_net"], q["ES_F0X1_q_excess"] = es["q_net"], es["q_excess"]
    if pooled is not None:
        q["pooled_F0X1_q_excess"] = pooled["q_excess"]
    hq = {h: (None if get(h) is None else {"excess_pct": get(h)["excess_pct"], "q_excess": get(h)["q_excess"]}) for h in mr.HOLDOUTS}
    n_sig_pos = sum(1 for h in mr.HOLDOUTS if hq[h] is not None and hq[h]["excess_pct"] > 0 and hq[h]["q_excess"] < ALPHA)
    c1_bh = bool(es is not None and es["avg_net_pct"] > 0 and es["q_net"] < ALPHA and es["excess_pct"] > 0 and es["q_excess"] < ALPHA)
    pooled_bh = bool(pooled is not None and pooled["excess_pct"] > 0 and pooled["q_excess"] < ALPHA)
    c4["numbers"] = {"q_values": q, "holdouts_q_excess": hq, "holdouts_positive_and_q_lt_0.05": n_sig_pos,
                     "family_size": int(fam[["p_net", "p_excess"]].notna().sum().sum()),
                     "family_rows_q_lt_0.05_net": int((fam["q_net"] < ALPHA).sum()),
                     "family_rows_q_lt_0.05_excess": int((fam["q_excess"] < ALPHA).sum())}
    c4["parts"] = {"criterion1_under_BH": c1_bh, "pooled_excess_under_BH": pooled_bh,
                   "strict_3_of_4_holdouts_positive_and_q_lt_0.05": n_sig_pos >= 3,
                   "lenient_3_of_4_holdouts_positive_sign_count": npos >= 3}
    c4["passed_strict"] = bool(c1_bh and pooled_bh and n_sig_pos >= 3)
    c4["passed_lenient"] = bool(c1_bh and pooled_bh and npos >= 3)
    c4["passed"] = c4["passed_strict"]

    crit = [c1, c2, c3, c4]
    validated = all(c["passed"] for c in crit)
    failed = [c["criterion"] for c in crit if not c["passed"]]
    return {"criteria": crit, "validated": validated, "failed_criteria": failed,
            "decision": "validated (v1)" if validated else "not validated",
            "decision_rule": "All of criteria 1-4 must hold (prereg). Criterion 4 evaluated with the strict reading (I8); lenient reading also reported."}


def main() -> int:
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    print("[0] self-tests")
    from . import meanrev_selftest
    meanrev_selftest.main()   # raises AssertionError (and writes nothing) if any self-test fails
    raw = mr.verify_raw(list(mr.MARKETS))
    missing = [r["symbol"] for r in raw if not r.get("sha256_ok")]
    avail = [s for s in mr.MARKETS if s not in missing]
    for s in missing:
        print(f"WARNING: {s} raw file missing or hash mismatch - reported as missing", file=sys.stderr)

    print("[1] data quality")
    dq = mq.run(avail)
    frames, infos = {}, {}
    for s in avail:
        frames[s], infos[s] = mr.market_frame(s)

    print("[2] variants")
    results, rows = {}, []
    for s in avail:
        for f, x in mr.VARIANTS:
            for mode in ("close", "open"):
                res = mr.run_variant(s, frames[s], f, x, mode, mr.B_MAIN if mode == "close" else mr.B_AUX)
                results[(s, f, x, mode)] = res
                rows.append(res["row"])
        print("   ", s, "done", round(time.time() - t0, 1), "s")
    hold_av = [h for h in mr.HOLDOUTS if h in avail]
    for f, x in mr.VARIANTS:
        rows.append(pooled_row(results, f, x, hold_av))
    summary = pd.DataFrame(rows)
    summary["sensitivity_open_entry"] = summary["entry"] == "open"
    summary["in_bh_family"] = summary["entry"] == "close"
    fam = summary["in_bh_family"].to_numpy()
    pv = np.r_[summary.loc[fam, "p_net"].to_numpy(float), summary.loc[fam, "p_excess"].to_numpy(float)]
    q = bh(pv)
    k = int(fam.sum())
    summary["q_net"] = np.nan
    summary["q_excess"] = np.nan
    summary.loc[fam, "q_net"] = q[:k]
    summary.loc[fam, "q_excess"] = q[k:]
    summary["note"] = np.where(summary["entry"] == "open",
                               "SENSITIVITY (entry at open[t+1]); not in BH family; not used for the decision"
                               + np.where(summary["market"] == "^GSPC", "; ^GSPC opens mostly equal previous close -> uninformative", ""),
                               np.where(summary["kind"] == "index", "decision family; index, cost approximated", "decision family"))

    print("[3] info-only ^GSPC 1950-1999 incl. degenerate bars")
    info_rows = []
    if "^GSPC" in avail:
        gfull, ginfo = mr.market_frame("^GSPC", genuine_only=False)
        for f, x in mr.VARIANTS:
            r = mr.run_variant("^GSPC", gfull, f, x, "close", mr.B_AUX, tag="_1950-1999_incl_degenerate_INFO", require_valid=False)
            rr = r["row"]
            rr["note"] = ("INFORMATION ONLY - 1950-1961 bars have open=high=low=close, so the setup there is 'close below previous close', "
                          "not the pre-registered rule. Not used for any criterion; not in the BH family.")
            info_rows.append(rr)
    info = pd.DataFrame(info_rows)

    print("[4] decades / years")
    dec_rows, yr_rows = [], []
    for s in avail:
        df = frames[s]
        decs = sorted(set(df.index.year // 10 * 10))
        yrs = [y for y in (2008, 2020, 2022) if y in set(df.index.year)]
        for f, x in mr.VARIANTS:
            res = results[(s, f, x, "close")]
            dec_rows += mr.bucket_rows(res, "decade", decs)
            yr_rows += mr.bucket_rows(res, "year", yrs)
    decades = pd.DataFrame(dec_rows)
    years = pd.DataFrame(yr_rows)

    print("[5] roll-jump cross-check")
    for s in avail:
        if mr.MARKETS[s]["kind"] == "futures":
            dq["series"][s]["kept_F0X1_close_trades_touching_detected_jump_outside_window"] = mq.affected_by_unexcluded_jumps(
                results[(s, "F0", "X1", "close")]["trades"], dq["series"][s], s)

    print("[6] exploratory")
    e1 = []
    for s in ("ES=F", "NQ=F"):
        e1 += ex.intraday_timing(s)
    e2 = []
    for s in avail:
        e2 += ex.depth_split(s, frames[s], results[(s, "F0", "X1", "close")])
    e1 = pd.DataFrame(e1)
    e2 = pd.DataFrame(e2)

    print("[7] decision")
    dec = evaluate(summary, decades, missing)

    # ---------------- write outputs
    (OUT / "data_quality.json").write_text(json.dumps(rnd(dq), indent=1, default=str))
    summary.to_csv(OUT / "summary_variants.csv", index=False)
    decades.to_csv(OUT / "summary_decades.csv", index=False)
    years.to_csv(OUT / "summary_years.csv", index=False)
    info.to_csv(OUT / "summary_info_only.csv", index=False)
    e1.to_csv(OUT / "exploratory_intraday_timing.csv", index=False)
    e2.to_csv(OUT / "exploratory_break_depth.csv", index=False)
    tcols = ["market", "variant", "entry_mode", "date", "exit_date", "t", "exit_i", "entry", "exit", "gross_pts", "gross_pct",
             "cost_pts", "cost_pct", "net_pts", "net_pct", "mae_pts", "mae_pct", "mfe_pts", "mfe_pct", "bars_held"]
    trades = pd.concat([results[(s, f, x, "close")]["trades"][tcols] for s in avail for f, x in mr.VARIANTS], ignore_index=True)
    trades["date"] = trades["date"].dt.strftime("%Y-%m-%d")
    trades["exit_date"] = trades["exit_date"].dt.strftime("%Y-%m-%d")
    trades.to_csv(OUT / "trades_close_entry.csv", index=False)

    decision = {"test": "prereg/meanrev_v1.md (git af35ffb): close below previous-day low, long at close",
                "decision": dec["decision"], "validated": dec["validated"], "failed_criteria": dec["failed_criteria"],
                "decision_rule": dec["decision_rule"], "criteria": dec["criteria"],
                "data_periods_used": infos, "missing_markets": missing,
                "interpretations_and_deviations": mr.INTERPRETATIONS,
                "alpha": ALPHA, "bootstrap_B_decision_family": mr.B_MAIN, "baseline_days_per_trade": mr.K_BASE, "seed": SEED}
    (OUT / "decision.json").write_text(json.dumps(rnd(decision), indent=1, default=str))

    prim = summary[(summary["variant"] == "F0/X1")]
    facts = {
        "decision": dec["decision"], "failed_criteria": dec["failed_criteria"],
        "criteria_passed": {c["criterion"]: c["passed"] for c in dec["criteria"]},
        "criterion4_lenient_passed": dec["criteria"][3]["passed_lenient"],
        "primary_F0X1_close": {r["market"]: {k: r.get(k) for k in (
            "first_date", "last_date", "trades", "trades_roll_excluded", "win_rate", "win_rate_ci_lo", "win_rate_ci_hi", "avg_net_pct",
            "avg_net_ci_lo", "avg_net_ci_hi", "avg_net_pts", "avg_net_usd", "baseline_avg_net_pct", "excess_pct", "excess_ci_lo",
            "excess_ci_hi", "excess_gross_pct", "q_net", "q_excess", "profit_factor", "max_drawdown_pct", "exposure_pct",
            "ann_return_pct", "ann_vol_pct", "mae_pct_mean", "mae_pct_p05", "mae_pct_worst")}
            for _, r in prim[prim["entry"] == "close"].iterrows()},
        "open_entry_sensitivity_F0X1": {r["market"]: {k: r.get(k) for k in ("trades", "avg_net_pct", "avg_net_ci_lo", "avg_net_ci_hi",
                                                                            "excess_pct", "excess_ci_lo", "excess_ci_hi")}
                                        for _, r in prim[prim["entry"] == "open"].iterrows()},
        "bh_family": {"size": dec["criteria"][3]["numbers"]["family_size"],
                      "rows_q_lt_0.05_net": dec["criteria"][3]["numbers"]["family_rows_q_lt_0.05_net"],
                      "rows_q_lt_0.05_excess": dec["criteria"][3]["numbers"]["family_rows_q_lt_0.05_excess"],
                      "rows_q_lt_0.05_excess_positive": int(((summary["q_excess"] < ALPHA) & (summary["excess_pct"] > 0)).sum()),
                      "rows_q_lt_0.05_excess_negative": int(((summary["q_excess"] < ALPHA) & (summary["excess_pct"] < 0)).sum())},
        "all_variants_close": [{k: r.get(k) for k in ("market", "variant", "trades", "win_rate", "avg_net_pct", "excess_pct",
                                                      "excess_ci_lo", "excess_ci_hi", "q_excess")}
                               for _, r in summary[summary["entry"] == "close"].iterrows()],
        "decades_F0X1": decades[decades["variant"] == "F0/X1"][["market", "decade", "trades", "excess_pct", "excess_ci_lo", "excess_ci_hi"]].to_dict(orient="records"),
        "years_F0X1": years[years["variant"] == "F0/X1"][["market", "year", "trades", "avg_net_pct", "excess_pct"]].to_dict(orient="records"),
        "info_only_gspc_1950_1999_F0X1": (info[info["variant"] == "F0/X1"][["market", "trades", "avg_net_pct", "excess_pct", "excess_ci_lo", "excess_ci_hi"]].to_dict(orient="records") if len(info) else []),
        "exploratory_label": "EXPLORATORY - not used for the decision",
        "exploratory_intraday_timing": e1.to_dict(orient="records"),
        "exploratory_break_depth": e2.to_dict(orient="records"),
        "data_periods_used": infos,
        "data_quality_highlights": {s: {"genuine_ohlc_start": infos[s]["genuine_ohlc_start"],
                                        "degenerate_bars_inside_period": dq["series"][s]["degenerate_bars_inside_period_used"],
                                        "roll_jumps_detected_outside_pm3": (len(dq["series"][s]["roll_jump_diagnostic"]["detected_jumps_outside_pm3_window"])
                                                                            if "roll_jump_diagnostic" in dq["series"][s] else None),
                                        "kept_F0X1_trades_touching_such_jumps": (dq["series"][s].get("kept_F0X1_close_trades_touching_detected_jump_outside_window", {}).get("n_affected"))}
                                    for s in avail},
        "costs": {s: ({"round_trip_points": mr.cost_points_fut(s), "point_value": mr.MARKETS[s]["point_value"], "tick": mr.MARKETS[s]["tick"]}
                      if mr.MARKETS[s]["kind"] == "futures" else {"rule": "0.59 / ^GSPC close of entry day x 100 (%)", "label": "index, cost approximated"})
                  for s in mr.MARKETS},
        "interpretation_ids": [i["id"] + ": " + i["topic"] for i in mr.INTERPRETATIONS],
        "caveats": [
            {"topic": "index cost dominates absolute ^GSPC numbers",
             "avg_cost_pct_per_trade_GSPC_F0X1": (float(prim[(prim["market"] == "^GSPC") & (prim["entry"] == "close")]["avg_cost_pct"].iloc[0])
                                                  if "^GSPC" in avail else None),
             "avg_gross_pct_per_trade_GSPC_F0X1": (float(prim[(prim["market"] == "^GSPC") & (prim["entry"] == "close")]["avg_gross_pct"].iloc[0])
                                                   if "^GSPC" in avail else None),
             "excess_gross_pct_GSPC_F0X1": (float(prim[(prim["market"] == "^GSPC") & (prim["entry"] == "close")]["excess_gross_pct"].iloc[0])
                                            if "^GSPC" in avail else None),
             "note": "0.59 pt at 1960s-1990s S&P levels is a large % cost, so ^GSPC net returns, drawdown and annualised return are dominated "
                     "by the cost approximation; the excess over the equally-charged baseline (net and gross) is the informative number."},
            {"topic": "holdouts overlap the design period in calendar time",
             "note": "YM=F, RTY=F and ^GDAXI trade in 2002-2026, the same years as the design data; they are untouched markets but highly "
                     "correlated with ES/NQ, so they are not fully independent of the design sample. ^GSPC 1962-1999 is the only "
                     "time-disjoint holdout."},
            {"topic": "roll jumps outside the +/-3 day window",
             "note": "data_quality.json lists detected splice jumps outside the pre-registered window (e.g. holiday-shifted rolls); the number "
                     "of kept F0/X1 trades touching them is reported per futures market; the pre-registered rule was not changed."},
        ],
        "output_files": ["data_quality.json", "decision.json", "exploratory_break_depth.csv", "exploratory_intraday_timing.csv",
                         "facts.json", "run_info.json", "summary_decades.csv", "summary_info_only.csv", "summary_variants.csv",
                         "summary_years.csv", "trades_close_entry.csv"],
    }
    (OUT / "facts.json").write_text(json.dumps(rnd(facts), indent=1, default=str))
    run_info = {"run_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(), "runtime_s": round(time.time() - t0, 1),
                "python": sys.version.split()[0], "platform": platform.platform(), "pandas": pd.__version__,
                "numpy": np.__version__, "scipy": scipy.__version__, "seed": SEED, "raw_files": raw, "selftest": "src.meanrev_selftest: all passed before outputs were written",
                "entry_point": ".venv/Scripts/python -m src.meanrev_run (from backtest/)"}
    (OUT / "run_info.json").write_text(json.dumps(run_info, indent=1, default=str))
    print("decision:", dec["decision"], "failed:", dec["failed_criteria"], "runtime", round(time.time() - t0, 1), "s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
