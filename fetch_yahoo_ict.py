"""
fetch_yahoo_ict.py — Local Yahoo Finance Futures & Index Exporter for ICT Lingo
Usage:
    pip install yfinance
    python fetch_yahoo_ict.py --symbol ES=F --interval 15m --period 5d
    python fetch_yahoo_ict.py --symbol NQ=F --interval 5m --period 2d

Then open ICT Lingo -> Chart Detective (or Validation Lab) -> click "Yahoo / TV CSV"
and select the generated CSV file.
"""

import argparse
import sys

try:
    import yfinance as yf
except ImportError:
    print("Missing dependency. Install it with: pip install yfinance")
    sys.exit(1)


def export_yahoo_csv(symbol: str, interval: str, period: str, out_file: str) -> None:
    print(f"Downloading {symbol} ({interval}, {period}) from Yahoo Finance...")
    df = yf.download(tickers=symbol, interval=interval, period=period, progress=False)

    if df.empty:
        print(f"No data returned for {symbol}. Check the ticker or interval.")
        sys.exit(1)

    # Flatten MultiIndex columns if present in newer yfinance versions
    if hasattr(df.columns, "levels"):
        df.columns = [c[0] for c in df.columns]

    df = df[["Open", "High", "Low", "Close"]].dropna()
    df.index.name = "Date"
    df.to_csv(out_file)
    print(f"Saved {len(df)} bars to {out_file}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Export Yahoo Finance OHLC CSV for ICT Lingo")
    parser.add_argument("--symbol", default="ES=F", help="Ticker (e.g. ES=F, NQ=F, SPY, QQQ, GC=F, EURUSD=X)")
    parser.add_argument("--interval", default="15m", help="Bar interval (1m, 5m, 15m, 1h, 1d)")
    parser.add_argument("--period", default="5d", help="Lookback period (1d, 5d, 1mo, 3mo)")
    parser.add_argument("--out", default="", help="Output CSV filename")
    args = parser.parse_args()

    safe_sym = args.symbol.replace("=", "_").replace("^", "")
    out_path = args.out or f"{safe_sym}_{args.interval}.csv"
    export_yahoo_csv(args.symbol, args.interval, args.period, out_path)
