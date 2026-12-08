# ICT Lingo — Smart Money Concepts & Risk Management Academy

A Duolingo-style interactive web app for learning authentic ICT (Inner Circle Trader), Smart Money Concepts (SMC), and institutional risk management.

## Features
- **5 Progressive Units (Beginner to Pro):** Liquidity & Market Structure, PD Arrays & OTE, Killzones & Power of 3, 2022 Model & SMT Divergence, and Institutional Risk Management & Expectancy.
- **Per-Step Concept Guide:** Every lesson step includes an expandable Concept Briefing with rules, formulas, invalidation criteria, and source links.
- **Chart Detective:** Live public crypto feed (`5m`, `15m`, `1h`) + Yahoo Finance / TradingView CSV import with clickable candle diagnostics ("Why did price reverse here?"), X-Ray overlays, and Quiz Mode.
- **Validation Lab:** Blind bar-by-bar replay with automated FVG (`BISI`/`SIBI`) & `BSL`/`SSL` detection and a Paper Trade Expectancy Scorecard.
- **ICT Vault & Risk Calculator:** Quick-reference EST Killzones, PD Array rules, and an interactive Futures Position Size & Drawdown Calculator (`ES`, `MES`, `NQ`, `MNQ`).

## Local Yahoo Finance Exporter
To export live Yahoo Finance futures data (`ES=F`, `NQ=F`, `SPY`, etc.) into CSV for **Chart Detective** or **Validation Lab**:
```bash
pip install yfinance
python fetch_yahoo_ict.py --symbol ES=F --interval 15m --period 5d
```

## Deploying to GitHub Pages
1. Upload `index.html`, `fetch_yahoo_ict.py`, and `README.md` to a GitHub repository.
2. Go to **Settings → Pages**, select the `main` branch (`/ (root)`), and save.
