"""Test 6 - Optimal Trade Entry (0.62-0.79 retracement) vs other retracement bands.

Rule (mechanical, no lookahead)
-------------------------------
* Displacement leg: causal zigzag of fractal pivots (n = 3 bars each side; a pivot is usable only
  after its 3 confirming bars closed) with |leg| >= 2 x ATR14 (detect.zigzag_legs). Up-legs
  (low -> high) retrace down; down-legs mirror everything.
* Tracking starts on the first bar after the leg end pivot is confirmed. Retracement fraction f
  is measured from the leg end (0) toward the leg start (1).
* Bands [a, b]: 0.38-0.50, 0.50-0.62, 0.62-0.79 (OTE). For each band separately, a leg qualifies if
  price had not yet reached level a by the decision bar; "entry" = first later bar that trades to
  level a, provided the leg end was not exceeded first (that leg is then 'no entry').
  Search window: 200 bars.
* Outcomes after entry (200-bar horizon; entry bar can only fail; same-bar conflicts = fail):
    continuation : price returns to the leg end (f = 0) before reaching the leg start (f = 1).
    band_hold    : price returns to the leg end before trading beyond the band's deep edge b.
Baselines
---------
* random-walk analytic (gambler's ruin, continuous path, no drift):
    P(continuation | at a) = 1 - a ;  P(band_hold | at a) = (b - a) / b
* shuffled-bars empirical (primary): the identical pipeline (pivots, legs, ATR, bands, outcomes)
  run on 5 synthetic series made by randomly permuting each dataset's own bars in time
  (detect.bars_to_synthetic). This captures discretisation and the conservative same-bar rule.
The claim tested: retracements into the OTE band continue MORE often than the null predicts, and
more than the shallower bands do (excess over baseline).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import INTRADAY_SYMBOLS, SEED
from .detect import bars_to_synthetic, zigzag_legs
from .data import load
from .stats import apply_bh, binom_p, precision, verdict, wilson

BANDS = {"0.38-0.50": (0.38, 0.50), "0.50-0.62": (0.50, 0.62), "0.62-0.79 (OTE)": (0.62, 0.79)}
PIVOT_N = 3
MIN_ATR = 2.0
HORIZON = 200
N_SHUFFLE = 5


def _outcome(h, l, start, end_excl, d, goal, fail):
    """Up-leg (d=1): goal is above (high >= goal), fail below (low <= fail). Same bar -> fail."""
    for j in range(start, min(end_excl, len(h))):
        if d == 1:
            f, g = l[j] <= fail, h[j] >= goal
        else:
            f, g = h[j] >= fail, l[j] <= goal
        if f:
            return 0
        if g:
            return 1
    return -1


def evaluate(df: pd.DataFrame) -> list[dict]:
    h, l = df["high"].to_numpy(), df["low"].to_numpy()
    legs = zigzag_legs(df, PIVOT_N, MIN_ATR)
    out = []
    for lg in legs.itertuples(index=False):
        d, s_px, e_px, size = lg.dir, lg.start_price, lg.end_price, lg.size
        lvl = lambda f: e_px - d * f * size  # price at retracement fraction f  # noqa: E731
        dec = lg.conf + 1
        if dec >= len(h):
            continue
        # deepest retracement seen between the pivot and the decision bar
        seg = slice(lg.end_k + 1, dec)
        deepest = (e_px - l[seg].min()) / size if d == 1 else (h[seg].max() - e_px) / size
        deepest = max(deepest, 0.0) if lg.end_k + 1 < dec else 0.0
        for band, (a, b) in BANDS.items():
            rec = {"band": band, "dir": d, "end_k": lg.end_k}
            if deepest >= a:
                continue  # already traded to the band before we could know the leg existed
            entry = -1
            la = lvl(a)
            for j in range(dec, min(dec + HORIZON, len(h))):
                beyond_end = (h[j] > e_px) if d == 1 else (l[j] < e_px)
                touch = (l[j] <= la) if d == 1 else (h[j] >= la)
                if touch:
                    entry = j  # if both in one bar, treat as touch (order unknown; outcome then fails conservatively)
                    break
                if beyond_end:
                    break
            if entry < 0:
                rec["entered"] = False
                out.append(rec)
                continue
            rec["entered"] = True
            # entry bar can only fail
            fail_c, fail_b = lvl(1.0), lvl(b)
            if (d == 1 and l[entry] <= fail_c) or (d == -1 and h[entry] >= fail_c):
                cont = 0
            else:
                cont = _outcome(h, l, entry + 1, entry + 1 + HORIZON, d, e_px, fail_c)
            if (d == 1 and l[entry] <= fail_b) or (d == -1 and h[entry] >= fail_b):
                hold = 0
            else:
                hold = _outcome(h, l, entry + 1, entry + 1 + HORIZON, d, e_px, fail_b)
            rec.update({"continuation": cont, "band_hold": hold})
            out.append(rec)
    return out


def _summ(recs: list[dict]) -> dict:
    r = pd.DataFrame(recs)
    res = {}
    for band in BANDS:
        g = r[(r["band"] == band)] if len(r) else r
        e = g[g.get("entered", pd.Series(dtype=bool)) == True] if len(g) else g  # noqa: E712
        cont = e[e["continuation"].isin([0, 1])] if len(e) else e
        hold = e[e["band_hold"].isin([0, 1])] if len(e) else e
        res[band] = {"legs_eligible": int(len(g)), "entries": int(len(e)),
                     "cont_n": int(len(cont)), "cont_k": int((cont["continuation"] == 1).sum()) if len(cont) else 0,
                     "hold_n": int(len(hold)), "hold_k": int((hold["band_hold"] == 1).sum()) if len(hold) else 0}
    return res


def run_one(symbol: str, interval: str, rng) -> list[dict]:
    df = load(symbol, interval)
    real = _summ(evaluate(df))
    shuf = [_summ(evaluate(bars_to_synthetic(df, rng, "permute"))) for _ in range(N_SHUFFLE)]
    rows = []
    for band, (a, b) in BANDS.items():
        x = real[band]
        cont_rate = x["cont_k"] / x["cont_n"] if x["cont_n"] else np.nan
        hold_rate = x["hold_k"] / x["hold_n"] if x["hold_n"] else np.nan
        clo, chi = wilson(x["cont_k"], x["cont_n"])
        hlo, hhi = wilson(x["hold_k"], x["hold_n"])
        sc_k = sum(s[band]["cont_k"] for s in shuf); sc_n = sum(s[band]["cont_n"] for s in shuf)
        sh_k = sum(s[band]["hold_k"] for s in shuf); sh_n = sum(s[band]["hold_n"] for s in shuf)
        base_c = sc_k / sc_n if sc_n else np.nan
        base_h = sh_k / sh_n if sh_n else np.nan
        rows.append({"symbol": symbol, "interval": interval, "band": band,
                     "legs_eligible": x["legs_eligible"], "entries": x["entries"],
                     "continuation_n": x["cont_n"], "continuation_rate": cont_rate,
                     "cont_wilson_lo": clo, "cont_wilson_hi": chi,
                     "cont_baseline_rw": 1 - a, "cont_baseline_shuffled": base_c,
                     "cont_excess_vs_shuffled": cont_rate - base_c,
                     "cont_p_binom_vs_shuffled": binom_p(x["cont_k"], x["cont_n"], base_c),
                     "cont_precision": precision(clo, chi, base_c, "rate"),
                     "cont_verdict_vs_shuffled": verdict(clo, chi, base_c),
                     "band_hold_n": x["hold_n"], "band_hold_rate": hold_rate,
                     "hold_wilson_lo": hlo, "hold_wilson_hi": hhi,
                     "hold_baseline_rw": (b - a) / b, "hold_baseline_shuffled": base_h,
                     "hold_excess_vs_shuffled": hold_rate - base_h,
                     "hold_p_binom_vs_shuffled": binom_p(x["hold_k"], x["hold_n"], base_h),
                     "hold_precision": precision(hlo, hhi, base_h, "rate"),
                     "hold_verdict_vs_shuffled": verdict(hlo, hhi, base_h),
                     "shuffled_entries_total": int(sum(s[band]["entries"] for s in shuf))})
    return rows


def run() -> dict:
    rng = np.random.default_rng(SEED + 6)
    rows = []
    for sym in INTRADAY_SYMBOLS:
        for iv in ("5m", "15m", "1h"):
            rows += run_one(sym, iv, rng)
    # NOTE: the shuffled baseline is itself estimated (5 shuffles); the binomial test treats it as fixed.
    t = apply_bh(pd.DataFrame(rows), [("cont_p_binom_vs_shuffled", "cont_verdict_vs_shuffled"),
                                      ("hold_p_binom_vs_shuffled", "hold_verdict_vs_shuffled")])
    return {"table": t}
