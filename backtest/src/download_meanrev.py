"""Download the HOLDOUT daily series required by prereg/meanrev_v1.md into data/raw/.

Run from backtest/:  .venv/Scripts/python -m src.download_meanrev
This is the ONLY network step of the mean-reversion test. `src.meanrev_run` works purely from saved files.

The new files are recorded in a SEPARATE manifest, data/raw/manifest_meanrev.json, so that the Phase 1
manifest (data/raw/manifest.json, read by run_all / exercises / make_report) and therefore every Phase 1
output stay byte-identical. ES=F / NQ=F daily files are NOT re-downloaded: the already-saved files listed
in data/raw/manifest.json are reused (their sha256 is re-verified by src.meanrev_run).

^GSPC is downloaded with period="max" (the prereg holdout window 1950-01-01..1999-12-31 is a subset; the
later years are used only to convert the ES-equivalent index cost for ^GDAXI into percent, see meanrev.py).
"""
from __future__ import annotations

import datetime as dt
import json
import sys

import yfinance as yf

from .config import RAW_DIR
from .download import fetch, fname, sha256

MANIFEST_MR = RAW_DIR / "manifest_meanrev.json"
HOLDOUT_DOWNLOADS = [("^GSPC", "1d", "max"), ("YM=F", "1d", "max"), ("RTY=F", "1d", "max"), ("^GDAXI", "1d", "max")]


def main() -> int:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    manifest = {"source": "Yahoo Finance via yfinance", "yfinance_version": yf.__version__,
                "purpose": "holdout data for prereg/meanrev_v1.md (pre-registration commit af35ffb)",
                "timestamp_convention": "daily: exchange session date (exchange-local)",
                "files": [], "missing": []}
    for sym, iv, per in HOLDOUT_DOWNLOADS:
        ts = dt.datetime.now(dt.timezone.utc)
        try:
            df = fetch(sym, iv, per)
        except Exception as e:  # noqa: BLE001
            manifest["missing"].append({"symbol": sym, "error": repr(e)[:300]})
            print(f"WARNING: download failed for {sym}: {e!r}", file=sys.stderr)
            continue
        if df.empty:
            manifest["missing"].append({"symbol": sym, "error": "empty response"})
            print(f"WARNING: no data for {sym}", file=sys.stderr)
            continue
        path = RAW_DIR / fname(sym, iv)
        df.to_csv(path)
        rec = {"symbol": sym, "interval": iv, "period_requested": per, "file": path.name,
               "downloaded_at_utc": ts.isoformat(), "first_bar": str(df.index[0]),
               "last_bar": str(df.index[-1]), "rows": int(len(df)), "sha256": sha256(path)}
        manifest["files"].append(rec)
        print(rec)
    MANIFEST_MR.write_text(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
