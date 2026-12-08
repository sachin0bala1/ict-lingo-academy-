"""Regenerate the synthetic E2E fixtures in this folder (deterministic).

These files are SYNTHETIC test inputs, not market data. Prices are produced by
a fixed formula so the files are reproducible; do not quote them as statistics.

    py -3.12 tests/e2e/fixtures/make_fixtures.py
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
NL = chr(10)  # write LF on every OS


def bars(n, base, step, wiggle):
    out = []
    price = base
    for i in range(n):
        o = price
        c = round(o + (step if i % 3 != 2 else -step * 1.5), 2)
        h = round(max(o, c) + wiggle, 2)
        l = round(min(o, c) - wiggle, 2)
        out.append((o, h, l, c))
        price = c
    return out


def main():
    # Detective / Lab CSV in the layout the legacy parser accepts
    # (positional Date,Open,High,Low,Close; label = last 8 chars of the date cell).
    rows = bars(12, 7300.0, 4.0, 1.5)
    lines = ["# synthetic test fixture, not market data", "Date,Open,High,Low,Close"]
    for i, (o, h, l, c) in enumerate(rows):
        lines.append(f"2026-12-07 {9 + (i * 5) // 60:02d}:{(i * 5) % 60:02d}:00,{o:.2f},{h:.2f},{l:.2f},{c:.2f}")
    (HERE / "synthetic_5m_12bars.csv").write_text("\n".join(lines) + "\n", encoding="utf-8", newline=NL)

    # companion-script (yfinance) layout: tz-aware timestamps (CA-M7 repro)
    lines = ["Datetime,Open,High,Low,Close"]
    for i, (o, h, l, c) in enumerate(rows[:10]):
        lines.append(f"2026-12-07 {9 + (i * 15) // 60:02d}:{(i * 15) % 60:02d}:00-05:00,{o:.2f},{h:.2f},{l:.2f},{c:.2f}")
    (HERE / "yfinance_tz_10bars.csv").write_text("\n".join(lines) + "\n", encoding="utf-8", newline=NL)

    # Binance /api/v3/klines response shape, 32 x 15m bars
    t0 = 1796742000000  # 2026-12-08T14:20:00Z, arbitrary fixed epoch ms
    kl = []
    for i, (o, h, l, c) in enumerate(bars(32, 97000.0, 120.0, 40.0)):
        ot = t0 + i * 900_000
        kl.append([ot, f"{o:.2f}", f"{h:.2f}", f"{l:.2f}", f"{c:.2f}", "12.5", ot + 899_999,
                   "1210000.0", 100, "6.2", "600000.0", "0"])
    (HERE / "klines_btcusdt_15m.json").write_text(json.dumps(kl), encoding="utf-8", newline=NL)


if __name__ == "__main__":
    main()
