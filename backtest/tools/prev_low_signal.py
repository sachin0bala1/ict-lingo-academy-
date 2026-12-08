"""
prev_low_signal.py - "Close below previous-day low -> buy" setup for ES / NQ (daily bars).

STATUS: this rule FAILED pre-registered validation (backtest/prereg/meanrev_v1.md,
results in backtest/results/meanrev/). It is provided for study, not for trading.
Not financial advice.

Rule
  Setup : today's close < yesterday's low
  Entry : buy at today's close
  Exit  : sell at the close HOLD days later (default 1)
  Filter: optional, only take signals when close > 200-day SMA (--sma200)
  One position at a time; trades spanning a quarterly futures roll are skipped.

Usage
  pip install yfinance pandas numpy
  python prev_low_signal.py                       # ES=F, full history
  python prev_low_signal.py --symbol NQ=F --hold 3 --sma200
"""

from __future__ import annotations

import argparse

import numpy as np
import pandas as pd
import yfinance as yf

# Futures specs: point value ($ per point), tick size, round-trip commission ($)
SPECS = {
    "ES=F": {"point_value": 50.0, "tick": 0.25, "commission_rt": 4.50},
    "NQ=F": {"point_value": 20.0, "tick": 0.25, "commission_rt": 4.50},
}


def load_daily(symbol: str, start: str) -> pd.DataFrame:
    df = yf.download(symbol, start=start, interval="1d", auto_adjust=False, progress=False)
    if df.empty:
        raise SystemExit(f"No data for {symbol}")
    if isinstance(df.columns, pd.MultiIndex):           # newer yfinance returns (field, ticker)
        df.columns = df.columns.get_level_values(0)
    df = df[["Open", "High", "Low", "Close"]].dropna()
    df.index = pd.to_datetime(df.index).tz_localize(None).normalize()
    df = df[df["High"] > df["Low"]]                      # drop single-print / bad bars
    today_et = pd.Timestamp.now(tz="America/New_York").normalize().tz_localize(None)
    if df.index[-1] >= today_et:                         # drop today's still-forming bar
        df = df.iloc[:-1]
    return df


def near_roll(start: pd.Timestamp, end: pd.Timestamp, pad_days: int = 3) -> bool:
    """True if [start, end] overlaps +/-pad_days around a quarterly 3rd Friday (contract roll)."""
    for year in range(start.year, end.year + 1):
        for month in (3, 6, 9, 12):
            first = pd.Timestamp(year=year, month=month, day=1)
            third_friday = first + pd.Timedelta(days=(4 - first.weekday()) % 7 + 14)
            lo, hi = third_friday - pd.Timedelta(days=pad_days), third_friday + pd.Timedelta(days=pad_days)
            if start <= hi and end >= lo:
                return True
    return False


def add_signals(df: pd.DataFrame, use_sma200: bool) -> pd.DataFrame:
    out = df.copy()
    out["prev_low"] = out["Low"].shift(1)
    out["sma200"] = out["Close"].rolling(200).mean()     # uses data up to and including day t only
    out["signal"] = out["Close"] < out["prev_low"]
    if use_sma200:
        out["signal"] &= out["Close"] > out["sma200"]
    return out


def backtest(df: pd.DataFrame, hold: int, cost_pts: float, point_value: float) -> pd.DataFrame:
    trades, i, n = [], 0, len(df)
    idx, close, sig = df.index, df["Close"].to_numpy(), df["signal"].to_numpy()
    while i < n - hold:
        if sig[i]:
            j = i + hold
            if not near_roll(idx[i], idx[j]):
                pts = close[j] - close[i] - cost_pts
                trades.append({
                    "entry_date": idx[i].date(), "exit_date": idx[j].date(),
                    "entry": close[i], "exit": close[j],
                    "net_pts": pts, "net_usd": pts * point_value, "net_pct": pts / close[i] * 100,
                })
            i = j + 1            # one position at a time: next signal must come after the exit day
        else:
            i += 1
    return pd.DataFrame(trades)


def baseline_pct(df: pd.DataFrame, hold: int, cost_pts: float, use_sma200: bool) -> float:
    """Average net % of buying on EVERY eligible day with the same hold and costs (index drift baseline)."""
    c = df["Close"]
    fwd = (c.shift(-hold) - c - cost_pts) / c * 100
    exit_dates = pd.Series(df.index, index=df.index).shift(-hold)
    ok = fwd.notna() & ~pd.Series(
        [pd.notna(e) and near_roll(d, e) for d, e in zip(df.index, exit_dates)], index=df.index)
    if use_sma200:
        ok &= c > df["sma200"]
    return float(fwd[ok].mean())


def bootstrap_ci(x: np.ndarray, reps: int = 10_000, seed: int = 7) -> tuple[float, float]:
    rng = np.random.default_rng(seed)
    means = rng.choice(x, size=(reps, len(x)), replace=True).mean(axis=1)
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--symbol", default="ES=F", choices=list(SPECS))
    ap.add_argument("--start", default="2000-01-01")
    ap.add_argument("--hold", type=int, default=1, help="days to hold (exit at close t+hold)")
    ap.add_argument("--sma200", action="store_true", help="only trade when close > 200-day SMA")
    args = ap.parse_args()

    spec = SPECS[args.symbol]
    cost_pts = 2 * spec["tick"] + spec["commission_rt"] / spec["point_value"]   # 1 tick slippage per side + commission

    df = add_signals(load_daily(args.symbol, args.start), args.sma200)
    tr = backtest(df, args.hold, cost_pts, spec["point_value"])
    base = baseline_pct(df, args.hold, cost_pts, args.sma200)

    print(f"\n{args.symbol}  {df.index[0].date()} -> {df.index[-1].date()}  hold={args.hold}d  "
          f"sma200={'on' if args.sma200 else 'off'}  cost={cost_pts:.2f} pts/round trip")
    if tr.empty:
        print("No trades.")
    else:
        x = tr["net_pct"].to_numpy()
        lo, hi = bootstrap_ci(x)
        wins = (tr["net_pts"] > 0).mean()
        equity = tr["net_usd"].cumsum()
        max_dd = float((equity.cummax() - equity).max())
        gross_win = tr.loc[tr.net_usd > 0, "net_usd"].sum()
        gross_loss = -tr.loc[tr.net_usd < 0, "net_usd"].sum()
        print(f"Trades           : {len(tr)}")
        print(f"Win rate         : {wins:.1%}")
        print(f"Avg net / trade  : {x.mean():+.4f}%  (95% CI {lo:+.4f} .. {hi:+.4f})  "
              f"= {tr.net_pts.mean():+.2f} pts = ${tr.net_usd.mean():+,.2f} per contract")
        print(f"Random-day long  : {base:+.4f}%  -> excess {x.mean() - base:+.4f}%  "
              f"(excess CI {lo - base:+.4f} .. {hi - base:+.4f})")
        print(f"Total P&L 1 lot  : ${tr.net_usd.sum():+,.0f}   max drawdown ${max_dd:,.0f}   "
              f"profit factor {gross_win / gross_loss:.2f}")
        verdict = "beats random days" if lo - base > 0 else "NOT distinguishable from buying on random days"
        print(f"Verdict          : {verdict}")
        print("\nLast 5 trades:")
        print(tr.tail(5).to_string(index=False, float_format=lambda v: f"{v:,.2f}"))

    last = df.iloc[-1]
    print(f"\nLatest completed bar {df.index[-1].date()}: close {last.Close:,.2f}, prior low {last.prev_low:,.2f}"
          + (f", SMA200 {last.sma200:,.2f}" if args.sma200 else ""))
    if last.signal:
        print(f"SIGNAL: BUY at the close ({last.Close:,.2f}), exit at the close {args.hold} trading day(s) later")
    else:
        print("SIGNAL: none")


if __name__ == "__main__":
    main()
