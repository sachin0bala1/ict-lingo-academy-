# Pre-registration: "Close below previous-day low" mean-reversion (v1)

Written by the Leader on 2026-12-08 and committed to git **before** any code for this test exists.
The commit hash of this file is the proof of timing. Any change after the first results are produced
must be a new version (v2) with the reason stated; v1 results must still be reported.

## Why this test

In the Phase 1 daily sweep test (`results/03_sweeps_daily.csv`, event `break_low`), ES days that closed
below the previous day's low were followed by an up day 57.8% of the time in both 2000–2012 and
2013–2026 (vs 52.8% / 54.7% on all days). It did not survive the multiple-testing correction (q = 0.36).
Because ES/NQ 2000–2026 daily data has already been looked at, **it is not an independent test**.
The decisive evidence must come from the untouched holdout markets/periods listed below.

## Signal (exact, no discretion)

- Bars: daily OHLC. Day t is a completed trading day.
- **Setup:** `close[t] < low[t-1]`.
- **Entry:** buy at `close[t]` (assumes a market-on-close order; a sensitivity enters at `open[t+1]`).
- **Exits (pre-declared variants):**
  - `X1`: exit at `close[t+1]` (**primary**)
  - `X3`: exit at `close[t+3]`
  - `X5`: exit at `close[t+5]`
  - `XH`: exit at the first close above the previous day's high, max 5 days
- **Filters (pre-declared variants):** `F0` none (**primary**); `F200`: only if `close[t] > SMA200[t]` (trend filter; SMA uses data up to t only).
- No stop-loss in v1 (report maximum adverse excursion per trade instead). No overlapping positions: a new signal while in a trade is ignored.
- Family = 4 exits × 2 filters = 8 variants per market.

## Costs

- ES: $4.50 round-trip commission + 1 tick (0.25 pt) slippage per side → 0.59 pt per round trip (same as `src/config.py`). NQ, YM, RTY: their own tick sizes and point values from CME specs, same commission and 1 tick per side.
- Index data (^GSPC, ^GDAXI) is not tradable: charge the ES-equivalent cost in percentage terms (0.59 pt at the price level of the day, converted to %), and label results "index, cost approximated".

## Data

- **Design / already-seen:** ES=F, NQ=F daily (Yahoo), 2000-09 to 2026-12. Exclude trades whose holding period touches ±3 calendar days of a quarterly 3rd Friday (unadjusted continuous futures roll jumps).
- **Untouched holdouts (decisive):**
  1. `^GSPC` (S&P 500 index) 1950-01-01 to 1999-12-31
  2. `YM=F` (Dow futures), full Yahoo history (roll exclusion as above)
  3. `RTY=F` (Russell 2000 futures), full Yahoo history (roll exclusion as above)
  4. `^GDAXI` (DAX index), full Yahoo history
- Raw files saved under `data/raw/` with sha256 in the manifest, like the existing pipeline. If a holdout cannot be downloaded, report it as missing; do not substitute another market without a v2.

## Baseline and statistics

- **Primary baseline:** unconditional long with the same holding rule, entered on random eligible days of the same market and period (equity indices drift up, so a plain long is positive on average; the signal must beat it, not zero).
- Metrics per variant: trades, win rate (Wilson 95%), average net return per trade in % and in points/$ for futures, bootstrap 95% CI, excess over baseline with bootstrap CI, profit factor, max drawdown, exposure (% of days in market), annualised return/vol of the strategy equity curve, results by decade and in 2008, 2020, 2022.
- Multiple testing: Benjamini–Hochberg across all variants × markets in this test.

## Success criteria (all must hold for "validated")

1. **Design data:** ES `F0/X1` net average return per trade > 0 with bootstrap 95% CI lower bound > 0, and excess over baseline with CI lower bound > 0.
2. **Holdouts:** `F0/X1` excess over baseline is positive in **at least 3 of the 4 holdouts**, and the **pooled holdout** excess (trades from all holdouts combined, day-cluster bootstrap) has a 95% CI lower bound > 0.
3. **No single-period dependence:** excess is positive in at least 2/3 of decades on the design data and on ^GSPC 1950–1999.
4. Criteria 1–2 still hold after BH correction across the family.

If 1–4 hold → "validated (v1)" and the Python signal tool may be built on the exact `F0/X1` rule
(other variants may be shown as information only). If not → "not validated"; report which criterion
failed. Do not tune parameters to rescue it in v1.

## Exploratory (clearly labelled, not used for the decision)

- Intraday timing on ES/NQ 1h data (2.4 years): entry at close vs next open vs first hour; MAE/MFE.
- Depth of the break (close below prior low by >0.5×ATR vs less).
