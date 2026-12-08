"""Test 5 - Judas swing / Power of 3 (accumulation -> manipulation -> distribution).

Rule (mechanical)
-----------------
Session "midnight": bars 00:00-15:59 ET of a calendar day (O = open of the 00:00 bar = ICT
"midnight open", C = close of the last bar before 16:00). Session "rth" (5m only): 09:30-15:59.
Days need >= 95% of the expected bars. If the 00:00 bar is missing (Yahoo 5m futures usually lack
it), the open of the 00:05 bar is used as O (approximation). Day direction = sign(C - O); flat days dropped.
  opp_first : the extreme AGAINST the day's direction (the low on an up day, the high on a down day)
              is printed in an EARLIER bar than the extreme in the day's direction. Same bar -> no.
  judas     : opp_first AND the opposite excursion from the open (O-L on up days, H-O on down days)
              is >= 25% of the session range (threshold fixed a priori).
Baselines (null models built from each day's own bars, 400 simulations per day)
  permute  : the day's bars 1..T-1 are shuffled in time (bar 0, the session-open bar, stays first so
             the zero first-bar gap is preserved). Keeps the exact net move C-O (so the same day
             direction) and the same set of bar sizes; destroys any temporal pattern. Primary.
             (Round 1 shuffled bar 0 too, so the net move differed by one bar's open gap; fixed.)
  signflip : each bar is mirrored up/down with prob. 0.5 at its own time slot (keeps the intraday
             volatility profile; direction is re-derived per simulation).
Note: for ANY random walk that ends up, the low tends to come before the high, so the baselines are
well above 50%; comparing with 50% would wrongly look like a big edge.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import INTRADAY_SYMBOLS, SEED
from .data import STEP, hm, load
from .stats import bh, poisson_binomial_z, precision, verdict, wilson

N_SIM = 400
JUDAS_FRAC = 0.25


def _metrics(so, sc, sh, sl, O):
    """Vectorised metrics over axis -1 (bars). Returns (valid, opp_first, judas, opp_frac)."""
    C = sc[..., -1]
    H, L = sh.max(axis=-1), sl.min(axis=-1)
    ih, il = sh.argmax(axis=-1), sl.argmin(axis=-1)
    up = C > O
    dn = C < O
    rng_ = np.where(H - L > 0, H - L, np.nan)
    opp_first = np.where(up, il < ih, np.where(dn, ih < il, False))
    opp_exc = np.where(up, O - L, np.where(dn, H - O, np.nan))
    frac = opp_exc / rng_
    judas = opp_first & (frac >= JUDAS_FRAC)
    return (up | dn), opp_first, judas, frac


def _sim(o, h, l, c, mode, rng):
    T = len(o)
    pc = np.r_[o[0], c[:-1]]
    gap, body = o - pc, c - o
    upw, dnw = h - np.maximum(o, c), np.minimum(o, c) - l
    if mode == "permute":
        r = rng.random((N_SIM, T))
        r[:, 0] = -1.0  # keep bar 0 in place (same RNG draws as before; only bars 1..T-1 permute)
        idx = np.argsort(r, axis=1)
        g, b, u, d = gap[idx], body[idx], upw[idx], dnw[idx]
    else:
        s = rng.choice([-1.0, 1.0], size=(N_SIM, T))
        g, b = gap * s, body * s
        u, d = np.where(s > 0, upw, dnw), np.where(s > 0, dnw, upw)
    steps = g + b
    sc = o[0] + np.cumsum(steps, axis=1) - g[:, :1]  # first bar opens exactly at O
    so = sc - b
    sh = np.maximum(so, sc) + u
    sl = np.minimum(so, sc) - d
    return so, sc, sh, sl


def run_one(symbol: str, interval: str, session: str, rng) -> dict:
    df = load(symbol, interval)
    a, b = (hm("00:00"), hm("16:00")) if session == "midnight" else (hm("09:30"), hm("16:00"))
    expected = (b - a) // STEP[interval]
    wall_date = df.index.tz_localize(None).normalize()
    sub = df[(df["minute"] >= a) & (df["minute"] < b)].copy()
    sub["cal"] = wall_date[(df["minute"] >= a) & (df["minute"] < b)]
    obs = {"opp_first": [], "judas": [], "frac": []}
    null = {m: {"opp_first": [], "judas": []} for m in ("permute", "signflip")}
    for _, g in sub.groupby("cal"):
        # Yahoo 5m futures data is usually missing the 00:00 bar (see data_quality.json); the open of
        # the first bar at or before a + 1 interval (00:05) is used as the session open then.
        if len(g) < 0.95 * expected or g["minute"].iloc[0] > a + STEP[interval]:
            continue
        o, h, l, c = (g[x].to_numpy() for x in ("open", "high", "low", "close"))
        O = o[0]
        v, of, jd, fr = _metrics(o[None], c[None], h[None], l[None], O)
        if not v[0]:
            continue
        obs["opp_first"].append(bool(of[0])); obs["judas"].append(bool(jd[0])); obs["frac"].append(float(fr[0]))
        for mode in ("permute", "signflip"):
            so, sc, sh, sl = _sim(o, h, l, c, mode, rng)
            vv, of2, jd2, _ = _metrics(so, sc, sh, sl, O)
            null[mode]["opp_first"].append(of2[vv].mean())
            null[mode]["judas"].append(jd2[vv].mean())
    n = len(obs["opp_first"])
    rows = []
    for met in ("opp_first", "judas"):
        k = int(np.sum(obs[met]))
        lo, hi = wilson(k, n)
        rec = {"symbol": symbol, "interval": interval, "session": session, "metric": met, "days": n,
               "count": k, "observed": k / n if n else np.nan, "wilson_lo": lo, "wilson_hi": hi}
        for mode in ("permute", "signflip"):
            mu, z, p = poisson_binomial_z(k, null[mode][met])
            rec[f"baseline_{mode}"] = mu / n
            rec[f"z_{mode}"] = z
            rec[f"p_{mode}"] = p
        rec["precision_vs_permute"] = precision(lo, hi, rec["baseline_permute"], "rate")
        rec["verdict_vs_permute"] = verdict(lo, hi, rec["baseline_permute"])
        rec["verdict_vs_signflip"] = verdict(lo, hi, rec["baseline_signflip"])
        rec["naive_50pct_would_say"] = verdict(lo, hi, 0.5)
        rows.append(rec)
    return rows


def run() -> dict:
    rng = np.random.default_rng(SEED + 5)
    rows = []
    for sym in INTRADAY_SYMBOLS:
        rows += run_one(sym, "1h", "midnight", rng)
        rows += run_one(sym, "5m", "midnight", rng)
        rows += run_one(sym, "5m", "rth", rng)
    t = pd.DataFrame(rows)
    t["q_bh_permute"] = bh(t["p_permute"].to_numpy())
    t["verdict_vs_permute_bh"] = np.where((t["q_bh_permute"] < 0.05) & (t["verdict_vs_permute"] != "inconclusive"),
                                          t["verdict_vs_permute"], "inconclusive")
    return {"table": t}
