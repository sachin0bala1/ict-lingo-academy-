"""Self-tests for tests/run_unit.py (P2-05): it must exit non-zero on every kind
of failure, with both engines. Fixtures live in ./fixtures and are passed with
--files (paths relative to tests/unit/), so they never run in the normal suite.
"""
import subprocess
import sys
from pathlib import Path

import pytest

TESTS = Path(__file__).resolve().parent.parent
RUNNER = TESTS / "run_unit.py"
FIX = "../harness_selftest/fixtures/"
ENGINES = ["playwright", "dump-dom"]


def run(*args, timeout=180):
    proc = subprocess.run([sys.executable, str(RUNNER), "--quiet", *args],
                          capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    return proc.returncode, proc.stdout + proc.stderr


@pytest.mark.parametrize("engine", ENGINES)
def test_passing_file_exits_0(engine):
    code, out = run("--engine", engine, "--files", FIX + "passing.test.js")
    assert code == 0, out
    assert "ALL PASS 2/2" in out


@pytest.mark.parametrize("engine", ENGINES)
def test_deliberately_failing_test_exits_1(engine):
    code, out = run("--engine", engine, "--files", FIX + "failing.test.js")
    assert code == 1, out
    assert "FAILED 1/2" in out
    assert "deliberately fails" in out and "expected 5, got 4" in out


def test_one_failure_among_passing_files_still_fails():
    code, out = run("--files", f"harness.test.js,{FIX}failing.test.js")
    assert code == 1, out
    assert out.startswith("FAILED 1/")


def test_broken_import_exits_1():
    code, out = run("--files", FIX + "broken_import.test.js")
    assert code == 1, out
    assert "IMPORT FAILED" in out


def test_hanging_test_times_out_and_exits_1():
    code, out = run("--files", FIX + "hangs.test.js")
    assert code == 1, out
    assert "timed out after 300 ms" in out


def test_file_without_tests_exits_1():
    code, out = run("--files", FIX + "empty.test.js")
    assert code == 1, out
    assert "no tests" in out


def test_missing_file_exits_1():
    code, out = run("--files", "does-not-exist.test.js")
    assert code == 1, out
    assert "IMPORT FAILED" in out


def test_real_suite_passes():
    code, out = run()
    assert code == 0, out
    assert out.startswith("ALL PASS ")
