#!/usr/bin/env bash
# Run every test tier and exit non-zero if any tier fails.
#
#   bash tools/run_all_tests.sh            # unit + runner self-test + e2e + content
#   bash tools/run_all_tests.sh --setup    # first create .venv from requirements-dev.txt
#   bash tools/run_all_tests.sh --fast     # skip the run_unit.py self-test (~45 s)
#
# Tiers (PLAN §3.4):
#   selftest  pytest tests/harness_selftest (proves run_unit.py fails when it should)
#   unit      tests/run_unit.py           (tests/unit/*.test.js in headless Edge)
#   e2e       pytest tests/e2e            (Playwright + Edge; known bugs are strict xfail)
#   content   pytest tests/content        (only if that folder has test_*.py files)
# Extra pytest flags can be passed through PYTEST_ADDOPTS, e.g.
#   PYTEST_ADDOPTS="-x -k lesson" bash tools/run_all_tests.sh
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 2

SETUP=0; FAST=0
for arg in "$@"; do
  case "$arg" in
    --setup) SETUP=1 ;;
    --fast) FAST=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "run_all_tests.sh: unknown option $arg" >&2; exit 2 ;;
  esac
done

venv_python() {
  if [ -x "$ROOT/.venv/Scripts/python.exe" ]; then echo "$ROOT/.venv/Scripts/python.exe"
  elif [ -x "$ROOT/.venv/bin/python" ]; then echo "$ROOT/.venv/bin/python"
  fi
}

if [ "$SETUP" = 1 ] && [ -z "$(venv_python)" ]; then
  if command -v py >/dev/null 2>&1; then py -3.12 -m venv .venv || exit 2
  else python3 -m venv .venv || exit 2
  fi
fi
PY="$(venv_python)"
if [ -z "$PY" ]; then
  echo "No .venv found. Create it with:  bash tools/run_all_tests.sh --setup" >&2
  echo "  (or: py -3.12 -m venv .venv && .venv/Scripts/python -m pip install -r requirements-dev.txt)" >&2
  exit 2
fi
if [ "$SETUP" = 1 ]; then
  "$PY" -m pip install --disable-pip-version-check -q -r requirements-dev.txt || exit 2
fi

export PYTHONDONTWRITEBYTECODE=1
PYTEST=("$PY" -m pytest -p no:cacheprovider -q)
NAMES=(); RESULTS=(); FAILED=0

step() {  # step <name> <command...>
  local name="$1"; shift
  echo
  echo "=================== $name: $*"
  local start=$SECONDS
  "$@"
  local code=$?
  local secs=$((SECONDS - start))
  if [ "$name" = "content" ] && [ "$code" = 5 ]; then code=0; fi   # 5 = no tests collected
  NAMES+=("$name")
  if [ "$code" = 0 ]; then RESULTS+=("PASS (${secs}s)")
  else RESULTS+=("FAIL exit=$code (${secs}s)"); FAILED=1
  fi
}

# Runner self-test first: it launches two extra Edge processes, and running it right after
# the full unit suite was slow enough to hit its subprocess timeout on a busy machine.
if [ "$FAST" = 0 ]; then
  step selftest "${PYTEST[@]}" tests/harness_selftest
fi
step unit "$PY" tests/run_unit.py
step e2e "${PYTEST[@]}" tests/e2e
if compgen -G "tests/content/test_*.py" >/dev/null || compgen -G "tests/content/**/test_*.py" >/dev/null; then
  step content "${PYTEST[@]}" tests/content
else
  NAMES+=("content"); RESULTS+=("SKIP (no tests/content/test_*.py yet)")
fi

echo
echo "=================== summary"
for i in "${!NAMES[@]}"; do printf '  %-9s %s\n' "${NAMES[$i]}" "${RESULTS[$i]}"; done
if [ "$FAILED" = 0 ]; then echo "ALL TIERS PASSED"; else echo "SOME TIERS FAILED"; fi
exit "$FAILED"
