"""Mechanical, lookahead-free pattern detectors shared by the tests and the exercise exporter."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .data import atr, contiguous


def fvgs(df: pd.DataFrame, interval: str) -> pd.DataFrame:
    """3-candle Fair Value Gaps.

    Bullish at bar i : low[i]  > high[i-2]  -> zone [high[i-2], low[i]]
    Bearish at bar i : high[i] < low[i-2]   -> zone [high[i], low[i-2]]
    Known at the CLOSE of bar i. Bars i-2, i-1, i must be contiguous (no session/weekend gap inside).
    Columns: i, dir (+1 bull / -1 bear), top, bottom, ce (50%), size, atr, near (edge price returns to
    first), far (edge whose violation invalidates), c1_ext (first candle's low for bull / high for bear).
    """
    h, l = df["high"].to_numpy(), df["low"].to_numpy()
    cont = contiguous(df, interval)
    a = atr(df)
    out = []
    for i in range(2, len(df)):
        if not (cont[i] and cont[i - 1]):
            continue
        if l[i] > h[i - 2]:
            out.append((i, 1, l[i], h[i - 2], l[i - 2]))
        elif h[i] < l[i - 2]:
            out.append((i, -1, l[i - 2], h[i], h[i - 2]))
    ev = pd.DataFrame(out, columns=["i", "dir", "top", "bottom", "c1_ext"])
    ev["ce"] = (ev["top"] + ev["bottom"]) / 2
    ev["size"] = ev["top"] - ev["bottom"]
    ev["atr"] = a[ev["i"].to_numpy()] if len(ev) else []
    ev["near"] = np.where(ev["dir"] == 1, ev["top"], ev["bottom"])
    ev["far"] = np.where(ev["dir"] == 1, ev["bottom"], ev["top"])
    return ev


def pivots(df: pd.DataFrame, n: int = 3) -> pd.DataFrame:
    """Fractal swing points. Swing high at k if high[k] > max(high[k-n:k]) and >= max(high[k+1:k+n+1]).
    CONFIRMED (usable) only at the close of bar k+n -> column `conf`."""
    h, l = df["high"].to_numpy(), df["low"].to_numpy()
    out = []
    for k in range(n, len(df) - n):
        if h[k] > h[k - n:k].max() and h[k] >= h[k + 1:k + n + 1].max():
            out.append((k, k + n, 1, h[k]))
        if l[k] < l[k - n:k].min() and l[k] <= l[k + 1:k + n + 1].min():
            out.append((k, k + n, -1, l[k]))
    pv = pd.DataFrame(out, columns=["k", "conf", "type", "price"])
    return pv.sort_values(["conf", "k"]).reset_index(drop=True)


def zigzag_legs(df: pd.DataFrame, n: int = 3, min_atr: float = 2.0) -> pd.DataFrame:
    """Causal zigzag legs from confirmed pivots, processed in confirmation order.

    A leg is emitted when a pivot of the opposite type to the last kept pivot is confirmed.
    Consecutive same-type pivots: keep the more extreme one (no leg emitted).
    Displacement filter: |leg| >= min_atr * ATR14 measured at the leg's end bar.
    dir=+1: up-leg (low->high), retracement is downward. dir=-1: down-leg.
    """
    pv = pivots(df, n)
    a = atr(df)
    legs, last = [], None
    for row in pv.itertuples(index=False):
        if last is None:
            last = row
            continue
        if row.type == last.type:
            if (row.type == 1 and row.price > last.price) or (row.type == -1 and row.price < last.price):
                last = row
            continue
        if row.k > last.k:
            size = abs(row.price - last.price)
            if not np.isnan(a[row.k]) and size >= min_atr * a[row.k]:
                legs.append({"start_k": last.k, "end_k": row.k, "conf": row.conf,
                             "dir": 1 if row.type == 1 else -1,
                             "start_price": last.price, "end_price": row.price, "size": size,
                             "atr": a[row.k]})
        last = row
    return pd.DataFrame(legs)


def race(h, l, c, start, stop_excl, side, target, stop_level, stop_on_close=False, flag_ambiguous=False):
    """Walk bars [start, stop_excl) for a position in direction `side` (+1 long / -1 short).

    Returns (outcome, j): outcome 1 = target reached first, 0 = stop first, -1 = unresolved.
    Conservative: if target and stop are both possible in the same bar, the stop wins
    (or, with flag_ambiguous=True, outcome 2 = 'ambiguous' is returned instead).
    stop_on_close=True: stop triggers only when a bar CLOSES beyond stop_level.
    """
    n = min(stop_excl, len(h))
    for j in range(start, n):
        if side == 1:
            hit_stop = (c[j] < stop_level) if stop_on_close else (l[j] <= stop_level)
            hit_tgt = h[j] >= target
        else:
            hit_stop = (c[j] > stop_level) if stop_on_close else (h[j] >= stop_level)
            hit_tgt = l[j] <= target
        if hit_stop and hit_tgt and flag_ambiguous:
            return 2, j
        if hit_stop:
            return 0, j
        if hit_tgt:
            return 1, j
    return -1, -1


def bars_to_synthetic(df: pd.DataFrame, rng: np.random.Generator, mode: str = "permute") -> pd.DataFrame:
    """Build a synthetic OHLC series from the real bars (null model for pattern baselines).

    Each bar is decomposed into (gap from previous close, body, upper wick, lower wick).
    mode='permute': bars are shuffled in time (destroys any serial structure, keeps the bar-size set).
    mode='signflip': bars keep their time position but each is mirrored with prob. 0.5 (keeps the
    volatility-by-time profile, removes direction).
    Index/session columns of the original are kept so time-of-day filters still work.
    """
    o, h, l, c = (df[x].to_numpy() for x in ("open", "high", "low", "close"))
    pc = np.r_[o[0], c[:-1]]
    gap, body = o - pc, c - o
    up, dn = h - np.maximum(o, c), np.minimum(o, c) - l
    idx = np.arange(len(df))
    if mode == "permute":
        idx = rng.permutation(len(df))
        gap, body, up, dn = gap[idx], body[idx], up[idx], dn[idx]
    else:
        s = rng.choice([-1.0, 1.0], size=len(df))
        gap, body = gap * s, body * s
        up, dn = np.where(s > 0, up, dn), np.where(s > 0, dn, up)
    # Additive reconstruction: open_t = close_{t-1} + gap_t, close_t = open_t + body_t.
    steps = gap + body
    steps[0] = body[0]
    sc = o[0] + np.cumsum(steps)
    so = sc - body
    out = df.copy()
    out["open"], out["close"] = so, sc
    out["high"] = np.maximum(so, sc) + up
    out["low"] = np.minimum(so, sc) - dn
    return out
