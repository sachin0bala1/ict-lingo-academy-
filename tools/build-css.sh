#!/usr/bin/env bash
# Build assets/css/app.css with the Tailwind CSS standalone CLI (no Node needed).
#
#   bash tools/build-css.sh            # download the CLI if missing, verify it, build app.css
#   bash tools/build-css.sh --watch    # rebuild on change while developing (Ctrl+C to stop)
#   bash tools/build-css.sh --check    # build to a temp file and fail if app.css is out of date
#
# The CLI binary is downloaded into tools/bin/ (gitignored). Its sha256 is checked
# against the value published in the v3.4.17 release's sha256sums.txt
# (https://github.com/tailwindlabs/tailwindcss/releases/download/v3.4.17/sha256sums.txt;
# the Windows x64 value is also recorded in docs/audit/code_audit.md §4.4) before
# every run. A mismatch deletes the file and aborts. app.css is committed, so
# GitHub Pages needs no build step.
#
# Why no --minify: the CLI's minifier rewrites colours such as
# `rgb(245 158 11 / 0.1)` to `rgba(245,158,11,.1)`, and Edge blends the two
# forms differently (1-2 levels per channel on translucent backgrounds). The
# unminified output renders pixel-identically to the legacy Play CDN page
# (checked with Playwright screenshots of all tabs), so that is what we ship.
#
# Inputs:  tailwind.config.js (content globs, theme), assets/css/input.css (+ fonts.css)
# Output:  assets/css/app.css
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TW_VERSION="v3.4.17"
BIN_DIR="$ROOT/tools/bin"

OS="$(uname -s 2>/dev/null || echo unknown)"
ARCH="$(uname -m 2>/dev/null || echo unknown)"
case "$OS/$ARCH" in
  MINGW*/x86_64|MSYS*/x86_64|CYGWIN*/x86_64) ASSET="tailwindcss-windows-x64.exe" ;;
  MINGW*/aarch64|MSYS*/aarch64|MINGW*/arm64)  ASSET="tailwindcss-windows-arm64.exe" ;;
  Linux/x86_64)                               ASSET="tailwindcss-linux-x64" ;;
  Linux/aarch64|Linux/arm64)                  ASSET="tailwindcss-linux-arm64" ;;
  Darwin/arm64)                               ASSET="tailwindcss-macos-arm64" ;;
  Darwin/x86_64)                              ASSET="tailwindcss-macos-x64" ;;
  *) echo "build-css.sh: unsupported platform $OS/$ARCH" >&2; exit 2 ;;
esac
# Copied from the release's sha256sums.txt (fetched 2026-12-08). Only the
# windows-x64 binary has been run on this project so far.
case "$ASSET" in
  tailwindcss-windows-x64.exe)   SHA256="67f1c5e3f5a03406a7bf5badf5ada09b79f3ae78ec43450c15f7e983068da346" ;;
  tailwindcss-windows-arm64.exe) SHA256="76f516476784c00f1562160b5758e3d8f0e6c48957efb26b5b50fbdfd76aa382" ;;
  tailwindcss-linux-x64)         SHA256="7d24f7fa191d2193b78cd5f5a42a6093e14409521908529f42d80b11fde1f1d4" ;;
  tailwindcss-linux-arm64)       SHA256="69b1378b8133192d7d2feb12a116fa12d035594f58db3eff215879e4ad8cf39b" ;;
  tailwindcss-macos-arm64)       SHA256="a1d0c7985759accca0bf12e51ac1dcbf0f6cf2fffb62e6e0f62d091c477a10a3" ;;
  tailwindcss-macos-x64)         SHA256="6cbdad74be776c087ffa5e9a057512c54898f9fe8828d3362212dfe32fc933a3" ;;
esac
BIN="$BIN_DIR/tailwindcss-$TW_VERSION-$ASSET"
URL="https://github.com/tailwindlabs/tailwindcss/releases/download/$TW_VERSION/$ASSET"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

verify_or_die() {
  local got
  got="$(sha256_of "$1")"
  if [ "$got" != "$SHA256" ]; then
    echo "build-css.sh: sha256 mismatch for $1" >&2
    echo "  expected $SHA256" >&2
    echo "  got      $got" >&2
    rm -f "$1"
    exit 3
  fi
}

if [ ! -f "$BIN" ]; then
  mkdir -p "$BIN_DIR"
  echo "Downloading Tailwind CSS $TW_VERSION standalone CLI ($ASSET)..."
  curl -fsSL --retry 2 -o "$BIN.part" "$URL"
  verify_or_die "$BIN.part"
  mv "$BIN.part" "$BIN"
  chmod +x "$BIN"
fi
verify_or_die "$BIN"   # re-check every run: the binary is executed below

ARGS=(-c tailwind.config.js -i assets/css/input.css)
case "${1:-}" in
  --watch)
    exec "$BIN" "${ARGS[@]}" -o assets/css/app.css --watch ;;
  --check)
    TMP="$(mktemp -d)"
    trap 'rm -rf "$TMP"' EXIT
    "$BIN" "${ARGS[@]}" -o "$TMP/app.css" 2>/dev/null
    if cmp -s "$TMP/app.css" assets/css/app.css; then
      echo "assets/css/app.css is up to date"
    else
      echo "assets/css/app.css is OUT OF DATE: run bash tools/build-css.sh" >&2
      exit 1
    fi ;;
  "")
    "$BIN" "${ARGS[@]}" -o assets/css/app.css
    echo "Built assets/css/app.css ($(wc -c < assets/css/app.css | tr -d ' ') bytes)" ;;
  *) echo "build-css.sh: unknown option $1" >&2; exit 2 ;;
esac
