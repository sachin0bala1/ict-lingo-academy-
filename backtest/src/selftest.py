"""Self-tests (no extra dependencies):  .venv/Scripts/python -m src.selftest

1. Wilson interval matches a textbook value.
2. FVG detector finds a hand-built bullish and bearish gap and nothing else.
3. NO-LOOKAHEAD check on real data: detectors run on data truncated at bar t must reproduce exactly
   the events that the full-data run reports as known by bar t (FVGs with i <= t, pivots with
   conf <= t, zigzag legs with conf <= t).
4. Timezone: bars are America/New_York and the DST switch moves the UTC offset, not the ET clock.
5. (fix round 1) Every cleaned bar is OHLC-consistent (low <= min(open, close) <= max(open, close) <= high),
   including bars touched by the stale-open repair; the last daily row is not the download date.
6. (fix round 1) Judas 'permute' null keeps the exact net move C - O and opens at O in every simulation.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .data import load
from .detect import fvgs, pivots, zigzag_legs
from .stats import wilson


def test_wilson():
    lo, hi = wilson(50, 100)
    assert abs(lo - 0.4038) < 1e-3 and abs(hi - 0.5962) < 1e-3, (lo, hi)


def test_fvg_synthetic():
    idx = pd.date_range("2026-01-05 10:00", periods=8, freq="5min", tz="America/New_York")
    o = [100, 101, 103, 106, 106, 104, 101, 100]
    h = [101, 103, 106, 107, 107, 105, 102, 101]
    l = [99, 100.5, 102.5, 105, 104, 101, 99, 99]
    c = [101, 103, 106, 106, 104, 101, 100, 100]
    df = pd.DataFrame({"open": o, "high": h, "low": l, "close": c, "volume": 1}, index=idx)
    ev = fvgs(df, "5m")
    got = sorted(zip(ev["i"].tolist(), ev["dir"].tolist()))
    # bull at i=2 (low 102.5 > high[0] 101), bull at i=3 (105 > 103); bear at i=6 (high 102 < low[4] 104)
    assert got == [(2, 1), (3, 1), (6, -1)], got


def test_no_lookahead():
    df = load("ES=F", "15m")
    full_f = fvgs(df, "15m")
    full_p = pivots(df, 3)
    full_z = zigzag_legs(df, 3, 2.0)
    for t in (500, 1500, 3000):
        part = df.iloc[: t + 1]
        f = fvgs(part, "15m")
        assert f["i"].tolist() == full_f[full_f["i"] <= t]["i"].tolist()
        p = pivots(part, 3)
        a = p[p["conf"] <= t][["k", "type"]].values.tolist()
        b = full_p[full_p["conf"] <= t][["k", "type"]].values.tolist()
        assert a == b
        z = zigzag_legs(part, 3, 2.0)
        assert z[z["conf"] <= t]["end_k"].tolist() == full_z[full_z["conf"] <= t]["end_k"].tolist()


def test_timezone():
    df = load("ES=F", "1h")
    assert str(df.index.tz) == "America/New_York"
    offs = {t.utcoffset().total_seconds() / 3600 for t in df.index[:5000]}
    assert offs == {-4.0, -5.0}, offs
    # RTH cash open bar exists at 09:00 ET hourly bar on both sides of DST
    hrs = df.index.hour
    assert (hrs == 9).sum() > 400


def test_ohlc_consistent_after_cleaning():
    from .config import DOWNLOADS
    for sym, iv, _ in DOWNLOADS:
        df = load(sym, iv)
        o, h, l, c = (df[x].to_numpy() for x in ("open", "high", "low", "close"))
        assert (l <= np.minimum(o, c)).all() and (h >= np.maximum(o, c)).all(), (sym, iv)
    assert str(load("ES=F", "1d").index[-1].date()) < "2026-12-08"


def test_judas_permute_keeps_net_move():
    from .judas import _sim
    rng = np.random.default_rng(1)
    o = np.array([100.0, 101.5, 101.0, 103.0, 102.0])
    c = np.array([101.0, 101.2, 102.5, 102.2, 104.0])
    h, l = np.maximum(o, c) + 0.5, np.minimum(o, c) - 0.5
    so, sc, sh, sl = _sim(o, h, l, c, "permute", rng)
    assert np.allclose(so[:, 0], o[0]) and np.allclose(sc[:, -1] - so[:, 0], c[-1] - o[0])


def main() -> int:
    for fn in (test_wilson, test_fvg_synthetic, test_no_lookahead, test_timezone,
               test_ohlc_consistent_after_cleaning, test_judas_permute_keeps_net_move):
        fn()
        print("PASS", fn.__name__)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
