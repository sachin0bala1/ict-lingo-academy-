"""Export real candle windows with mechanically detected annotations for the app's exercises.

Output: results/exercise_candidates/<id>.json plus index.json.
Each file: symbol, interval, timezone, source file + sha256, the selection rule, `candles` (context
shown to the learner, ET ISO timestamps, OHLCV), `reveal_candles` (what happened next), an
`annotation` whose indices point into `candles`, and the mechanical `outcome`.

Selection is deterministic and outcome-blind: events are sorted by time and taken at evenly spaced
positions, so wins and failures appear in their natural proportion (no cherry-picking).
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

from .config import EXERCISE_DIR, MANIFEST
from .data import atr, load
from .detect import fvgs, pivots, zigzag_legs
from .fvg import touch_hold

CTX, REVEAL = 30, 20


def _sha(symbol, interval):
    man = json.loads(MANIFEST.read_text())
    for f in man["files"]:
        if f["symbol"] == symbol and f["interval"] == interval:
            return f["file"], f["sha256"]
    return None, None


def _candles(df, a, b):
    out = []
    for t, r in df.iloc[a:b].iterrows():
        out.append({"t": t.isoformat(), "o": float(r.open), "h": float(r.high), "l": float(r.low),
                    "c": float(r.close), "v": float(r.volume)})
    return out


def _even(items, k):
    if len(items) <= k:
        return list(items)
    pos = np.floor((np.arange(k) + 0.5) * len(items) / k).astype(int)  # centres of k equal slices
    return [items[p] for p in pos]


def _base(cat, symbol, interval, df, a, b, c_end, rule, id_idx=None):
    f, sha = _sha(symbol, interval)
    id_idx = (c_end - 1) if id_idx is None else id_idx
    return {"id": f"{cat}_{symbol.replace('=', '')}_{interval}_{df.index[id_idx].strftime('%Y%m%dT%H%M')}",
            "category": cat, "symbol": symbol, "interval": interval, "timezone": "America/New_York",
            "timestamp_convention": "bar open time", "source": "Yahoo Finance via yfinance",
            "raw_file": f, "raw_sha256": sha, "selection_rule": rule,
            "candles": _candles(df, a, c_end), "reveal_candles": _candles(df, c_end, b)}


def fvg_examples(symbol, interval, k):
    df = load(symbol, interval)
    h, l, c = (df[x].to_numpy() for x in ("high", "low", "close"))
    ev = fvgs(df, interval)
    ev = ev[(ev["size"] >= ev["atr"]) & (ev["i"] > CTX) & (ev["i"] + 75 < len(df))]
    ev = ev[df["minute"].to_numpy()[ev["i"]] >= 7 * 60]  # daytime examples are more readable
    ev = ev[df["minute"].to_numpy()[ev["i"]] < 16 * 60]
    rule = ("3-candle FVG (bull: low[i] > high[i-2]; bear: high[i] < low[i-2]) with gap >= 1 x ATR14, "
            "third candle 07:00-16:00 ET; evenly spaced in time, outcome-blind")
    out = []
    for e in _even(list(ev.itertuples(index=False)), k):
        i = int(e.i)
        a, cend, b = i - CTX + 3, i + 1, i + 1 + REVEAL
        tch, hold = touch_hold(h, l, c, i, int(e.dir), e.ce, e.far, e.ce + e.dir * e.size / 2, 20)
        x = _base("fvg", symbol, interval, df, a, b, cend, rule)
        x["annotation"] = {"type": "FVG", "direction": "bullish" if e.dir == 1 else "bearish",
                           "candle_indices": [i - 2 - a, i - 1 - a, i - a], "top": float(e.top),
                           "bottom": float(e.bottom), "ce": float(e.ce), "size_atr": float(e.size / e.atr)}
        x["outcome"] = {"ce_touched_within_20_bars": bool(tch),
                        "held_to_plus_1R_before_close_beyond_far_edge": (None if tch == 0 or hold == -1 else bool(hold == 1))}
        out.append(x)
    return out


def sweep_examples(symbol, k_mss, k_nomss):
    """15m: sweep of previous-day high/low between 02:00-12:00 ET with close back inside, then
    market-structure shift (close beyond the latest confirmed n=2 swing in the reversal direction
    within 12 bars)."""
    iv = "15m"
    df = load(symbol, iv)
    h, l, c = (df[x].to_numpy() for x in ("high", "low", "close"))
    mins, td = df["minute"].to_numpy(), df["tday"].to_numpy()
    days = sorted(df["tday"].unique())
    pv = pivots(df, 2)
    evs = []
    for k in range(1, len(days)):
        prev, d = days[k - 1], days[k]
        pix = np.nonzero(td == prev)[0]
        ix = np.nonzero(td == d)[0]
        if len(pix) < 60 or len(ix) < 60:
            continue
        pdh, pdl = h[pix].max(), l[pix].min()
        taken = {1: False, -1: False}
        for j in ix:
            for side, lvl in ((1, pdh), (-1, pdl)):
                if taken[side]:
                    continue
                beyond = h[j] > lvl if side == 1 else l[j] < lvl
                if not beyond:
                    continue
                taken[side] = True
                inside = c[j] <= lvl if side == 1 else c[j] >= lvl
                if not (120 <= mins[j] < 720) or not inside or j < CTX or j + 25 >= len(df):
                    continue
                # latest swing in the reversal direction confirmed by bar j
                want = -1 if side == 1 else 1
                cand = pv[(pv["conf"] <= j) & (pv["type"] == want)]
                if cand.empty:
                    continue
                sw = cand.iloc[-1]
                mss = None
                for m in range(j + 1, min(j + 13, len(df))):
                    if (side == 1 and c[m] < sw.price) or (side == -1 and c[m] > sw.price):
                        mss = m
                        break
                evs.append((j, side, lvl, int(sw.k), float(sw.price), mss))
    rule = ("15m: first bar of the day (02:00-12:00 ET) trading beyond the previous Globex day's "
            "high/low and closing back inside; MSS = first close beyond the latest confirmed fractal "
            "swing (n=2) in the reversal direction within 12 bars. Evenly spaced, outcome-blind.")
    out = []
    with_mss = [e for e in evs if e[5] is not None]
    without = [e for e in evs if e[5] is None]
    for e in _even(with_mss, k_mss) + _even(without, k_nomss):
        j, side, lvl, swk, swp, mss = e
        a = j - CTX + 5
        cend = (mss + 1) if mss is not None else j + 6
        b = cend + REVEAL
        x = _base("sweep_mss", symbol, iv, df, a, b, cend, rule)
        x["annotation"] = {"type": "liquidity_sweep", "swept_level": "PDH" if side == 1 else "PDL",
                           "level_price": float(lvl), "sweep_index": j - a,
                           "reference_swing_index": (swk - a) if swk >= a else None,
                           "reference_swing_price": swp, "mss_index": (mss - a) if mss is not None else None}
        rev = -side
        fut = slice(cend, min(b, len(df)))
        x["outcome"] = {"expected_direction": "down" if rev == -1 else "up",
                        "close_change_over_reveal": float(c[min(b, len(df)) - 1] - c[cend - 1]),
                        "max_favourable_points": float((c[cend - 1] - l[fut].min()) if rev == -1 else (h[fut].max() - c[cend - 1])),
                        "max_adverse_points": float((h[fut].max() - c[cend - 1]) if rev == -1 else (c[cend - 1] - l[fut].min()))}
        out.append(x)
    return out


def silver_bullet_examples(trades: pd.DataFrame, k):
    t = trades[(trades["fill_model"] == "touch_unrounded") & (trades["entry_mode"] == "CE")
               & (trades["exit_mode"] == "12:00") & (trades["filled"] == True)]  # noqa: E712
    t = t[t["symbol"].isin(["ES=F", "NQ=F"])].sort_values(["tday", "symbol"])
    rule = ("Silver Bullet primary rule (see src/silver_bullet.py): DOL = untaken PDH/PDL, first FVG "
            "10:00-11:00 ET in DOL direction, limit at CE, stop beyond first candle, 2R target, exit 12:00. "
            "Filled trades, evenly spaced in time, outcome-blind. `candles` end at the FILL bar "
            "(inclusive); everything after the fill is in `reveal_candles`, so the outcome is not "
            "visible in the context.")
    out = []
    for r in _even(list(t.itertuples(index=False)), k):
        df = load(r.symbol, "5m")
        ts = df.index
        a = int(np.searchsorted(ts, pd.Timestamp(f"{r.tday} 09:30", tz=ts.tz)))
        i = int(np.searchsorted(ts, pd.Timestamp(r.fvg_bar_et)))
        f = int(np.searchsorted(ts, pd.Timestamp(r.fill_bar_et)))
        cend = f + 1  # context ends at the fill bar (round 1 ran to 11:00 and leaked the outcome)
        b = int(np.searchsorted(ts, pd.Timestamp(f"{r.tday} 12:00", tz=ts.tz)))
        id_idx = int(np.searchsorted(ts, pd.Timestamp(f"{r.tday} 10:55", tz=ts.tz)))  # keep round-1 ids
        x = _base("silver_bullet", r.symbol, "5m", df, a, b, cend, rule, id_idx=id_idx)
        x["annotation"] = {"type": "silver_bullet", "direction": "long" if r.dir == 1 else "short",
                           "draw_on_liquidity": r.dol, "fvg_candle_indices": [i - 2 - a, i - 1 - a, i - a],
                           "entry": float(r.entry), "stop": float(r.stop), "target": float(r.target),
                           "fill_index": f - a}
        x["outcome"] = {"R_gross": float(r.R_gross), "R_net_after_costs": float(r.R_net),
                        "result": "win" if r.R_net > 0 else "loss"}
        out.append(x)
    return out


def ote_examples(symbol, k):
    iv = "15m"
    df = load(symbol, iv)
    h, l = df["high"].to_numpy(), df["low"].to_numpy()
    legs = zigzag_legs(df, 3, 2.0)
    sel = []
    for lg in legs.itertuples(index=False):
        if lg.start_k < 5 or lg.conf + 40 >= len(df):
            continue
        e_px, d, size = lg.end_price, lg.dir, lg.size
        lv = lambda f: e_px - d * f * size  # noqa: E731
        entry = None
        for j in range(lg.conf + 1, min(lg.conf + 60, len(df))):
            if (d == 1 and h[j] > e_px) or (d == -1 and l[j] < e_px):
                break
            if (d == 1 and l[j] <= lv(0.62)) or (d == -1 and h[j] >= lv(0.62)):
                entry = j
                break
        if entry is not None:
            sel.append((lg, entry))
    rule = ("15m displacement leg (causal zigzag, fractal n=3, leg >= 2 x ATR14) whose retracement "
            "reaches the 0.62 level (OTE band 0.62-0.79) after the leg is confirmed. Evenly spaced, outcome-blind.")
    out = []
    for lg, entry in _even(sel, k):
        a = max(lg.start_k - 8, 0)
        cend = entry + 1
        b = cend + REVEAL + 10
        x = _base("ote", symbol, iv, df, a, b, cend, rule)
        e_px, d, size = lg.end_price, lg.dir, lg.size
        x["annotation"] = {"type": "OTE", "leg_direction": "up" if d == 1 else "down",
                           "leg_start_index": lg.start_k - a, "leg_end_index": lg.end_k - a,
                           "leg_start_price": float(lg.start_price), "leg_end_price": float(e_px),
                           "fib_levels": {str(f): float(e_px - d * f * size) for f in (0.38, 0.5, 0.62, 0.705, 0.79)},
                           "entry_index": entry - a}
        first = "neither"
        for j in range(cend, min(b, len(df))):
            brk = (l[j] <= lg.start_price) if d == 1 else (h[j] >= lg.start_price)
            ret = (h[j] >= e_px) if d == 1 else (l[j] <= e_px)
            if brk:  # same-bar conflict -> counted as break (conservative, as in src/ote.py)
                first = "leg_start_broken_first"
                break
            if ret:
                first = "leg_end_retested_first"
                break
        x["outcome"] = {"first_event_in_reveal": first}
        out.append(x)
    return out


def killzone_examples(symbol, k):
    iv = "15m"
    df = load(symbol, iv)
    days = [d for d, g in df.groupby("tday") if len(g) >= 88]
    rule = "Complete 15m Globex day; day high/low bars marked with their ET time. Evenly spaced days."
    out = []
    for d in _even(days, k):
        ix = np.nonzero(df["tday"].to_numpy() == d)[0]
        a, b = int(ix[0]), int(ix[-1]) + 1
        x = _base("killzone_day", symbol, iv, df, a, b, b, rule)
        g = df.iloc[a:b]
        ih, il = int(g["high"].to_numpy().argmax()), int(g["low"].to_numpy().argmin())
        x["annotation"] = {"type": "day_extremes", "high_index": ih, "low_index": il,
                           "high_time_et": g.index[ih].strftime("%H:%M"), "low_time_et": g.index[il].strftime("%H:%M"),
                           "killzones_et": {"Asia": "20:00-00:00", "London": "02:00-05:00",
                                            "NY AM": "07:00-10:00 / 08:30-11:00", "NY PM": "13:30-16:00"}}
        x["outcome"] = {}
        out.append(x)
    return out


def run(sb_trades: pd.DataFrame) -> list[dict]:
    EXERCISE_DIR.mkdir(parents=True, exist_ok=True)
    for old in EXERCISE_DIR.glob("*.json"):
        old.unlink()
    items = []
    items += fvg_examples("ES=F", "5m", 3) + fvg_examples("NQ=F", "5m", 3)
    items += fvg_examples("ES=F", "15m", 1) + fvg_examples("NQ=F", "15m", 1)
    items += sweep_examples("ES=F", 3, 1) + sweep_examples("NQ=F", 3, 1)
    items += silver_bullet_examples(sb_trades, 6)
    items += ote_examples("ES=F", 3) + ote_examples("NQ=F", 3)
    items += killzone_examples("ES=F", 2) + killzone_examples("NQ=F", 2)
    index = []
    for it in items:
        (EXERCISE_DIR / f"{it['id']}.json").write_text(json.dumps(it, indent=1, default=_np))
        index.append({"id": it["id"], "category": it["category"], "symbol": it["symbol"],
                      "interval": it["interval"], "first_bar": it["candles"][0]["t"],
                      "n_candles": len(it["candles"]), "n_reveal": len(it["reveal_candles"]),
                      "outcome": it["outcome"]})
    (EXERCISE_DIR / "index.json").write_text(json.dumps(index, indent=1, default=_np))
    return index


def _np(o):
    """JSON fallback for numpy scalars."""
    if hasattr(o, "item"):
        return o.item()
    raise TypeError(type(o))
