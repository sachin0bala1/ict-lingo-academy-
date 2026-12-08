"""Small statistics helpers: Wilson CI, Poisson-binomial z, cluster bootstrap, trade metrics, verdicts."""
from __future__ import annotations

import math

import numpy as np
from scipy import stats as st


def wilson(k: int, n: int, z: float = 1.959964) -> tuple[float, float]:
    if n == 0:
        return (float("nan"), float("nan"))
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (centre - half, centre + half)


def poisson_binomial_z(k: int, ps) -> tuple[float, float, float]:
    """Observed count k vs independent Bernoulli(p_i) null. Returns (expected count, z, two-sided p)."""
    ps = np.asarray(ps, float)
    mu, var = ps.sum(), (ps * (1 - ps)).sum()
    if var <= 0:
        return (float(mu), float("nan"), float("nan"))
    z = (k - mu) / math.sqrt(var)
    return (float(mu), float(z), float(2 * st.norm.sf(abs(z))))


def bootstrap_mean(x, clusters=None, B: int = 2000, seed: int = 0, alpha: float = 0.05, null=None):
    """Percentile bootstrap CI of the mean; resamples whole clusters (e.g. trading days) if given.

    If `null` is given, a 4th value is returned: the two-sided percentile-bootstrap p-value of
    H0: mean == null, p = 2 * min(P*(mean* <= null), P*(mean* >= null)), floored at 1/B. It is
    computed from the SAME bootstrap draws as the CI (so adding it changes no other number), and
    p < alpha corresponds to the CI excluding `null`."""
    x = np.asarray(x, float)
    if len(x) == 0:
        return (float("nan"),) * (3 if null is None else 4)
    rng = np.random.default_rng(seed)
    if clusters is None:
        idx = rng.integers(0, len(x), size=(B, len(x)))
        means = x[idx].mean(axis=1)
    else:
        clusters = np.asarray(clusters)
        _, inv = np.unique(clusters, return_inverse=True)
        k = inv.max() + 1
        sums = np.bincount(inv, weights=x, minlength=k)
        cnts = np.bincount(inv, minlength=k).astype(float)
        pick = rng.integers(0, k, size=(B, k))
        means = sums[pick].sum(axis=1) / cnts[pick].sum(axis=1)
    lo, hi = np.quantile(means, [alpha / 2, 1 - alpha / 2])
    if null is None:
        return (float(x.mean()), float(lo), float(hi))
    p = 2 * min((means <= null).mean(), (means >= null).mean())
    return (float(x.mean()), float(lo), float(hi), float(min(1.0, max(p, 1.0 / B))))


def binom_p(k: int, n: int, p0: float) -> float:
    """Exact two-sided binomial test p-value of k successes in n vs a fixed rate p0."""
    if n == 0 or _nan(p0) or not (0 < p0 < 1):
        return float("nan")
    return float(st.binomtest(int(k), int(n), float(p0)).pvalue)


def t_p(x, null: float = 0.0) -> float:
    """Two-sided one-sample t-test p-value (small-sample cross-check of the bootstrap)."""
    x = np.asarray(x, float)
    x = x[~np.isnan(x)]
    if len(x) < 3 or np.std(x) == 0:
        return float("nan")
    return float(st.ttest_1samp(x, null).pvalue)


# Reporting convention (chosen AFTER the first run, so post hoc; not used by any decision rule):
# the smallest effect we would call economically meaningful, per unit of the tested quantity.
MEANINGFUL = {"rate": 0.05,      # 5 percentage points of a probability / hit rate
              "R": 0.10,         # 0.10 R per trade (net of costs)
              "pct": 0.10}       # 0.10 percentage points of next-day return


def precision(lo: float, hi: float, null: float, unit: str) -> str:
    """Classify a 95% CI for an effect vs `null`:
      'effect_detected'              CI excludes the null (per-row, before multiplicity correction);
      'excludes_meaningful_edge'     CI contains the null and lies inside null +/- MEANINGFUL[unit];
      'underpowered'                 CI contains the null but also effects >= MEANINGFUL[unit]."""
    if _nan(lo) or _nan(hi) or _nan(null):
        return "n/a"
    if lo > null or hi < null:
        return "effect_detected"
    thr = MEANINGFUL[unit]
    return "excludes_meaningful_edge" if (lo > null - thr and hi < null + thr) else "underpowered"


def mde80(lo: float, hi: float) -> float:
    """Approximate minimum detectable effect (two-sided 5%, 80% power) implied by a 95% CI width:
    (1.96 + 0.84) x SE with SE = (hi - lo) / (2 x 1.96)."""
    if _nan(lo) or _nan(hi):
        return float("nan")
    return float(2.8 * (hi - lo) / (2 * 1.959964))


def _nan(v) -> bool:
    return v is None or (isinstance(v, float) and math.isnan(v))


def verdict(lo: float, hi: float, baseline: float, support_if_higher: bool = True) -> str:
    """'supported' if the 95% CI lies entirely on the claimed side of the baseline, 'not_supported' if it
    lies entirely on the opposite side, otherwise 'inconclusive' (CI overlaps the baseline)."""
    if _nan(lo) or _nan(hi) or _nan(baseline):
        return "inconclusive"
    if lo > baseline:
        return "supported" if support_if_higher else "not_supported"
    if hi < baseline:
        return "not_supported" if support_if_higher else "supported"
    return "inconclusive"


def trade_metrics(r, seed: int = 0) -> dict:
    """Metrics for a sequence of per-trade R multiples (already net of costs), in time order."""
    r = np.asarray(r, float)
    n = len(r)
    if n == 0:
        return {"trades": 0}
    wins = int((r > 0).sum())
    lo, hi = wilson(wins, n)
    gp, gl = r[r > 0].sum(), -r[r < 0].sum()
    eq = np.r_[0.0, np.cumsum(r)]
    dd = float((np.maximum.accumulate(eq) - eq).max())
    m, mlo, mhi = bootstrap_mean(r, seed=seed)
    return {"trades": n, "wins": wins, "win_rate": wins / n, "win_rate_ci95": [lo, hi],
            "avg_R": m, "avg_R_ci95_bootstrap": [mlo, mhi], "expectancy_R": m,
            "total_R": float(r.sum()),
            "profit_factor": (float(gp / gl) if gl > 0 else float("inf")),
            "max_drawdown_R": dd}


def r4(x):
    """Round floats recursively for JSON output (4 dp)."""
    if isinstance(x, dict):
        return {k: r4(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [r4(v) for v in x]
    if isinstance(x, (np.floating, float)):
        x = float(x)
        return x if (math.isnan(x) or math.isinf(x)) else round(x, 4)
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.bool_):
        return bool(x)
    return x


def apply_bh(df, tests, alpha: float = 0.05):
    """Benjamini-Hochberg across ALL (p-column, verdict-column) pairs of one results table jointly
    (one family per test module). Adds q_bh_<verdict> and <verdict>_bh columns; the latter keeps a
    'supported' / 'not_supported' verdict only if its q < alpha, else 'inconclusive'."""
    allp = np.concatenate([df[p].to_numpy(float) for p, _ in tests])
    q = bh(allp)
    n = len(df)
    for k, (p, v) in enumerate(tests):
        qq = q[k * n:(k + 1) * n]
        df["q_bh_" + v] = qq
        df[v + "_bh"] = [vv if (vv != "inconclusive" and not np.isnan(x) and x < alpha) else "inconclusive"
                         for vv, x in zip(df[v], qq)]
    return df


def bh(pvals) -> np.ndarray:
    """Benjamini-Hochberg adjusted p-values (q-values); NaNs stay NaN."""
    p = np.asarray(pvals, float)
    q = np.full_like(p, np.nan)
    ok = ~np.isnan(p)
    pv = p[ok]
    m = len(pv)
    if m == 0:
        return q
    order = np.argsort(pv)
    ranked = pv[order] * m / np.arange(1, m + 1)
    ranked = np.minimum.accumulate(ranked[::-1])[::-1]
    out = np.empty(m)
    out[order] = np.minimum(ranked, 1.0)
    q[ok] = out
    return q
