"""Static dev/test server for ICT Lingo (stdlib only, Windows-safe).

Why not plain ``py -3.12 -m http.server``?
  * On Windows, ``mimetypes`` reads the registry, and some machines map ``.js``
    to ``text/plain``. Browsers refuse to run ES modules served that way.
    This server pins the MIME types the app needs.
  * Tests need a server on a *free* port that starts and stops inside the
    Python process (no orphaned ``python.exe`` holding a port on Windows).
  * ``Cache-Control: no-store`` so a re-run never sees a stale file.
  * ``GET <dir>/__index__.json`` returns the ``*.test.js`` files in that
    directory, so ``tests/unit/index.html`` can discover tests when opened by
    hand in a normal browser.

Usage:
  from devserver import serve_in_thread       # in tests
  py -3.12 tests/devserver.py [--port 8000] [--host 127.0.0.1] [--root .]
"""
from __future__ import annotations

import argparse
import contextlib
import functools
import http.server
import json
import os
import socket
import sys
import threading
from pathlib import Path
from urllib.parse import unquote, urlsplit

REPO_ROOT = Path(__file__).resolve().parent.parent

MIME_OVERRIDES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".csv": "text/csv; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **MIME_OVERRIDES}
    quiet = True

    def end_headers(self) -> None:  # noqa: D401
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:  # keep test output clean
        if not self.quiet:
            super().log_message(fmt, *args)

    def do_GET(self) -> None:  # noqa: N802
        path = unquote(urlsplit(self.path).path)
        if path.endswith("/__index__.json"):
            rel = path[: -len("__index__.json")].lstrip("/")
            target = (Path(self.directory) / rel).resolve()
            root = Path(self.directory).resolve()
            outside = target != root and root not in target.parents
            if outside or not target.is_dir():
                self.send_error(404)
                return
            files = sorted(p.name for p in target.glob("*.test.js"))
            body = json.dumps({"files": files}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


class _Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    # socketserver's default listen backlog is 5. The app loads ~20 ES modules and 7 JSON
    # files in parallel over HTTP/1.0 (one connection each); on Windows connections beyond
    # the backlog are dropped and the browser retries the SYN after 3, 6, 12 s ... That was
    # the intermittent 7-30 s "boot/click hang" seen in the E2E runs. A deep backlog fixes it.
    request_queue_size = 128
    # Windows: SO_REUSEADDR lets a second process bind the same port, which
    # hides "port in use" errors. Use exclusive binding instead.
    allow_reuse_address = False

    def server_bind(self) -> None:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(root: Path | str = REPO_ROOT, host: str = "127.0.0.1", port: int = 0,
                quiet: bool = True) -> _Server:
    handler = functools.partial(Handler, directory=str(Path(root).resolve()))
    Handler.quiet = quiet
    return _Server((host, port), handler)


@contextlib.contextmanager
def serve_in_thread(root: Path | str = REPO_ROOT, host: str = "127.0.0.1", port: int = 0):
    """Serve ``root`` on a free port in a daemon thread; yields the base URL
    (``http://127.0.0.1:<port>``, no trailing slash). Always shuts down."""
    server = make_server(root, host, port)
    thread = threading.Thread(target=server.serve_forever, name="ictlingo-devserver", daemon=True)
    thread.start()
    try:
        yield f"http://{host}:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000, help="0 = pick a free port")
    ap.add_argument("--root", default=str(REPO_ROOT))
    ap.add_argument("--verbose", action="store_true", help="log every request")
    args = ap.parse_args(argv)
    try:
        server = make_server(args.root, args.host, args.port, quiet=not args.verbose)
    except OSError as exc:
        print(f"devserver: cannot bind {args.host}:{args.port}: {exc}", file=sys.stderr)
        return 2
    url = f"http://{args.host}:{server.server_address[1]}/"
    print(f"Serving {Path(args.root).resolve()} at {url}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        print("devserver: stopped", flush=True)
    return 0


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    sys.exit(main())
