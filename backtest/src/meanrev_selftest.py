"""Self-tests of the mean-reversion test v1:  .venv/Scripts/python -m src.meanrev_selftest   (from backtest/)

1. No lookahead: setup mask and F200 filter computed on data truncated at bar t equal the full-data values up to t;
   changing every bar after t changes nothing up to t.
2. SMA200 is causal: equals the mean of close[t-199..t]; NaN before 200 bars.
3. No overlapping trades: every simulated trade starts strictly after the previous trade's exit bar (all variants,
   real ES and DAX data), and every setup that was skipped fell inside (or on the exit day of) an open trade.
4. Costs: ES 0.59 pt (= config.cost_points), NQ 0.725, YM 2.9, RTY 0.29 pt; net = gross - cost for every trade;
   index cost = 0.59 / ^GSPC close x 100.
5. Roll exclusion on a known roll: quarterly expiry Friday 2020-03-20 (window 2020-03-17..2020-03-23) by
   construction, and on real ES data: no kept trade touches any window, the detected 2020-03 ES splice jump lies
   inside the window, and every simulated trade covering it was excluded.
6. Baseline holding rule identical: an independent naive re-implementation of X1/X3/X5/XH reproduces the exit
   bar, exit price and net return of random baseline trades AND signal trades; F200 baseline days are above SMA200;
   no baseline day is roll-contaminated.
7. XH semantics on a hand-built series; equity curve compounds to the product of trade returns; determinism.
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from . import meanrev as mr
from . import meanrev_quality as mq
from .config import cost_points


def _frame(symbol):
    return mr.market_frame(symbol)[0]


def test_no_lookahead():
    df = _frame("ES=F")
    h, l, c = (df[x].to_numpy(float) for x in ("high", "low", "close"))
    full_s = mr.setup_mask(h, l, c)
    full_f = mr.filter_mask(c, "F200")
    rng = np.random.default_rng(1)
    for t in (5, 199, 200, 1500, 4000, len(c) - 2):
        s = mr.setup_mask(h[: t + 1], l[: t + 1], c[: t + 1])
        f = mr.filter_mask(c[: t + 1], "F200")
        assert (s == full_s[: t + 1]).all() and (f == full_f[: t + 1]).all(), t
        # scramble the future: nothing up to t may change
        h2, l2, c2 = h.copy(), l.copy(), c.copy()
        k = len(c) - t - 1
        c2[t + 1:] = c[t + 1:] * rng.uniform(0.5, 1.5, k)
        l2[t + 1:] = np.minimum(l[t + 1:] * 0.9, c2[t + 1:])
        h2[t + 1:] = np.maximum(h[t + 1:] * 1.1, c2[t + 1:])
        assert (mr.setup_mask(h2, l2, c2)[: t + 1] == full_s[: t + 1]).all()
        assert (mr.filter_mask(c2, "F200")[: t + 1] == full_f[: t + 1]).all()


def test_sma_causal():
    c = _frame("^GDAXI")["close"].to_numpy(float)
    s = mr.sma(c, 200)
    assert np.isnan(s[:199]).all() and not np.isnan(s[199])
    for t in (199, 500, 3000, len(c) - 1):
        assert abs(s[t] - c[t - 199: t + 1].mean()) < 1e-8 * c[t]


def _naive_exit(h, c, t, rule):
    n = len(c)
    if rule in ("X1", "X3", "X5"):
        e = t + int(rule[1])
        return e if e < n else -1
    for k in range(1, 6):
        if t + k >= n:
            return -1
        if c[t + k] > h[t + k - 1]:
            return t + k
    return t + 5


def test_no_overlap():
    for sym in ("ES=F", "^GDAXI"):
        df = _frame(sym)
        h, l, c = (df[x].to_numpy(float) for x in ("high", "low", "close"))
        for f, x in mr.VARIANTS:
            tab = mr.all_day_trades(sym, df, x, "close")
            cand = mr.setup_mask(h, l, c) & mr.filter_mask(c, f)
            ex = tab["exit_i"].to_numpy()
            taken = mr.simulate(cand, ex)
            for a, b in zip(taken[:-1], taken[1:]):
                assert b > ex[a], (sym, f, x, a, b)
            # every skipped candidate lies inside [entry, exit] of a taken trade (or has no exit in the data)
            cover = np.zeros(len(c), bool)
            for a in taken:
                cover[a: ex[a] + 1] = True
            skipped = np.setdiff1d(np.nonzero(cand)[0], taken)
            assert all(cover[s] or ex[s] < 0 for s in skipped), (sym, f, x)


def test_costs():
    assert abs(mr.cost_points_fut("ES=F") - 0.59) < 1e-12 and abs(mr.cost_points_fut("ES=F") - cost_points("ES=F")) < 1e-12
    assert abs(mr.cost_points_fut("NQ=F") - 0.725) < 1e-12 and abs(mr.cost_points_fut("NQ=F") - cost_points("NQ=F")) < 1e-12
    assert abs(mr.cost_points_fut("YM=F") - 2.9) < 1e-12
    assert abs(mr.cost_points_fut("RTY=F") - 0.29) < 1e-12
    for sym in ("ES=F", "YM=F", "^GSPC", "^GDAXI"):
        df = _frame(sym)
        tab = mr.all_day_trades(sym, df, "X3", "close")
        tab = tab[tab["ok"]]
        assert np.allclose(tab["net_pts"], tab["gross_pts"] - tab["cost_pts"])
        assert np.allclose(tab["net_pct"], tab["gross_pct"] - tab["cost_pct"])
        assert (tab["cost_pts"] > 0).all()
        if mr.MARKETS[sym]["kind"] == "futures":
            assert np.allclose(tab["cost_pts"], mr.cost_points_fut(sym))
        else:
            spx = mr.load_raw_daily("^GSPC")["close"]
            exp = 0.59 / spx.reindex(spx.index.union(tab["date"])).ffill().reindex(tab["date"]).to_numpy() * 100
            assert np.allclose(tab["cost_pct"].to_numpy(), exp)


def test_roll_exclusion():
    D = lambda s: np.array([s], "datetime64[D]")  # noqa: E731
    F = dt.date(2020, 3, 20)
    assert mr.quarterly_windows(F, F)[0].tolist().count(np.datetime64("2020-03-17")) == 1
    cases = [("2020-03-16", "2020-03-16", False), ("2020-03-17", "2020-03-17", True), ("2020-03-13", "2020-03-16", False),
             ("2020-03-13", "2020-03-17", True), ("2020-03-23", "2020-03-23", True), ("2020-03-24", "2020-03-25", False),
             ("2020-03-16", "2020-03-24", True), ("2020-02-20", "2020-02-21", False), ("2019-12-20", "2019-12-20", True)]
    for a, b, want in cases:
        assert bool(mr.roll_touch(D(a), D(b))[0]) == want, (a, b)
    # real ES data
    df = _frame("ES=F")
    res = mr.run_variant("ES=F", df, "F0", "X1", "close", B=200)
    kept, sim = res["trades"], res["simulated"]
    assert not mr.roll_touch(kept["date"].to_numpy("datetime64[D]"), kept["exit_date"].to_numpy("datetime64[D]")).any()
    diag = mq.roll_diagnostic("ES=F")
    # the 2020-03 splice: find the detected jump for that expiry via the per-quarter scan
    fut = mr.load_raw_daily("ES=F")["close"].pct_change() * 100
    spx = mr.load_raw_daily("^GSPC")["close"].pct_change() * 100
    j = pd.concat([fut.rename("f"), spx.rename("s")], axis=1, sort=True).dropna()
    res_ = j["f"] - diag["beta"] * j["s"]
    w = res_[(res_.index >= "2020-03-08") & (res_.index <= "2020-04-01")]
    jump = w.abs().idxmax()
    assert pd.Timestamp("2020-03-17") <= jump <= pd.Timestamp("2020-03-23"), jump
    cover = sim[(sim["date"] <= jump) & (sim["exit_date"] >= jump)]
    assert cover["roll_excluded"].all()
    assert not ((kept["date"] <= jump) & (kept["exit_date"] >= jump)).any()


def test_baseline_identical_rule():
    for sym in ("ES=F", "^GDAXI", "YM=F"):
        df = _frame(sym)
        h, c = df["high"].to_numpy(float), df["close"].to_numpy(float)
        for f, x in mr.VARIANTS:
            res = mr.run_variant(sym, df, f, x, "close", B=200)
            for part in ("baseline", "trades"):
                tr = res[part]
                sample = tr.sample(min(300, len(tr)), random_state=0)
                for r in sample.itertuples():
                    e = _naive_exit(h, c, int(r.t), x)
                    assert e == int(r.exit_i), (sym, f, x, part, r.t)
                    assert r.exit == c[e] and r.entry == c[int(r.t)]
                    gross = (c[e] / c[int(r.t)] - 1) * 100
                    assert abs(r.net_pct - (gross - r.cost_pct)) < 1e-9
            b = res["baseline"]
            assert not b["roll_excluded"].any()
            if f == "F200":
                s = mr.sma(c, 200)
                assert (c[b["t"].to_numpy()] > s[b["t"].to_numpy()]).all()
            assert len(b) == mr.K_BASE * len(res["trades"])


def test_xh_and_equity_and_determinism():
    idx = pd.bdate_range("2021-01-04", periods=12)
    c = np.array([100, 98, 99, 101, 100, 97, 96, 95, 94, 93, 92, 91], float)
    h = c + 1
    l = c - 1
    df = pd.DataFrame({"open": c, "high": h, "low": l, "close": c, "volume": 1}, index=idx)
    e = mr.exit_index(h, c, "XH")
    # entry t=1 (98): k=1 close 99 > high[1]=99? no; k=2 close 101 > high[2]=100 -> exit t=3
    assert e[1] == 3, e[1]
    # entry t=5 (97): never closes above previous high within 5 days -> t+5 = 10
    assert e[5] == 10, e[5]
    assert e[8] == -1  # t+5 = 13 beyond data and no earlier exit
    df2 = _frame("RTY=F")
    a = mr.run_variant("RTY=F", df2, "F0", "XH", "close", B=200)
    b = mr.run_variant("RTY=F", df2, "F0", "XH", "close", B=200)
    assert pd.Series(a["row"]).equals(pd.Series(b["row"]))
    assert a["trades"].equals(b["trades"]) and a["baseline"].equals(b["baseline"])
    eq = np.prod(1 + a["trades"]["net_pct"].to_numpy() / 100)
    assert abs(a["row"]["equity_final_multiple"] - eq) < 1e-9 * eq


def main() -> int:
    tests = [test_no_lookahead, test_sma_causal, test_no_overlap, test_costs, test_roll_exclusion,
             test_baseline_identical_rule, test_xh_and_equity_and_determinism]
    for t in tests:
        t()
        print("PASS", t.__name__)
    print(f"all {len(tests)} meanrev self-tests passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
