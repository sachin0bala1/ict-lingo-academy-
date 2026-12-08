"""Generate backtest/REPORT.md from the regenerated outputs (no hand-typed statistics).

Run from backtest/ AFTER `python -m src.run_all`:

    .venv/Scripts/python -m src.make_report

Every number in REPORT.md is read from results/*.csv, results/report_facts.json,
results/verdict_tallies.json, results/run_info.json or data/raw/manifest.json at generation time.
The narrative text contains only rule parameters (fixed in src/*.py) and qualitative statements.
"""

from __future__ import annotations

import ast
import json
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "results"
OUT = ROOT / "REPORT.md"


def _load_json(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


def _fmt(v, nd=4):
    if isinstance(v, float):
        if pd.isna(v):
            return ""
        return f"{v:.{nd}f}"
    return str(v)


def _ci(lo, hi, nd=4):
    return f"[{_fmt(lo, nd)}, {_fmt(hi, nd)}]"


def _ci_str(s, nd=4):
    """CI stored in the CSV as a list literal, e.g. '[0.07, 0.45]'."""
    lo, hi = ast.literal_eval(str(s))
    return _ci(float(lo), float(hi), nd)


def _px(v):
    """Price-like value: enough decimals for FX (e.g. 0.000065) and futures alike."""
    return f"{v:.6f}".rstrip("0").rstrip(".") if abs(v) < 1 else f"{v:.4f}"


def table(df: pd.DataFrame, cols: dict[str, callable]) -> str:
    head = "| " + " | ".join(cols) + " |"
    sep = "|" + "---|" * len(cols)
    rows = [
        "| " + " | ".join(fn(r) for fn in cols.values()) + " |" for _, r in df.iterrows()
    ]
    return "\n".join([head, sep, *rows])


def manifest_section() -> str:
    man = _load_json(ROOT / "data" / "raw" / "manifest.json")
    files = man.get("files", man) if isinstance(man, dict) else man
    if isinstance(files, dict):
        files = list(files.values())
    lines = ["| file | symbol | interval | first bar (UTC) | last bar (UTC) | rows |", "|---|---|---|---|---|---|"]
    for f in files:
        lines.append(
            f"| {f.get('file', f.get('path', ''))} | {f.get('symbol', '')} | {f.get('interval', '')} | "
            f"{f.get('first_bar_utc', f.get('first_bar', ''))} | {f.get('last_bar_utc', f.get('last_bar', ''))} | "
            f"{f.get('rows', f.get('row_count', ''))} |"
        )
    return "\n".join(lines)


def main() -> None:
    facts = _load_json(RES / "report_facts.json")
    tallies = _load_json(RES / "verdict_tallies.json")
    run = _load_json(RES / "run_info.json")

    kz = pd.read_csv(RES / "01_killzones.csv")
    fvg = pd.read_csv(RES / "02_fvg.csv")
    swd = pd.read_csv(RES / "03_sweeps_daily.csv")
    swi = pd.read_csv(RES / "03_sweeps_intraday.csv")
    sb = pd.read_csv(RES / "04_silver_bullet.csv")
    jd = pd.read_csv(RES / "05_judas.csv")
    ote = pd.read_csv(RES / "06_ote.csv")

    futs = ["ES=F", "NQ=F"]

    # ---- headline selections (ES/NQ only; EURUSD reported separately) ----
    kz_h = kz[(kz.interval == "1h") & (kz.day_window == "full_day") & (kz.extreme == "either") & kz.symbol.isin(futs)]
    fvg_f = fvg[fvg.symbol.isin(futs)]
    swd_h = swd[(swd.period == "all") & swd.symbol.isin(futs)]
    swi_f = swi[swi.symbol.isin(futs)]
    sb_p = sb[(sb.primary == True) & sb.symbol.isin(futs)]  # noqa: E712
    jd_f = jd[jd.symbol.isin(futs)]
    ote_f = ote[ote.symbol.isin(futs)]
    eur_fvg = fvg[fvg.symbol == "EURUSD=X"]

    sbw = facts["silver_bullet_exercise_windows"]
    cats = facts["exercise_candidates_by_category"]
    thr = facts["meaningful_effect_thresholds_post_hoc"]

    # ---- guard the qualitative headline claims: fail loudly if the data no longer supports them ----
    es_nq_bh = pd.concat([
        kz[kz.symbol.isin(futs)].verdict_vs_mc_bh,
        fvg_f.touch_verdict_bh, fvg_f.hold_verdict_bh, fvg_f.hold_big_gap_verdict_bh,
        swd[swd.symbol.isin(futs)].verdict_bh, swi_f.verdict_bh,
        jd_f.verdict_vs_permute_bh,
        ote_f.cont_verdict_vs_shuffled_bh, ote_f.hold_verdict_vs_shuffled_bh,
    ])
    assert (es_nq_bh == "inconclusive").all(), "headline 'all ES/NQ non-Silver-Bullet rows inconclusive after BH' no longer holds"
    es_sb = sb_p[(sb_p.symbol == "ES=F")]
    assert (es_sb.verdict_vs_same_dir_random_entry_bh == "not_supported").all() and (es_sb.diff_vs_same_dir < 0).all(), \
        "headline 'ES Silver Bullet worse than random entries' no longer holds"
    assert (eur_fvg.hold_verdict_bh == "supported").any(), "EURUSD section assumes supported FVG hold rows"

    # ---- derived descriptive values (computed, not typed) ----
    man = _load_json(ROOT / "data" / "raw" / "manifest.json")
    es1h = next(f for f in man["files"] if f["symbol"] == "ES=F" and f["interval"] == "1h")
    years_1h = (pd.Timestamp(es1h["last_bar"]) - pd.Timestamp(es1h["first_bar"])).days / 365.25
    n_sb_primary_fill = int((sb.fill_model == "touch_unrounded").sum())
    sb_pool = pd.read_csv(RES / "04_silver_bullet_trades.csv")
    sb_pool = sb_pool[(sb_pool.fill_model == "touch_unrounded") & (sb_pool.entry_mode == "CE")
                      & (sb_pool.exit_mode.astype(str) == "12:00") & (sb_pool.filled == True)  # noqa: E712
                      & sb_pool.symbol.isin(futs)]
    kz_ut = kz[kz.verdict_vs_uniform_time != "inconclusive"]
    kz_ut_sup = sorted(kz_ut[kz_ut.verdict_vs_uniform_time == "supported"].killzone.unique())
    kz_ut_not = sorted(kz_ut[kz_ut.verdict_vs_uniform_time == "not_supported"].killzone.unique())
    kz_mc_nonincl_syms = sorted(kz[kz.verdict_vs_mc != "inconclusive"].symbol.unique())
    kz_5m_only = sorted(set(kz[kz.interval != "1h"].killzone) - set(kz[kz.interval == "1h"].killzone))

    # 1h PDH/PDL sweep events 1-4 calendar days after a quarterly 3rd Friday (roll-contaminated)
    ev = pd.read_csv(RES / "03_sweeps_intraday_events.csv")
    ev = ev[ev.symbol.isin(futs) & (ev.levels == "PDH/PDL")].copy()

    def _after_roll(d):
        for back in range(1, 5):
            f = d - pd.Timedelta(days=back)
            if f.month in (3, 6, 9, 12) and f.weekday() == 4 and 15 <= f.day <= 21:
                return True
        return False

    ev["roll"] = pd.to_datetime(ev.tday).map(_after_roll)
    roll_counts = ev[ev.roll].groupby(["symbol", "type"]).size()
    roll_lo, roll_hi = (int(roll_counts.min()), int(roll_counts.max())) if len(roll_counts) else (0, 0)

    md = []
    w = md.append
    w("# ICT Lingo — Real-Data Backtest Report")
    w("")
    w(f"_Generated by `python -m src.make_report` from the outputs of `python -m src.run_all` "
      f"(run at {run['generated_at_utc']} UTC, seed {run['seed']}, pandas {run['pandas']}, numpy {run['numpy']}, scipy {run['scipy']}). "
      f"Every statistic below is read at generation time from `results/` or `data/raw/manifest.json`; the only hand-written values are rule parameters "
      f"defined in `src/*.py` and verifier measurements explicitly quoted as such (§9). "
      f"Values are rounded to 4 decimals; full precision is in the CSVs._")
    w("")
    w("## 1. Bottom line")
    w("")
    w("- **No ICT setup tested here shows a measurable edge on ES or NQ futures** once it is compared with a fair null model "
      "(volatility-matched, shuffled-bar, sign-flip or random-entry baselines). After a Benjamini–Hochberg correction for testing many rows, "
      "every killzone, FVG, sweep, Judas/PO3 and OTE row on ES/NQ is `inconclusive`.")
    w("- Several popular ICT \"facts\" look like big edges only against a naive baseline: killzones against uniform time (§4) and the PO3 'low before high on up days' pattern against 50% (§8a). "
      "Fair null models produce the same numbers. FVG midpoints are revisited very often too, but so are random levels at the same distance (§5). Teaching them as evidence of institutional behaviour would be misleading.")
    w("- **Silver Bullet on ES did worse than random entries** with the same direction, stop and target in this sample, after costs. The sample is small "
      "(Yahoo serves only ~60 days of 5-minute data), so this rules out a large edge in this window, not a small one.")
    w("- 'Inconclusive' does **not** mean 'proven useless': many rows are `underpowered` (their confidence interval is too wide to exclude an "
      f"economically meaningful edge, defined post hoc as ±{thr['rate']} on hit rates, ±{thr['R']}R per trade, ±{thr['pct']} percentage points of next-day return). "
      "Rows labelled `excludes_meaningful_edge` are the strongest negative evidence.")
    w("- EURUSD FVG rows that came out `supported` are not used: on 5m they are **likely a data-grid artifact** of Yahoo's EURUSD=X quotes; on 15m/1h they are "
      "**unexplained on coarse indicative quotes** (see §9). The app's evidence base is ES/NQ only.")
    w("")
    w("## 2. Data")
    w("")
    w("Source: Yahoo Finance via `yfinance` (continuous front-month futures `ES=F`, `NQ=F`; spot `EURUSD=X`). Raw files are kept locally "
      "(not committed, licence unverified); `data/raw/manifest.json` records their sha256, which `run_all` re-verifies on every run.")
    w("")
    w(manifest_section())
    w("")
    ok = all(f["sha256_ok"] for f in run["raw_files_verified"])
    w(f"All raw-file hashes verified on the last run: **{ok}** ({len(run['raw_files_verified'])} files).")
    w("")
    w("Known data issues (details in `results/data_quality.json`):")
    w("- Intraday history is short: Yahoo serves ~60 days for 5m/15m and ~730 days for 1h (`results/yfinance_limits.json`).")
    seen = set()
    for key, c in facts["cleaning"].items():
        for r0 in c.get("stale_open_repairs", []):
            sym = key.split(":")[0]
            if (sym, r0["bar_et"]) in seen:
                continue
            seen.add((sym, r0["bar_et"]))
            w(f"- Stale-open print on {sym}: bar {r0['bar_et']} opened at {r0['bad_open']} (previous close {r0['prev_close']}); "
              "repaired by a narrow logged rule. Raw Yahoo CSVs exported into the app contain this bad bar.")
    w("- Continuous futures are spliced without back-adjustment, so quarterly rolls create price jumps; daily sweep tests exclude ±3 days around the 3rd Friday.")
    w("- Yahoo's EURUSD=X daily *close* is not an end-of-day close; EURUSD daily bars are rebuilt from 1h data. "
      "A diagnostic run on the raw daily bars (not a result) is kept in `report_facts.json` to show the artifact.")
    w("- All timestamps are converted to America/New_York (DST-aware). Futures trading day = 18:00 ET → 17:00 ET; FX day = 17:00 → 17:00 ET.")
    w("")
    w("## 3. Method (shared by all tests)")
    w("")
    w("- **No lookahead:** a bar is usable only after it closes; pivots only after their confirming bars; a self-test re-runs detectors on truncated data and checks identical events (`python -m src.selftest`).")
    w("- **Costs:** futures pay round-trip commission plus 1 tick slippage per side; EURUSD is charged an assumed 1 pip round trip (no commission, 5 ticks per side). All costs are charged in R (`src/config.py`).")
    w("- **Baselines:** each test has a matched null model (described per test). Proportions use Wilson 95% intervals; trade and return metrics use (cluster) bootstrap intervals.")
    w("- **Multiple testing:** Benjamini–Hochberg q-values per test family; `*_bh` verdicts are the headline.")
    w("- **Honest caveat:** there was no pre-registration. Several conventions (8×ATR stale-open rule, FVG 2×cost filter, Silver Bullet tick sensitivity, Judas bar-0 fix, meaningful-effect thresholds) were added after seeing first-run outputs; none of them were tuned to improve results.")
    w("")
    w("## 4. Killzones — are daily highs/lows concentrated in ICT killzones?")
    w("")
    w("**Rule:** for each complete trading day, find the bar that prints the day high and the day low; a killzone contains it if that bar opens inside the window (ET). "
      "**Primary baseline:** sign-flip Monte Carlo (400 synthetic days per real day from that day's own bars, each bar mirrored up/down at random) — keeps the intraday volatility profile. "
      "Uniform-time and range-share baselines are shown for comparison.")
    w("")
    w(f"Headline rows (1h bars, {years_1h:.1f} years, ES/NQ, day high **or** low inside the killzone; only whole-hour killzones can be tested on 1h bars):")
    w("")
    w(table(kz_h, {
        "symbol": lambda r: r.symbol, "killzone": lambda r: r.killzone, "days": lambda r: str(r.days),
        "observed": lambda r: _fmt(r.observed_frac), "Wilson 95%": lambda r: _ci(r.wilson_lo, r.wilson_hi),
        "uniform-time": lambda r: _fmt(r.baseline_uniform_time), "MC baseline": lambda r: _fmt(r.baseline_signflip_mc),
        "BH q": lambda r: _fmt(r.q_bh_vs_mc), "verdict (BH)": lambda r: r.verdict_vs_mc_bh, "precision": lambda r: r.precision_vs_mc,
    }))
    w("")
    t = tallies
    w(f"All {len(kz)} killzone rows vs the MC null, before BH: {json.dumps(t['1_killzones_vs_mc'])}; after BH: {json.dumps(t['1_killzones_vs_mc_BH'])}. "
      f"Against the naive uniform-time baseline the same rows give {json.dumps(t['1_killzones_vs_uniform_time'])}: rows 'supported' against uniform time are in "
      f"{', '.join(kz_ut_sup)}; rows 'not_supported' are in {', '.join(kz_ut_not)}. The volatility-preserving MC null reproduces both patterns, "
      f"so they reflect when the market is busy, not a killzone effect. The per-row MC verdicts that are not inconclusive come only from {', '.join(kz_mc_nonincl_syms)}, and none survive BH. "
      f"Killzones that need 5m/15m bars ({', '.join(kz_5m_only)}; ~60 days of data) are in `01_killzones.csv`; all are inconclusive after BH.")
    w("")
    w("## 5. Fair Value Gaps — do FVG midpoints (CE) get revisited, and do they hold?")
    w("")
    w("**Rule:** 3-candle FVG detected at the close of its third bar. *Touch* = price trades through the 50% CE within 20 bars. "
      "*Hold* (given a touch) = within 50 bars, price reaches +1R toward the FVG direction before any bar closes beyond the far edge (same-bar conflict counts as failure); "
      "holds unresolved after 50 bars are excluded from 'hold n'. "
      "**Baseline:** for each FVG, 10 random bars from the same ET hour get a pseudo-level at the same ATR-scaled distance with the same zone size; identical rules; paired difference with day-cluster bootstrap CI.")
    w("")
    w(table(fvg_f, {
        "symbol": lambda r: r.symbol, "interval": lambda r: r.interval, "FVGs": lambda r: str(r.fvg_events),
        "touch rate": lambda r: _fmt(r.touch_rate), "random-level": lambda r: _fmt(r.touch_baseline),
        "diff 95% CI": lambda r: _ci(r.touch_diff_ci_lo, r.touch_diff_ci_hi), "touch (BH)": lambda r: r.touch_verdict_bh,
        "hold n": lambda r: str(r.hold_resolved_n), "hold rate": lambda r: _fmt(r.hold_rate), "random-level ": lambda r: _fmt(r.hold_baseline),
        "diff 95% CI ": lambda r: _ci(r.hold_diff_ci_lo, r.hold_diff_ci_hi), "hold (BH)": lambda r: r.hold_verdict_bh,
    }))
    w("")
    w("Reading: FVG midpoints are revisited very often — but random levels at the same distance are revisited just as often. "
      "The high touch rate is geometry, not institutional memory.")
    w("")
    w("Gap size versus trading cost (when the half-gap, CE to edge, is smaller than the round-trip cost, a CE entry cannot profitably target the gap edge):")
    w("")
    w(table(fvg, {
        "symbol": lambda r: r.symbol, "interval": lambda r: r.interval, "median half-gap (price units)": lambda r: _px(r.median_half_gap_points),
        "round-trip cost (price units)": lambda r: _px(r.round_trip_cost_points),
        "half-gap / cost": lambda r: _fmt(r.median_half_gap_points / r.round_trip_cost_points),
        "share ≤ cost": lambda r: _fmt(r.share_half_gap_below_cost),
    }))
    w("")
    w("## 6. Liquidity sweeps — does a sweep-and-reject of the previous day's high/low lead to reversal?")
    w("")
    w("### 6a. Daily bars (Yahoo daily, since 2000)")
    w("")
    w("**Rule:** `sweep_high_reject` = high > PDH and close ≤ PDH (ICT expects bearish next); `break_high` = close > PDH; mirrored for lows. "
      "Outcome = next-day close-to-close return vs the unconditional next-day return.")
    w("")
    w(table(swd_h, {
        "symbol": lambda r: r.symbol, "event": lambda r: r.event, "n": lambda r: str(r.n),
        "mean next-day ret %": lambda r: _fmt(r.mean_next_ret_pct), "bootstrap 95% CI": lambda r: _ci(r.ci_lo, r.ci_hi),
        "all-days mean %": lambda r: _fmt(r.base_mean_next_ret_pct), "hypothesis": lambda r: str(r.hypothesis),
        "BH q": lambda r: _fmt(r.q_bh_verdict), "verdict (BH)": lambda r: r.verdict_bh, "precision": lambda r: r.precision,
    }))
    w("")
    w("### 6b. Intraday 1h trades (PDH/PDL, Asian and London ranges)")
    w("")
    w("**Rule:** first 1h bar in the window that trades beyond an untouched level; close back inside → trade the reversal (`reject`); close beyond → trade the continuation (`break`). "
      "Entry at that bar's close, stop 1 tick beyond its opposite extreme, target +1R, else exit 16:00 ET, net of costs. "
      "**Baseline:** 20 random bars from the same ET hour, random direction, same risk in points.")
    w("")
    w(table(swi_f, {
        "symbol": lambda r: r.symbol, "levels": lambda r: r.levels, "type": lambda r: r.type, "n": lambda r: str(r.n),
        "avg R net": lambda r: _fmt(r.avg_R_net), "baseline R": lambda r: _fmt(r.baseline_avg_R_net),
        "diff 95% CI": lambda r: _ci(r.diff_ci_lo, r.diff_ci_hi), "verdict (BH)": lambda r: r.verdict_bh, "precision": lambda r: r.precision,
    }))
    amb = facts["sweeps_intraday_ambiguous_share_range"]
    w("")
    w(f"Absolute R values are pushed down by the conservative 'stop first' rule when target and stop fall in the same bar "
      f"(ambiguous share for ES reject trades {amb['ES=F:reject']['min']}–{amb['ES=F:reject']['max']}); only the comparison with the matched baseline should be read. "
      f"Known limitation: unlike the daily test, the 1h test does not yet exclude sessions just after a quarterly roll; only PDH/PDL rows are affected "
      f"({roll_lo}–{roll_hi} events per ES/NQ PDH/PDL row fall 1–4 days after a quarterly 3rd Friday), and all of those rows are inconclusive.")
    w("")
    w("## 7. Silver Bullet (10:00–11:00 ET, 5-minute bars)")
    w("")
    w("**Rule (fixed before results):** draw on liquidity = the untaken previous-day high/low at 10:00 ET (nearer one if both untaken, no trade if both taken). "
      "Setup = first FVG in that direction formed 10:00–10:55. Entry = limit at the CE (primary) or near edge (variant); stop 1 tick beyond the FVG's first candle; target 2R; "
      "exit at 12:00 (primary) or 11:00 (variant). Costs included. "
      "**Baseline:** 200 random market entries per trade on the same day, same direction, same risk in points, same target and exit.")
    w("")
    w("Primary rows (CE entry, touch fill):")
    w("")
    w(table(sb_p, {
        "symbol": lambda r: r.symbol, "exit": lambda r: str(r.exit_mode), "trades": lambda r: str(r.trades),
        "win rate": lambda r: _fmt(r.win_rate), "Wilson 95%": lambda r: _ci_str(r.win_rate_ci95),
        "avg R net": lambda r: _fmt(r.avg_R), "bootstrap 95%": lambda r: _ci_str(r.avg_R_ci95_bootstrap),
        "PF": lambda r: _fmt(r.profit_factor), "max DD (R)": lambda r: _fmt(r.max_drawdown_R),
        "random same-dir R": lambda r: _fmt(r.baseline_same_dir_avg_R_net),
        "diff 95% CI": lambda r: _ci(r.diff_same_ci_lo, r.diff_same_ci_hi),
        "vs random (BH)": lambda r: r.verdict_vs_same_dir_random_entry_bh, "expectancy>0 (BH)": lambda r: r.verdict_expectancy_gt_0_bh,
    }))
    w("")
    w(f"Verdict tallies over all {n_sb_primary_fill} primary-fill rows (ES, NQ, EURUSD × entry × exit): vs random entry after BH {json.dumps(tallies['4_silver_bullet_vs_random_entry_BH'])}; "
      f"expectancy > 0 after BH {json.dumps(tallies['4_silver_bullet_expectancy_gt_0_BH'])}. "
      "A fill-model sensitivity (limit only fills when price trades *through* it, tick-rounded prices) is in `04_silver_bullet.csv` (`fill_model = tick_tradethrough`). "
      "Caveat: the strategy enters with a limit order on a touch while the baseline enters at market, so part of the shortfall may be adverse selection of limit fills "
      "rather than the setup itself; a random-limit baseline is a planned follow-up.")
    w("")
    w(f"The {sbw['n']} Silver Bullet exercise windows exported for the app contain {sbw['winners_R_net_gt_0']} winners and {sbw['losers_R_net_lt_0']} losers "
      f"(selected outcome-blind, not filtered for winners; for comparison, {int((sb_pool.R_net > 0).sum())} of the {len(sb_pool)} ES/NQ primary trades were winners).")
    w("")
    w("## 8. Judas swing / Power of 3 and OTE")
    w("")
    w("### 8a. Judas swing / PO3")
    w("")
    w("**Rule:** session `midnight` = 00:00 ET 'midnight open' to 16:00 (5m futures usually lack the 00:00 bar, so the 00:05 open is used); session `rth` (5m only) = 09:30–16:00. `opp_first` = the extreme against the day's direction prints before the extreme in its direction; "
      "`judas` = opp_first and that opposite excursion is ≥ 25% of the session range. "
      "**Primary baseline:** the day's own bars shuffled in time (keeps the exact net move and bar sizes, removes timing).")
    w("")
    w(table(jd_f, {
        "symbol": lambda r: r.symbol, "interval": lambda r: r.interval, "session": lambda r: r.session, "metric": lambda r: r.metric,
        "days": lambda r: str(r.days), "observed": lambda r: _fmt(r.observed), "Wilson 95%": lambda r: _ci(r.wilson_lo, r.wilson_hi),
        "shuffled baseline": lambda r: _fmt(r.baseline_permute), "naive-50% would say": lambda r: str(r.naive_50pct_would_say),
        "verdict (BH)": lambda r: r.verdict_vs_permute_bh, "precision": lambda r: r.precision_vs_permute,
    }))
    w("")
    w("Reading: on up days the low usually prints before the high — but that is true of almost any random path that ends higher. "
      "Against 50% it looks like a huge PO3 edge; against shuffled bars it disappears.")
    w("")
    w("### 8b. OTE (0.62–0.79 retracement) vs other bands")
    w("")
    w("**Rule:** displacement leg = causal zigzag leg ≥ 2×ATR14. Entry when price first retraces to the band's shallow edge; "
      "*continuation* = price returns to the leg end before the leg start. **Primary baseline:** identical pipeline on shuffled bars; random-walk analytic shown too.")
    w("")
    w(table(ote_f, {
        "symbol": lambda r: r.symbol, "interval": lambda r: r.interval, "band": lambda r: r.band, "entries": lambda r: str(r.entries), "resolved": lambda r: str(r.continuation_n),
        "continuation": lambda r: _fmt(r.continuation_rate), "Wilson 95%": lambda r: _ci(r.cont_wilson_lo, r.cont_wilson_hi),
        "shuffled": lambda r: _fmt(r.cont_baseline_shuffled), "random walk": lambda r: _fmt(r.cont_baseline_rw),
        "verdict (BH)": lambda r: r.cont_verdict_vs_shuffled_bh, "precision": lambda r: r.cont_precision,
    }))
    w("")
    w("## 9. EURUSD — why its 'supported' rows are not used")
    w("")
    w("EURUSD FVG *hold* rows came out `supported` after BH:")
    w("")
    w(table(eur_fvg, {
        "interval": lambda r: r.interval, "hold n": lambda r: str(r.hold_resolved_n), "hold rate": lambda r: _fmt(r.hold_rate),
        "random-level": lambda r: _fmt(r.hold_baseline), "diff 95% CI": lambda r: _ci(r.hold_diff_ci_lo, r.hold_diff_ci_hi),
        "BH q": lambda r: _fmt(r.q_bh_hold_verdict), "verdict (BH)": lambda r: r.hold_verdict_bh,
        "gaps > 2×cost: n": lambda r: str(r.hold_big_gap_n), "diff 95% CI ": lambda r: _ci(r.hold_big_gap_diff_ci_lo, r.hold_big_gap_diff_ci_hi),
        "BH q ": lambda r: _fmt(r.q_bh_hold_big_gap_verdict), "verdict (BH) ": lambda r: r.hold_big_gap_verdict_bh,
    }))
    w("")
    w("The second independent verification found that every Yahoo EURUSD=X intraday price is the inverse of a USD/EUR quote rounded to 4 decimals, "
      "so prices sit on a coarse, uneven grid (verifier's measurement: more than ten times the tick size assumed in `src/config.py`); the measurements are recorded in `docs/ledger/phase1_backtest_reviews.json` (round 2) and are not yet part of the automated outputs. "
      "The verifier found that on 5-minute bars many candles are only a few grid steps wide and the apparent edge sits almost entirely in the smallest gaps (5m also loses its verdict under the 2×cost filter above), while the random-level baseline is placed on a continuous scale. "
      "Conclusion: EURUSD 5m = **likely data-grid artifact**; EURUSD 15m/1h = **unexplained on coarse indicative quotes, not teachable**. "
      "The app's evidence cards use ES/NQ only until EURUSD is retested on tick-accurate data with a grid-matched baseline.")
    w("")
    w("## 10. What the app may and may not say")
    w("")
    w("- ✅ Teach ICT terms (liquidity, FVG, OTE, killzones, PO3, Silver Bullet) as a **vocabulary and set of conventions** for reading charts.")
    w("- ✅ Show these results on 'Does it really work?' cards, with sample sizes, confidence intervals and the baseline — generated from these files, never retyped.")
    w("- ✅ Teach the null-model lesson itself: a high hit rate means nothing without a fair baseline.")
    w("- ❌ Do not claim any of these setups is a proven edge, that killzones 'filter out false signals', or that sweeps 'predict reversals'.")
    w("- ❌ Do not use EURUSD results as evidence.")
    w("")
    w("## 11. Exercise candidates")
    w("")
    w(f"`results/exercise_candidates/` holds {run['exercise_candidates']} real candle windows (by category: {json.dumps(cats)}), each with ET timestamps, OHLCV, "
      "the mechanically detected annotation, and a separate `reveal_candles` block so the outcome is not visible in the question. "
      "Selection is deterministic and outcome-blind. Publishing them on a public site is pending a data-licence decision.")
    w("")
    w("## 12. Reproduce")
    w("")
    w("```bash")
    w("cd backtest")
    w("py -3.12 -m venv .venv && .venv/Scripts/pip install -r requirements.lock.txt")
    w(".venv/Scripts/python -m src.download     # only step that uses the network; re-download changes the data window")
    w(".venv/Scripts/python -m src.run_all      # regenerates every result from data/raw (verifies sha256)")
    w(".venv/Scripts/python -m src.selftest     # no-lookahead, timezone, OHLC-consistency and null-model checks")
    w(".venv/Scripts/python -m src.make_report  # regenerates this file")
    w("```")
    w("")
    w(f"Last run: {run['runtime_seconds']} s on {run['platform']}, Python {run['python'].split()[0]}.")
    w("")
    w("## 13. Verification history")
    w("")
    w("- **Round 1 (independent validator):** re-ran everything byte-identically and hand-checked trades from raw bars; found a miscounted figure, an untraceable number, a mis-reported verdict, overstated 'no edge' wording and several minors. All fixed (BH correction, precision labels, `report_facts.json`, OHLC-consistent repairs, Judas null fix, fill-model sensitivity, exercise-leak fix).")
    w("- **Round 2:** numbers reproduced; found the EURUSD price-grid artifact (§9), roll days not excluded in the 1h sweep test, and verdict/p-value test mismatches near the boundary (no BH verdict affected). ")
    w("- **Round 3:** every checked table value matched the outputs and the guarded headline claims held; its wording and display findings were fixed in this generator.")
    w("")
    w("**Open items (not yet fixed in the pipeline):** the EURUSD price-grid diagnostic is not in the automated outputs; the 1h sweep test does not exclude post-roll sessions; "
      "per-row verdicts for OTE/killzones use a Wilson CI while BH uses an exact test, so they can disagree at the boundary (no BH verdict affected); "
      "the Silver Bullet baseline uses market rather than limit entries. These are tracked in `docs/ledger/issues.json`.")
    w("")

    OUT.write_text("\n".join(md), encoding="utf-8", newline="\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
