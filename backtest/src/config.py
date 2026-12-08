"""Central configuration: paths, symbols, contract specs, cost model, session times (all ET).

No value here was optimised on results. Caveat (fix round 1): there is no pre-registration or git
history proving when values were set; the stale-open 8 x ATR rule (data.py), the FVG 2 x cost filter
(fvg.py), the tick/trade-through Silver Bullet sensitivity, the Judas bar-0 fix and the "meaningful
effect" thresholds (stats.MEANINGFUL) were added AFTER seeing first-run outputs.
"""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "data" / "raw"
RESULTS_DIR = ROOT / "results"
EXERCISE_DIR = RESULTS_DIR / "exercise_candidates"
MANIFEST = RAW_DIR / "manifest.json"

TZ = "America/New_York"

# (symbol, interval, yfinance period). Periods are the max yfinance allowed when verified
# empirically on 2026-12-08 (see results/yfinance_limits.json).
DOWNLOADS = [
    (sym, iv, per)
    for sym in ("ES=F", "NQ=F", "EURUSD=X")
    for iv, per in (("5m", "60d"), ("15m", "60d"), ("1h", "730d"), ("1d", "max"))
]

FUTURES = ("ES=F", "NQ=F")
INTRADAY_SYMBOLS = ("ES=F", "NQ=F", "EURUSD=X")

# Contract specs and a deliberately conservative cost model.
#   ES: tick 0.25 = $12.50, $50/pt. NQ: tick 0.25 = $5, $20/pt.
#   Commission $4.50 round turn + 1 tick slippage per side (2 ticks round trip).
#   EURUSD (spot proxy, not a futures contract): assumed 1.0 pip round-trip all-in cost (assumption).
SPECS = {
    "ES=F": {"tick": 0.25, "point_value": 50.0, "commission_rt": 4.50, "slip_ticks_per_side": 1},
    "NQ=F": {"tick": 0.25, "point_value": 20.0, "commission_rt": 4.50, "slip_ticks_per_side": 1},
    "EURUSD=X": {"tick": 0.00001, "point_value": 1.0, "commission_rt": 0.0, "slip_ticks_per_side": 5},
}


def cost_points(symbol: str) -> float:
    """Round-trip cost expressed in price points (commission + slippage both sides)."""
    s = SPECS[symbol]
    return s["commission_rt"] / s["point_value"] + 2 * s["slip_ticks_per_side"] * s["tick"]


# Sessions / killzones in ET, as (start, end) "HH:MM", end exclusive.
KILLZONES = {
    "Asia 20:00-00:00": ("20:00", "24:00"),
    "London 02:00-05:00": ("02:00", "05:00"),
    "NY AM 07:00-10:00": ("07:00", "10:00"),
    "NY AM 08:30-11:00": ("08:30", "11:00"),
    "NY PM 13:30-16:00": ("13:30", "16:00"),
}

# Globex trading day: 18:00 ET (previous calendar day) -> 17:00 ET. Labelled by the calendar date it ends on.
GLOBEX_DAY_START_HOUR = 18

SEED = 20261208
