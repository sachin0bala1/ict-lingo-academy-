"""P3-11: tools/fetch_yahoo_ict.py output format (no network, no yfinance, no pandas).

The pure writer is fed fixed bars and must reproduce tests/fixtures/csv/fetch_tool_output.csv
byte-for-byte. tests/unit/analysis-csv.test.js parses that same file with parseOHLC
(src/analysis/csv.js), so together the two tests prove the tool's output imports into the app.

Regenerate the fixture after an intended format change:
    .venv/Scripts/python tests/content/test_fetch_tool.py --write
"""
from __future__ import annotations

import datetime as dt
import importlib.util
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
TOOL = REPO / "tools" / "fetch_yahoo_ict.py"
FIXTURE = REPO / "tests" / "fixtures" / "csv" / "fetch_tool_output.csv"


def load_tool():
    spec = importlib.util.spec_from_file_location("fetch_yahoo_ict_tool", TOOL)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


fy = load_tool()
EST = dt.timezone(dt.timedelta(hours=-5))
EDT = dt.timezone(dt.timedelta(hours=-4))


def sample_bars():
    """Synthetic bars (not market data) in the shape yfinance returns: tz-aware New York times
    across the 2026-11-01 DST change, quarter-tick prices, one NaN volume, one
    duplicated timestamp (later row wins) and one bad print (open above high) that must be dropped."""
    B = fy.Bar
    return [
        B(dt.datetime(2026, 11, 2, 9, 45, tzinfo=EST), 7302.0, 7307.75, 7300.5, 7306.0, 3100.0),
        B(dt.datetime(2026, 10, 30, 15, 45, tzinfo=EDT), 7300.0, 7305.5, 7298.25, 7304.0, 1200.0),
        B(dt.datetime(2026, 10, 30, 16, 0, tzinfo=EDT), 7304.0, 7309.5, 7302.5, 7308.0, float("nan")),
        B(dt.datetime(2026, 11, 2, 9, 30, tzinfo=EST), 7308.0, 7309.5, 7300.5, 7302.0, 5400.0),
        B(dt.datetime(2026, 11, 2, 9, 30, tzinfo=EST), 7308.0, 7309.5, 7300.5, 7302.25, 5450.0),
        B(dt.datetime(2026, 11, 2, 10, 0, tzinfo=EST), 7300.0, 7277.5, 7270.0, 7275.0, 100.0),
    ]


def build_text():
    bars, dropped = fy.clean(sample_bars(), "drop")
    return fy.rows_to_csv(bars, "15m"), dropped


def test_tool_import_needs_no_yfinance_or_pandas():
    assert "yfinance" not in sys.modules or fy is not None
    src = TOOL.read_text(encoding="utf-8")
    head = src.split('"""', 2)[2]  # module body after the docstring
    top_level_imports = [ln for ln in head.splitlines() if ln.startswith(("import ", "from "))]
    assert not any("yfinance" in ln or "pandas" in ln for ln in top_level_imports), top_level_imports


def test_output_matches_fixture_byte_for_byte():
    text, _ = build_text()
    assert FIXTURE.read_bytes().decode("utf-8") == text


def test_header_keeps_volume_and_times_are_iso_utc():
    text, _ = build_text()
    lines = text.splitlines()
    assert lines[0] == "Datetime,Open,High,Low,Close,Volume"
    times = [ln.split(",")[0] for ln in lines[1:]]
    assert times == ["2026-10-30T19:45:00Z", "2026-10-30T20:00:00Z", "2026-11-02T14:30:00Z",
                     "2026-11-02T14:45:00Z"]
    assert all(t.endswith("Z") for t in times)
    assert lines[1].endswith(",1200")
    assert lines[2].endswith(","), "NaN volume becomes an empty cell"
    assert lines[3].endswith(",7302.25,5450"), "duplicate timestamp: the later row wins"


def test_bad_print_is_dropped_and_reported():
    text, dropped = build_text()
    assert "7277.5" not in text
    assert len(dropped) == 1
    assert dropped[0]["reason"] == "high is below open or close"
    kept, none_dropped = fy.clean(sample_bars(), "keep")
    assert none_dropped == [] and len(kept) == 5


def test_bad_reason_matches_parse_ohlc_rules():
    B, t = fy.Bar, dt.datetime(2026, 1, 2, tzinfo=dt.timezone.utc)
    assert fy.bad_reason(B(t, 1, 2, 0.5, 1.5, 1)) is None
    assert fy.bad_reason(B(t, 1, 0.4, 0.5, 0.45, 1)) == "high is below low"
    assert fy.bad_reason(B(t, 1, 2, 1.2, 1.5, 1)) == "low is above open or close"
    assert fy.bad_reason(B(t, -1, 2, -2, 1, 1)) == "price is zero or negative"
    assert fy.bad_reason(B(t, float("nan"), 2, 0.5, 1, 1)) == "open/high/low/close is not a number"


def test_numbers_round_trip_exactly():
    assert fy.format_number(1.0834499597549438) == "1.0834499597549438"  # float32 noise kept, parser tolerates it
    assert fy.format_number(7300) == "7300.0"
    assert fy.format_volume(1200.0) == "1200" and fy.format_volume(float("nan")) == ""
    assert fy.format_volume(None) == "" and fy.format_volume(12.5) == "12.5"


def test_naive_timestamps_are_refused():
    try:
        fy.iso_utc(dt.datetime(2026, 12, 7, 9, 30))
    except ValueError:
        return
    raise AssertionError("a naive timestamp must not be silently treated as UTC")


def test_daily_bars_use_session_dates():
    bars = [fy.Bar(dt.datetime(2026, 12, 7, tzinfo=EST), 7300.0, 7310.0, 7290.0, 7305.0, 1000.0)]
    assert fy.rows_to_csv(bars, "1d") == "Date,Open,High,Low,Close,Volume\n2026-12-07,7300.0,7310.0,7290.0,7305.0,1000\n"


def test_forming_bar_is_dropped():
    now = dt.datetime(2026, 12, 7, 15, 10, tzinfo=dt.timezone.utc)
    bars = [fy.Bar(dt.datetime(2026, 12, 7, 14, 45, tzinfo=dt.timezone.utc), 1, 2, 0.5, 1.5, 1),
            fy.Bar(dt.datetime(2026, 12, 7, 15, 0, tzinfo=dt.timezone.utc), 1, 2, 0.5, 1.5, 1)]
    kept, n = fy.drop_forming(bars, "15m", now)
    assert n == 1 and [b.ts.minute for b in kept] == [45]
    assert fy.drop_forming(bars, "1d", now) == (bars, 0)


def test_docstring_documents_limits_and_bad_prints():
    doc = fy.__doc__
    for needle in ("yfinance_limits.json", "8 days", "last 30 days", "last 60 days", "last 730 days",
                   "open 7300.0 above high 7277.5", "stale", "Volume is kept", "UTC"):
        assert needle in doc, needle


if __name__ == "__main__":
    if "--write" in sys.argv:
        FIXTURE.write_bytes(build_text()[0].encode("utf-8"))
        print(f"wrote {FIXTURE}")
