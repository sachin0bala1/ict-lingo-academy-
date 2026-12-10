#!/usr/bin/env python3
"""Generate the PWA icons and favicon (PLAN P4-01).

    py -3.12 tools/gen_icons.py

Pure stdlib (zlib/struct): no Pillow, no Node. The art is deterministic, so the committed
PNGs can be regenerated and compared. Delete-and-rerun is safe.

Palette matches the app: canvas #0B0E14, panel #131822, emerald #10B981, rose #F43F5E.
"""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "icons"

BG = (11, 14, 20, 255)
PANEL = (19, 24, 34, 255)
BULL = (16, 185, 129, 255)
BEAR = (244, 63, 94, 255)
GRID = (38, 47, 64, 255)


def new_canvas(size: int):
    return bytearray(BG * (size * size))


def put(canvas: bytearray, size: int, x: int, y: int, color):
    if 0 <= x < size and 0 <= y < size:
        i = (y * size + x) * 4
        canvas[i:i + 4] = bytes(color)


def rect(canvas: bytearray, size: int, x0: int, y0: int, x1: int, y1: int, color):
    for y in range(max(0, y0), min(size, y1)):
        for x in range(max(0, x0), min(size, x1)):
            put(canvas, size, x, y, color)


def vline(canvas: bytearray, size: int, x: int, y0: int, y1: int, color, width=1):
    rect(canvas, size, x, y0, x + width, y1, color)


def art(canvas: bytearray, size: int, scale: float = 1.0):
    """Three candles and a grid line, drawn inside a centred square of `scale`."""
    s = size
    ox = (s - s * scale) / 2
    oy = (s - s * scale) / 2

    def X(v):
        return int(round(ox + v * s * scale))

    def Y(v):
        return int(round(oy + v * s * scale))

    # Inner panel
    rect(canvas, s, X(0.08), Y(0.08), X(0.92), Y(0.92), PANEL)
    # Grid line (the "equilibrium")
    for x in range(X(0.14), X(0.86), max(2, s // 48)):
        rect(canvas, s, x, Y(0.50), min(X(0.86), x + max(2, s // 96)), Y(0.50) + max(1, s // 160), GRID)

    w = max(2, int(s * 0.075 * scale))
    # Bear candle
    vline(canvas, s, X(0.30), Y(0.32), Y(0.72), BEAR, max(1, w // 4))
    rect(canvas, s, X(0.30) - w // 2, Y(0.42), X(0.30) + w // 2, Y(0.66), BEAR)
    # Bull candle 1
    vline(canvas, s, X(0.50), Y(0.26), Y(0.66), BULL, max(1, w // 4))
    rect(canvas, s, X(0.50) - w // 2, Y(0.34), X(0.50) + w // 2, Y(0.58), BULL)
    # Bull candle 2
    vline(canvas, s, X(0.70), Y(0.18), Y(0.56), BULL, max(1, w // 4))
    rect(canvas, s, X(0.70) - w // 2, Y(0.26), X(0.70) + w // 2, Y(0.48), BULL)


def write_png(path: Path, size: int, canvas: bytearray):
    raw = bytearray()
    row = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(canvas[y * row:(y + 1) * row])

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    blob = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(blob)
    print(f"wrote {path.relative_to(ROOT).as_posix()} ({size}x{size}, {len(blob)} bytes)")


def make(size: int, name: str, scale: float = 1.0):
    canvas = new_canvas(size)
    art(canvas, size, scale)
    write_png(OUT / name, size, canvas)


def favicon(size: int = 32):
    """Simplified mark that survives 32 px."""
    canvas = new_canvas(size)
    rect(canvas, size, 0, 0, size, size, PANEL)
    w = max(2, size // 7)
    rect(canvas, size, size // 5 - w // 2, size // 3, size // 5 + w // 2, size - size // 4, BEAR)
    rect(canvas, size, size // 2 - w // 2, size // 4, size // 2 + w // 2, size - size // 3, BULL)
    rect(canvas, size, 4 * size // 5 - w // 2, size // 5, 4 * size // 5 + w // 2, size // 2, BULL)
    write_png(OUT / "favicon-32.png", size, canvas)


def main() -> int:
    make(192, "icon-192.png")
    make(512, "icon-512.png")
    make(512, "icon-maskable-512.png", scale=0.8)
    favicon()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
