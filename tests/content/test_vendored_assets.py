"""Vendored runtime assets (P2-06, CA-B4 / CA-m15; PLAN §3.1 "pinned, hash checked by a test").

* Every file listed in vendor/vendor.json and assets/fonts/fonts.json still has the
  pinned sha256 (and byte size, where recorded), and its licence file exists.
* Every url(...) in the shipped CSS resolves to a file in the repo (no remote fonts).
* index.html and the shipped CSS load nothing from a remote origin.
Hashes and sizes come from the manifests, never typed here.
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path

import pytest

from contentlib import INDEX_HTML, REPO, read_json

VENDOR_DIR = REPO / "vendor"
FONTS_DIR = REPO / "assets" / "fonts"
CSS_DIR = REPO / "assets" / "css"
SHIPPED_CSS = ["app.css", "fonts.css"]

VENDOR = read_json(VENDOR_DIR / "vendor.json")
FONTS = read_json(FONTS_DIR / "fonts.json")


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.mark.parametrize("name", sorted(VENDOR["packages"]))
def test_vendor_package_matches_pinned_hash(name):
    pkg = VENDOR["packages"][name]
    path = VENDOR_DIR / pkg["file"]
    assert path.is_file(), f"{name}: {pkg['file']} missing from vendor/"
    assert _sha256(path) == pkg["sha256"], f"{name}: {pkg['file']} differs from the pinned sha256"
    assert (VENDOR_DIR / pkg["license_file"]).is_file(), f"{name}: licence file missing"


@pytest.mark.parametrize("fname", sorted(FONTS["files"]))
def test_font_file_matches_pinned_hash(fname):
    meta = FONTS["files"][fname]
    path = FONTS_DIR / fname
    assert path.is_file(), f"{fname} missing from assets/fonts/"
    if "bytes" in meta:
        assert path.stat().st_size == meta["bytes"], f"{fname}: size differs from fonts.json"
    assert _sha256(path) == meta["sha256"], f"{fname}: differs from the pinned sha256"


def test_font_licence_files_exist():
    for family, lic in FONTS["licenses"].items():
        assert (FONTS_DIR / lic["file"]).is_file(), f"{family}: {lic['file']} missing"


def test_every_font_file_on_disk_is_listed():
    on_disk = {p.name for p in FONTS_DIR.glob("*.woff2")}
    assert on_disk == set(FONTS["files"]), "assets/fonts/*.woff2 and fonts.json disagree"


@pytest.mark.parametrize("css_name", SHIPPED_CSS)
def test_css_urls_resolve_locally(css_name):
    css = re.sub(r"/\*.*?\*/", "", (CSS_DIR / css_name).read_text(encoding="utf-8"), flags=re.S)
    urls = re.findall(r"url\(\s*['\"]?([^'\")]+)['\"]?\s*\)", css)
    remote = [u for u in urls if re.match(r"(?i)(https?:)?//", u)]
    assert remote == [], f"{css_name} loads remote resources: {remote}"
    missing = [u for u in urls if not u.startswith("data:") and not (CSS_DIR / u).resolve().is_file()]
    assert missing == [], f"{css_name} references missing files: {missing}"
    assert not re.search(r"(?i)@import\s+(url\()?['\"]?(https?:)?//", css), f"{css_name} @imports a remote stylesheet"


def test_index_html_loads_nothing_remote():
    html = INDEX_HTML.read_text(encoding="utf-8")
    tags = re.findall(r"<(?:script|link|img|iframe|source)\b[^>]*>", html, re.I)
    remote = [t for t in tags if re.search(r"""(?i)\b(?:src|href)\s*=\s*["']?(?:https?:)?//""", t)]
    assert remote == [], f"index.html loads remote resources: {remote}"
