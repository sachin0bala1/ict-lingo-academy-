#!/usr/bin/env bash
# Serve the repo root for development (ES modules do not load over file://).
#
#   bash tools/serve.sh            # http://127.0.0.1:8000/
#   bash tools/serve.sh 8123       # another port
#   bash tools/serve.sh 0          # any free port (printed on start)
#
# Uses tests/devserver.py (stdlib only) instead of `python -m http.server`:
# it pins the .js/.mjs MIME type (the Windows registry can map .js to
# text/plain, which breaks ES modules), sends Cache-Control: no-store, binds
# 127.0.0.1 only, refuses a port that is already taken (exclusive bind on
# Windows), and stops cleanly on Ctrl+C. Unit tests: open /tests/unit/.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${1:-${PORT:-8000}}"
HOST="${HOST:-127.0.0.1}"

if [ -x "$ROOT/.venv/Scripts/python.exe" ]; then PY=("$ROOT/.venv/Scripts/python.exe")
elif [ -x "$ROOT/.venv/bin/python" ]; then PY=("$ROOT/.venv/bin/python")
elif command -v py >/dev/null 2>&1; then PY=(py -3.12)
elif command -v python3 >/dev/null 2>&1; then PY=(python3)
else echo "serve.sh: no Python found (need Python 3.12)" >&2; exit 2
fi

cd "$ROOT" || exit 2
# exec: Ctrl+C goes straight to Python, so no orphaned server process is left.
exec "${PY[@]}" -u tests/devserver.py --host "$HOST" --port "$PORT" --root "$ROOT"
