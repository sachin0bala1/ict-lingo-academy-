CSV fixtures for tests/unit/analysis-csv.test.js and tests/content/test_fetch_tool.py.
Every file here is SYNTHETIC test data (not market data). Prices only imitate the shape of
real exports: yfinance DataFrame.to_csv() with a tz-aware index, a TradingView chart export
(unix seconds), a newest-first export, FX with float32 noise (5 dp), JPY (3 dp), bad rows,
and fetch_tool_output.csv, the exact output format of tools/fetch_yahoo_ict.py (regenerated
and compared byte-for-byte by tests/content/test_fetch_tool.py).
