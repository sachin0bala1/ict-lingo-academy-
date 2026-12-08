"""Content tests (PLAN §3.4 tier 2): JSON Schema + G3 invariants + source cross-references.

Run from the repo root:   .venv/Scripts/python -m pytest tests/content
No browser or server is needed. Known violations are strict xfails listed in
known_violations.py, each tied to a docs/ledger/issues.json id.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))


def pytest_configure(config):
    # tests/pytest.ini runs with --strict-markers; register the content marker here so
    # this folder owns it.
    config.addinivalue_line("markers", "ledger(id): issue id in docs/ledger/issues.json (e.g. ledger('CU-06'))")
