"""Core of the pre-registered mean-reversion test v1 (prereg/meanrev_v1.md, commit af35ffb).

Signal  : setup on completed daily bar t if close[t] < low[t-1].
Entry   : close[t] (primary)  |  open[t+1] (pre-declared sensitivity, not used for the decision).
Exits   : X1 close[t+1] (primary), X3 close[t+3], X5 close[t+5],
          XH first close[t+k] > high[t+k-1], k = 1..5, else close[t+5].
Filters : F0 none (primary), F200 close[t] > SMA200[t] (SMA over closes t-199..t, causal).
No stop. No overlap: a signal is ignored while a trade is open; a signal ON the exit day of the
previous trade is also ignored (strict reading - the position is still open at that close).
Costs   : futures = commission $4.50 round trip + 1 tick slippage per side, in points;
          index (^GSPC, ^GDAXI) = ES-equivalent 0.59 pt expressed as % of the S&P 500 (^GSPC) close of the
          entry day ("index, cost approximated").
Futures roll exclusion: a trade is dropped from all statistics if its realised holding period
[date of bar t, date of exit bar] overlaps [F-3, F+3] calendar days of any quarterly (Mar/Jun/Sep/Dec)
3rd Friday F. Trades are first simulated on the full series (so the no-overlap sequence is the one the
real strategy would have had), then contaminated trades are dropped (measurement exclusion).
Baseline: unconditional long with the identical holding rule (same exit function, same cost, same entry
mode), entered on random eligible days of the same market and period: eligible = bar is a valid bar,
passes the variant's filter (F200 baseline days also satisfy close > SMA200), the exit exists in the data,
and (futures) the holding period does not touch a roll window. 20 x (number of signal trades) days are drawn
with replacement using a fixed seed per (market, variant, entry mode).

Every interpretation of an ambiguity is listed in INTERPRETATIONS and written to decision.json.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import zlib

import numpy as np
import pandas as pd

from .config import MANIFEST, RAW_DIR, SEED
from .data import atr as atr14
from .data import load as load_phase1
from .download import fname
from .quality import third_friday

MANIFEST_MR = RAW_DIR / "manifest_meanrev.json"
B_MAIN = 10000      # bootstrap replicates for the decision family (p-value floor 1e-4)
B_AUX = 2000        # bootstrap replicates for breakdowns / sensitivities / exploratory
K_BASE = 20         # baseline days drawn per signal trade
ROLL_DAYS = 3
ES_COST_PTS = 4.50 / 50.0 + 2 * 0.25   # 0.59 pt (identical to config.cost_points("ES=F"))

EXITS = ("X1", "X3", "X5", "XH")
FILTERS = ("F0", "F200")
VARIANTS = [(f, x) for f in FILTERS for x in EXITS]
PRIMARY = ("F0", "X1")

# CME contract specs (tick size, $ per point). ES/NQ identical to config.SPECS.
MARKETS = {
    "ES=F":   {"role": "design",  "kind": "futures", "tick": 0.25, "point_value": 50.0, "start": None, "end": None},
    "NQ=F":   {"role": "design",  "kind": "futures", "tick": 0.25, "point_value": 20.0, "start": None, "end": None},
    "^GSPC":  {"role": "holdout", "kind": "index",   "start": "1950-01-01", "end": "1999-12-31"},
    "YM=F":   {"role": "holdout", "kind": "futures", "tick": 1.0,  "point_value": 5.0,  "start": None, "end": None},
    "RTY=F":  {"role": "holdout", "kind": "futures", "tick": 0.10, "point_value": 50.0, "start": None, "end": None},
    "^GDAXI": {"role": "holdout", "kind": "index",   "start": None, "end": None},
}
HOLDOUTS = [m for m, s in MARKETS.items() if s["role"] == "holdout"]
DESIGN = [m for m, s in MARKETS.items() if s["role"] == "design"]
COMMISSION_RT = 4.50
SLIP_TICKS_PER_SIDE = 1

INTERPRETATIONS = [
    {"id": "I1", "topic": "manifest",
     "choice": "New raw files are recorded in data/raw/manifest_meanrev.json, not appended to data/raw/manifest.json.",
     "why": "run_all / exercises / make_report read manifest.json; appending would change Phase 1 outputs (run_info.json, REPORT.md)."},
    {"id": "I2", "topic": "genuine OHLC period (deviation)",
     "choice": "Each series is used from the first bar that starts a run of >= 21 consecutive bars with high > low. "
               "^GSPC before 1962-01-02 and ^GDAXI before 1993-12-14 have open = high = low = close on Yahoo, so the setup "
               "close[t] < low[t-1] would silently become 'close below previous close' - not the pre-registered signal. "
               "The decisive ^GSPC holdout is therefore 1962-01-02..1999-12-31, not 1950-01-01..1999-12-31. The full "
               "1950-1999 run (degenerate bars included) is reported as information only and is not used for any criterion.",
     "why": "Most conservative reading: test only the pre-registered rule, on bars where it is defined."},
    {"id": "I3", "topic": "degenerate bars inside the period",
     "choice": "A setup (and a baseline entry day) requires bars t-1 and t to have high > low.",
     "why": "Scattered single-print bars (e.g. ^GSPC June 1967, YM=F 2002-2004) have no genuine low. Zero effect on ES/NQ (no such bars)."},
    {"id": "I4", "topic": "index cost",
     "choice": "Index cost % = 0.59 / (^GSPC close on the entry day) x 100 for BOTH ^GSPC and ^GDAXI (as-of join for DAX dates).",
     "why": "'ES-equivalent cost in percentage terms': ES tracks the S&P 500 level. For DAX this is higher than 0.59 DAX points "
            "(the alternative reading), so it is the conservative one. For ^GSPC in the 1960s it is very large (~0.9% round trip "
            "in 1962); signal and baseline trades pay the same rule, so excess is affected only through timing differences."},
    {"id": "I5", "topic": "baseline",
     "choice": "Random eligible days, drawn with replacement, 20 per signal trade, fixed seed per (market, variant, entry). Eligible = "
               "valid bars t-1,t; passes the variant's filter (F200 baseline is also above SMA200); exit inside the data; futures: holding "
               "period clear of roll windows. Baseline pays the same cost rule and uses the same exit function and entry mode.",
     "why": "Isolates the setup from the filter and from drift; identical holding rule as required."},
    {"id": "I6", "topic": "no-overlap",
     "choice": "A signal on day s is taken only if s > exit bar of the previous trade (a signal on the exit day is ignored).",
     "why": "Strict reading of 'a new signal while in a trade is ignored'. Applied identically in every variant."},
    {"id": "I7", "topic": "roll exclusion",
     "choice": "Futures: trade dropped if [date(t), date(exit)] overlaps [F-3, F+3] calendar days of any quarterly 3rd Friday F "
               "(realised holding period, calendar-day interval overlap). Simulate first, then drop (the dropped trade still blocked "
               "overlapping signals). The equity curve is flat on dropped-trade days.",
     "why": "Strictest overlap reading of 'holding period touches +/-3 calendar days'."},
    {"id": "I8", "topic": "multiple testing",
     "choice": "One Benjamini-Hochberg family: 7 'markets' (6 + pooled holdout) x 8 variants x 2 hypotheses (net mean = 0, "
               "excess over baseline = 0), close entry; two-sided percentile-bootstrap p (B = 10000, floor 1e-4). Criterion 4 strict reading "
               "(used for the decision): ES F0/X1 net and excess both positive with q < 0.05; pooled holdout F0/X1 excess positive with "
               "q < 0.05; AND at least 3 of 4 holdouts with F0/X1 excess positive with q < 0.05. A lenient reading (holdout sign count unchanged "
               "by BH) is also reported.",
     "why": "Largest family and strictest reading = most conservative."},
    {"id": "I9", "topic": "criterion 3 design data",
     "choice": "Design data = ES=F and NQ=F, each separately (>= 2/3 of decades with positive F0/X1 excess). ^GSPC decades are those "
               "inside the genuine OHLC period (1960s from 1962, 1970s, 1980s, 1990s). A decade with no trades counts as not positive.",
     "why": "Both are listed as design data in the prereg; requiring both is the stricter reading."},
    {"id": "I10", "topic": "period edges",
     "choice": "Data are truncated to the holdout period before anything is computed (^GSPC SMA200 warms up inside 1962; no 1961 data used). "
               "Trades whose exit falls after the last bar are dropped. The last daily row is dropped if dated on/after the download date.",
     "why": "Keeps every holdout number inside the declared window."},
    {"id": "I11", "topic": "open[t+1] sensitivity on ^GSPC",
     "choice": "Reported, but flagged: on Yahoo ^GSPC 1962-1999 most opens equal the previous close, so the open-entry sensitivity "
               "is not informative there.",
     "why": "Data limitation, see data_quality.json."},
    {"id": "I12", "topic": "metrics conventions",
     "choice": "Returns per trade in % of entry price (net of cost); profit factor on net %; max drawdown on the compounded trade equity; "
               "exposure = bars held / bars in period; annualised return/vol from the daily strategy equity (252 days/yr). "
               "Decade/year buckets by entry date; their excess uses baseline days of the same bucket.",
     "why": "Not specified in the prereg; fixed before results were seen and identical for every variant."},
]


# ------------------------------------------------------------------ data
def manifest_records() -> list[dict]:
    recs = []
    for path in (MANIFEST, MANIFEST_MR):
        if path.exists():
            for f in json.loads(path.read_text())["files"]:
                recs.append({**f, "manifest": path.name})
    return recs


def verify_raw(symbols) -> list[dict]:
    out = []
    recs = {(r["symbol"], r["interval"]): r for r in manifest_records()}
    for s in symbols:
        r = recs.get((s, "1d"))
        if r is None:
            out.append({"symbol": s, "file": fname(s, "1d"), "missing_from_manifest": True, "sha256_ok": False})
            continue
        p = RAW_DIR / r["file"]
        ok = p.exists() and hashlib.sha256(p.read_bytes()).hexdigest() == r["sha256"]
        out.append({"symbol": s, "file": r["file"], "manifest": r["manifest"], "sha256_ok": bool(ok),
                    "first_bar": r["first_bar"], "last_bar": r["last_bar"], "rows": r["rows"],
                    "downloaded_at_utc": r["downloaded_at_utc"]})
    return out


def _download_date(symbol: str):
    for r in manifest_records():
        if r["symbol"] == symbol and r["interval"] == "1d":
            return dt.datetime.fromisoformat(r["downloaded_at_utc"]).date()
    return None


_RAW_CACHE: dict = {}
LOAD_LOG: dict = {}


def load_raw_daily(symbol: str) -> pd.DataFrame:
    """Cleaned daily bars for the full saved history. ES/NQ reuse the Phase 1 loader unchanged."""
    if symbol in _RAW_CACHE:
        return _RAW_CACHE[symbol].copy()
    if symbol in ("ES=F", "NQ=F"):
        df = load_phase1(symbol, "1d")[["open", "high", "low", "close", "volume"]].copy()
        LOAD_LOG[symbol] = {"loader": "src.data.load (Phase 1, unchanged)"}
    else:
        df = pd.read_csv(RAW_DIR / fname(symbol, "1d"), index_col=0)
        df.index = pd.to_datetime(df.index)
        df.columns = [c.lower() for c in df.columns]
        n0 = len(df)
        dups = int(df.index.duplicated().sum())
        df = df[~df.index.duplicated(keep="last")].sort_index()
        nan_rows = int(df[["open", "high", "low", "close"]].isna().any(axis=1).sum())
        df = df.dropna(subset=["open", "high", "low", "close"])
        nonpos = int((df[["open", "high", "low", "close"]] <= 0).any(axis=1).sum())
        df = df[(df[["open", "high", "low", "close"]] > 0).all(axis=1)].copy()
        hi = df[["open", "high", "close"]].max(axis=1)
        lo = df[["open", "low", "close"]].min(axis=1)
        fixed = int(((hi != df["high"]) | (lo != df["low"])).sum())
        df["high"], df["low"] = hi, lo
        dl = _download_date(symbol)
        dropped = None
        if dl is not None and len(df) and df.index[-1].date() >= dl:
            dropped = str(df.index[-1].date())
            df = df.iloc[:-1].copy()
        LOAD_LOG[symbol] = {"loader": "src.meanrev.load_raw_daily", "rows_raw": n0, "duplicate_dates_dropped": dups,
                            "nan_rows_dropped": nan_rows, "nonpositive_rows_dropped": nonpos,
                            "ohlc_consistency_fixed_rows": fixed, "partial_last_daily_bar_dropped": dropped}
    _RAW_CACHE[symbol] = df
    return df.copy()


def genuine_start(df: pd.DataFrame, run: int = 21):
    """First bar that starts a run of >= `run` consecutive bars with high > low (see I2)."""
    ok = (df["high"] > df["low"]).to_numpy().copy()
    cnt = 0
    for i in range(len(ok) - 1, -1, -1):
        cnt = cnt + 1 if ok[i] else 0
        ok[i] = cnt >= run
    idx = np.nonzero(ok)[0]
    return df.index[idx[0]] if len(idx) else None


def market_frame(symbol: str, genuine_only: bool = True) -> tuple[pd.DataFrame, dict]:
    """Daily bars restricted to the declared period (and to the genuine-OHLC period, see I2)."""
    spec = MARKETS[symbol]
    df = load_raw_daily(symbol)
    if spec.get("start"):
        df = df[df.index >= pd.Timestamp(spec["start"])]
    if spec.get("end"):
        df = df[df.index <= pd.Timestamp(spec["end"])]
    info = {"declared_start": spec.get("start"), "declared_end": spec.get("end"),
            "first_bar_in_declared_period": str(df.index[0].date()), "last_bar": str(df.index[-1].date())}
    if genuine_only:
        g = genuine_start(df)
        info["genuine_ohlc_start"] = str(g.date())
        info["bars_dropped_before_genuine_start"] = int((df.index < g).sum())
        df = df[df.index >= g]
    info["first_bar_used"] = str(df.index[0].date())
    info["bars_used"] = int(len(df))
    return df.copy(), info


def spx_close_asof(dates: pd.DatetimeIndex) -> np.ndarray:
    spx = load_raw_daily("^GSPC")["close"]
    return spx.reindex(spx.index.union(dates)).ffill().reindex(dates).to_numpy(float)


# ------------------------------------------------------------------ rules
def sma(close: np.ndarray, n: int = 200) -> np.ndarray:
    """Causal simple moving average: value at t uses close[t-n+1..t] only; NaN before n bars exist."""
    return pd.Series(close).rolling(n, min_periods=n).mean().to_numpy()


def setup_mask(high, low, close) -> np.ndarray:
    """close[t] < low[t-1] on valid bars t-1 and t (high > low). Uses only bars t-1 and t."""
    n = len(close)
    valid = high > low
    m = np.zeros(n, bool)
    m[1:] = (close[1:] < low[:-1]) & valid[1:] & valid[:-1]
    return m


def valid_mask(high, low) -> np.ndarray:
    v = high > low
    m = np.zeros(len(v), bool)
    m[1:] = v[1:] & v[:-1]
    return m


def filter_mask(close, filt: str) -> np.ndarray:
    if filt == "F0":
        return np.ones(len(close), bool)
    s = sma(close, 200)
    with np.errstate(invalid="ignore"):
        return ~np.isnan(s) & (close > s)


def exit_index(high, close, rule: str) -> np.ndarray:
    """Exit bar for an entry on day t (close[t] or open[t+1]); -1 if the data end first."""
    n = len(close)
    e = np.full(n, -1, int)
    if rule in ("X1", "X3", "X5"):
        h = int(rule[1])
        e[: max(n - h, 0)] = np.arange(max(n - h, 0)) + h
        return e
    assert rule == "XH"
    for t in range(n):
        for k in range(1, 6):
            if t + k >= n:
                break
            if close[t + k] > high[t + k - 1] or k == 5:
                e[t] = t + k
                break
    return e


def quarterly_windows(first: dt.date, last: dt.date, days: int = ROLL_DAYS):
    starts, ends = [], []
    for y in range(first.year - 1, last.year + 2):
        for m in (3, 6, 9, 12):
            f = third_friday(y, m)
            starts.append(np.datetime64(f - dt.timedelta(days=days)))
            ends.append(np.datetime64(f + dt.timedelta(days=days)))
    return np.array(starts, "datetime64[D]"), np.array(ends, "datetime64[D]")


def roll_touch(d0: np.ndarray, d1: np.ndarray) -> np.ndarray:
    """True where the calendar interval [d0, d1] overlaps any [F-3, F+3] quarterly window."""
    d0 = np.asarray(d0, "datetime64[D]")
    d1 = np.asarray(d1, "datetime64[D]")
    if len(d0) == 0:
        return np.zeros(0, bool)
    s, e = quarterly_windows(pd.Timestamp(d0.min()).date(), pd.Timestamp(d1.max()).date())
    k = np.searchsorted(s, d1, side="right") - 1
    return (k >= 0) & (e[np.clip(k, 0, None)] >= d0)


def cost_points_fut(symbol: str) -> float:
    s = MARKETS[symbol]
    return COMMISSION_RT / s["point_value"] + 2 * SLIP_TICKS_PER_SIDE * s["tick"]


# ------------------------------------------------------------------ per-day trade table
def all_day_trades(symbol: str, df: pd.DataFrame, rule: str, mode: str) -> pd.DataFrame:
    """For EVERY day t: the trade that an entry on t would produce under `rule` / `mode`.
    The SAME table feeds both signal trades and baseline trades (identical holding rule)."""
    o, h, l, c = (df[x].to_numpy(float) for x in ("open", "high", "low", "close"))
    n = len(c)
    e = exit_index(h, c, rule)
    ok = e >= 0
    if mode == "open":
        ok &= np.arange(n) + 1 < n
    t = np.arange(n)
    ee = np.where(ok, e, t)
    entry = c.copy() if mode == "close" else np.r_[o[1:], np.nan]
    exitp = c[ee]
    gross_pts = exitp - entry
    gross_pct = gross_pts / entry * 100
    if MARKETS[symbol]["kind"] == "futures":
        cpts = np.full(n, cost_points_fut(symbol))
        cpct = cpts / entry * 100
    else:
        cpct = ES_COST_PTS / spx_close_asof(df.index) * 100
        cpts = cpct / 100 * entry
    net_pct = gross_pct - cpct
    net_pts = gross_pts - cpts
    # MAE / MFE over the bars the position is open (close entry: bars t+1..exit; open entry: t+1..exit)
    mae = np.zeros(n)
    mfe = np.zeros(n)
    for k in range(1, 6):
        idx = np.clip(t + k, 0, n - 1)
        inside = ok & (t + k <= ee)
        mae = np.where(inside, np.minimum(mae, l[idx] - entry), mae)
        mfe = np.where(inside, np.maximum(mfe, h[idx] - entry), mfe)
    dates = df.index.to_numpy("datetime64[D]")
    roll = np.zeros(n, bool)
    if MARKETS[symbol]["kind"] == "futures":
        roll = roll_touch(dates, dates[ee]) & ok
    return pd.DataFrame({"t": t, "exit_i": np.where(ok, e, -1), "ok": ok, "date": df.index, "exit_date": df.index[ee],
                         "entry": entry, "exit": exitp, "gross_pts": gross_pts, "gross_pct": gross_pct,
                         "cost_pts": cpts, "cost_pct": cpct, "net_pts": net_pts, "net_pct": net_pct,
                         "mae_pts": mae, "mfe_pts": mfe, "mae_pct": mae / entry * 100, "mfe_pct": mfe / entry * 100,
                         "bars_held": ee - t, "roll_excluded": roll})


def simulate(cand: np.ndarray, exit_i: np.ndarray) -> list[int]:
    """No-overlap trade sequence: take candidate t only if t > exit bar of the previous trade."""
    taken, last = [], -1
    for t in np.nonzero(cand)[0]:
        if exit_i[t] < 0:
            continue
        if t > last:
            taken.append(int(t))
            last = int(exit_i[t])
    return taken


def seed_for(*key) -> int:
    return SEED + zlib.crc32("|".join(map(str, key)).encode()) % 1_000_000


# ------------------------------------------------------------------ statistics
def boot_means(x, clusters, B: int, rng) -> np.ndarray:
    x = np.asarray(x, float)
    _, inv = np.unique(np.asarray(clusters), return_inverse=True)
    k = int(inv.max()) + 1
    sums = np.bincount(inv, weights=x, minlength=k)
    cnts = np.bincount(inv, minlength=k).astype(float)
    out = np.empty(B)
    step = max(1, int(4_000_000 // k))
    for a in range(0, B, step):
        b = min(B, a + step)
        pick = rng.integers(0, k, size=(b - a, k))
        out[a:b] = sums[pick].sum(axis=1) / cnts[pick].sum(axis=1)
    return out


def ci_p(draws: np.ndarray, est: float, null: float = 0.0, alpha: float = 0.05):
    lo, hi = np.quantile(draws, [alpha / 2, 1 - alpha / 2])
    B = len(draws)
    p = 2 * min((draws <= null).mean(), (draws >= null).mean())
    return float(est), float(lo), float(hi), float(min(1.0, max(p, 1.0 / B)))


def mean_and_excess(sig, sig_cl, base, base_cl, B: int, seed: int) -> dict:
    """Cluster-bootstrap CI/p of the signal mean and of (signal mean - baseline mean), independent resampling."""
    sig = np.asarray(sig, float)
    base = np.asarray(base, float)
    out = {"n": int(len(sig)), "n_base": int(len(base))}
    if len(sig) == 0:
        return out
    rng = np.random.default_rng(seed)
    ms = boot_means(sig, sig_cl, B, rng)
    m, lo, hi, p = ci_p(ms, sig.mean())
    out.update(mean=m, mean_ci_lo=lo, mean_ci_hi=hi, p_mean=p)
    if len(base):
        mb = boot_means(base, base_cl, B, rng)
        d, dlo, dhi, dp = ci_p(ms - mb, sig.mean() - base.mean())
        out.update(base_mean=float(base.mean()), excess=d, excess_ci_lo=dlo, excess_ci_hi=dhi, p_excess=dp)
    return out


def wilson(k: int, n: int, z: float = 1.959964):
    from .stats import wilson as _w
    return _w(k, n, z)


def equity_stats(df: pd.DataFrame, trades: pd.DataFrame, mode: str) -> dict:
    """Daily strategy equity (flat when not in a kept trade). The daily factors of a trade compound to
    exactly 1 + net return of that trade (cost taken on the exit day)."""
    o, c = df["open"].to_numpy(float), df["close"].to_numpy(float)
    n = len(c)
    r = np.zeros(n)
    held = 0
    for tr in trades.itertuples():
        t, e = int(tr.t), int(tr.exit_i)
        f = np.empty(e - t)
        for j, d in enumerate(range(t + 1, e + 1)):
            prev = o[d] if (mode == "open" and d == t + 1) else c[d - 1]
            f[j] = c[d] / prev
        f[-1] *= (1 + tr.net_pct / 100) / np.prod(f)
        r[t + 1:e + 1] = f - 1
        held += e - t
    eq = np.cumprod(1 + r)
    years = (n - 1) / 252.0
    ann_ret = float(eq[-1] ** (1 / years) - 1) if years > 0 and eq[-1] > 0 else float("nan")
    ann_vol = float(r[1:].std(ddof=1) * np.sqrt(252)) if n > 2 else float("nan")
    return {"exposure_pct": 100.0 * held / max(n - 1, 1), "ann_return_pct": 100 * ann_ret, "ann_vol_pct": 100 * ann_vol,
            "ann_return_over_vol": (ann_ret / ann_vol) if ann_vol and ann_vol > 0 else float("nan"),
            "equity_final_multiple": float(eq[-1])}


def trade_stats(tr: pd.DataFrame) -> dict:
    r = tr["net_pct"].to_numpy(float)
    n = len(r)
    if n == 0:
        return {"trades": 0}
    wins = int((r > 0).sum())
    lo, hi = wilson(wins, n)
    gp, gl = r[r > 0].sum(), -r[r < 0].sum()
    eq = np.cumprod(1 + r / 100)
    dd = float((1 - eq / np.maximum.accumulate(np.r_[1.0, eq])[1:]).max()) * 100
    return {"trades": n, "wins": wins, "win_rate": wins / n, "win_rate_ci_lo": lo, "win_rate_ci_hi": hi,
            "avg_gross_pct": float(tr["gross_pct"].mean()), "avg_cost_pct": float(tr["cost_pct"].mean()),
            "avg_net_pts": float(tr["net_pts"].mean()), "median_net_pct": float(np.median(r)),
            "profit_factor": float(gp / gl) if gl > 0 else float("inf"), "max_drawdown_pct": dd,
            "mae_pct_mean": float(tr["mae_pct"].mean()), "mae_pct_median": float(tr["mae_pct"].median()),
            "mae_pct_p05": float(tr["mae_pct"].quantile(0.05)), "mae_pct_worst": float(tr["mae_pct"].min()),
            "mae_pts_mean": float(tr["mae_pts"].mean()), "mae_pts_worst": float(tr["mae_pts"].min()),
            "mfe_pct_mean": float(tr["mfe_pct"].mean()), "avg_bars_held": float(tr["bars_held"].mean())}


# ------------------------------------------------------------------ one variant on one market
def run_variant(symbol: str, df: pd.DataFrame, filt: str, rule: str, mode: str, B: int, tag: str = "",
                require_valid: bool = True) -> dict:
    """require_valid=False is used ONLY for the information-only ^GSPC 1950-1999 run (degenerate bars kept)."""
    h, l, c = (df[x].to_numpy(float) for x in ("high", "low", "close"))
    if not require_valid:
        h_v, l_v = h + 1.0, l      # makes every bar 'valid' for the masks below; prices themselves untouched
    else:
        h_v, l_v = h, l
    table = all_day_trades(symbol, df, rule, mode)
    fm = filter_mask(c, filt)
    cand = setup_mask(h_v, l_v, c) & fm
    taken = simulate(cand, table["exit_i"].to_numpy())
    sim = table.iloc[taken]
    kept = sim[~sim["roll_excluded"]].copy()
    elig = valid_mask(h_v, l_v) & fm & table["ok"].to_numpy() & ~table["roll_excluded"].to_numpy()
    elig_idx = np.nonzero(elig)[0]
    rng = np.random.default_rng(seed_for(symbol, filt, rule, mode, tag))
    nb = K_BASE * len(kept)
    bidx = rng.choice(elig_idx, size=nb, replace=True) if (nb and len(elig_idx)) else np.array([], int)
    base = table.iloc[bidx].copy()
    st = mean_and_excess(kept["net_pct"], kept["date"], base["net_pct"], base["date"], B,
                         seed_for("boot", symbol, filt, rule, mode, tag))
    gst = mean_and_excess(kept["gross_pct"], kept["date"], base["gross_pct"], base["date"], B_AUX,
                          seed_for("bootg", symbol, filt, rule, mode, tag))
    row = {"market": symbol + tag, "role": MARKETS[symbol]["role"], "kind": MARKETS[symbol]["kind"],
           "cost_label": "index, cost approximated" if MARKETS[symbol]["kind"] == "index" else "futures, CME specs",
           "filter": filt, "exit": rule, "variant": f"{filt}/{rule}", "entry": mode,
           "primary": (filt, rule) == PRIMARY and mode == "close",
           "first_date": str(df.index[0].date()), "last_date": str(df.index[-1].date()), "bars": int(len(df)),
           "setups_total": int(cand.sum()), "trades_simulated": int(len(sim)),
           "trades_roll_excluded": int(sim["roll_excluded"].sum()),
           "signals_ignored_overlap_or_end": int(cand.sum() - len(sim)),
           "eligible_baseline_days": int(len(elig_idx))}
    row.update(trade_stats(kept))
    row.update({"avg_net_pct": st.get("mean"), "avg_net_ci_lo": st.get("mean_ci_lo"), "avg_net_ci_hi": st.get("mean_ci_hi"),
                "p_net": st.get("p_mean"), "baseline_n": st.get("n_base"), "baseline_avg_net_pct": st.get("base_mean"),
                "excess_pct": st.get("excess"), "excess_ci_lo": st.get("excess_ci_lo"), "excess_ci_hi": st.get("excess_ci_hi"),
                "p_excess": st.get("p_excess"), "baseline_avg_gross_pct": gst.get("base_mean"),
                "excess_gross_pct": gst.get("excess"), "excess_gross_ci_lo": gst.get("excess_ci_lo"),
                "excess_gross_ci_hi": gst.get("excess_ci_hi")})
    if MARKETS[symbol]["kind"] == "futures":
        row["point_value"] = MARKETS[symbol]["point_value"]
        row["cost_pts_round_trip"] = cost_points_fut(symbol)
        row["avg_net_usd"] = row.get("avg_net_pts", float("nan")) * MARKETS[symbol]["point_value"] if len(kept) else float("nan")
        row["baseline_avg_net_pts"] = float(base["net_pts"].mean()) if len(base) else float("nan")
    if len(kept):
        row.update(equity_stats(df, kept, mode))
    return {"row": row, "trades": kept.assign(market=symbol + tag, variant=f"{filt}/{rule}", entry_mode=mode),
            "baseline": base.assign(market=symbol + tag, variant=f"{filt}/{rule}", entry_mode=mode),
            "simulated": sim}


def bucket_rows(res: dict, key: str, buckets) -> list[dict]:
    """Breakdown by decade or year of entry: signal stats + excess vs baseline days of the same bucket."""
    tr, base = res["trades"], res["baseline"]
    out = []
    for b in buckets:
        if key == "decade":
            ts = tr[(tr["date"].dt.year // 10 * 10) == b]
            bs = base[(base["date"].dt.year // 10 * 10) == b]
        else:
            ts = tr[tr["date"].dt.year == b]
            bs = base[base["date"].dt.year == b]
        r = {"market": res["row"]["market"], "variant": res["row"]["variant"], "entry": res["row"]["entry"],
             key: f"{b}s" if key == "decade" else b, "trades": int(len(ts)), "baseline_n": int(len(bs))}
        if len(ts):
            w = int((ts["net_pct"] > 0).sum())
            lo, hi = wilson(w, len(ts))
            st = mean_and_excess(ts["net_pct"], ts["date"], bs["net_pct"], bs["date"], B_AUX,
                                 seed_for("bucket", r["market"], r["variant"], r["entry"], key, b))
            r.update(win_rate=w / len(ts), win_rate_ci_lo=lo, win_rate_ci_hi=hi, avg_net_pct=st.get("mean"),
                     avg_net_ci_lo=st.get("mean_ci_lo"), avg_net_ci_hi=st.get("mean_ci_hi"),
                     baseline_avg_net_pct=st.get("base_mean"), excess_pct=st.get("excess"),
                     excess_ci_lo=st.get("excess_ci_lo"), excess_ci_hi=st.get("excess_ci_hi"),
                     mae_pct_mean=float(ts["mae_pct"].mean()))
        out.append(r)
    return out
