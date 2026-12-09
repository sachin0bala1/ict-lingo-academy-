"""Source and window cross-references (P2-09; the G1 checks that exist before linking).

* content/sources.json: unique ids and URLs; cited_by_app agrees with what the legacy app
  actually links.
* content/windows.json: every source id resolves in sources.json; variant windows point at
  a convention window; ids unique; no zero-length window.
* v2 guides (embedded in content/units/*.json): every guide source id resolves; the guide's
  link source is one of its sources. Exercise, notice, policy and badge source ids resolve.
"""
import collections

import pytest

import contentlib as C
from known_violations import param

SOURCES = C.sources()["sources"]
WINDOWS = C.windows()
GUIDES = C.guides()


def dupes(values):
    return sorted(v for v, n in collections.Counter(values).items() if n > 1)


# =============================================================================== sources.json

def test_source_ids_unique():
    assert dupes(s["id"] for s in SOURCES) == []


def test_source_urls_unique():
    urls = [C.norm_url(u) for s in SOURCES
            for u in [s["url"], *s.get("alt_urls", [])]]
    assert dupes(urls) == []


@pytest.mark.parametrize("src", [param("source_cited_by_app_flag", s["id"], s) for s in SOURCES])
def test_source_cited_by_app_flag(src):
    """cited_by_app must be true exactly when the legacy app links one of the source's URLs."""
    links = C.legacy_app_links()
    urls = {C.norm_url(u) for u in [src["url"], *src.get("alt_urls", [])]}
    assert src["cited_by_app"] == bool(urls & links), (
        f"cited_by_app={src['cited_by_app']} but app links: {sorted(urls & links) or 'none'}")


# =============================================================================== windows.json

def test_window_source_ids_resolve():
    known = C.source_ids()
    missing = [(path, sid) for path, ids in C.walk_key(WINDOWS, "sources") for sid in ids if sid not in known]
    assert missing == []


def test_windows_cite_at_least_one_source_everywhere_they_are_graded():
    kz, mac, sb = WINDOWS["killzones"], WINDOWS["macros"], WINDOWS["silver_bullet"]
    named = kz["convention"] + mac["list"] + sb["list"] + WINDOWS.get("related_reference_times", [])
    assert [w["id"] for w in named if not w["sources"]] == []
    assert [v["window_id"] for v in kz["variants"] if not v["sources"]] == []


def _all_window_ids():
    kz = WINDOWS["killzones"]
    return ([w["id"] for w in kz["convention"]] + [w["id"] for w in kz.get("unsourced_legacy_windows", [])]
            + [w["id"] for w in WINDOWS["macros"]["list"]] + [w["id"] for w in WINDOWS["silver_bullet"]["list"]]
            + [w["id"] for w in WINDOWS.get("related_reference_times", [])]
            + [v["id"] for v in WINDOWS["macros"].get("variant_lists", [])])


def test_window_ids_unique():
    assert dupes(_all_window_ids()) == []


def test_killzone_variants_reference_a_convention_window():
    ids = {w["id"] for w in WINDOWS["killzones"]["convention"]}
    assert sorted({v["window_id"] for v in WINDOWS["killzones"]["variants"]} - ids) == []


def test_no_zero_length_windows():
    # interval_rule: half-open [start, end); end <= start crosses midnight. start == end would
    # silently mean 24 h, so it is never allowed.
    kz = WINDOWS["killzones"]
    every = (kz["convention"] + kz["variants"] + kz.get("unsourced_legacy_windows", [])
             + WINDOWS["macros"]["list"] + WINDOWS["silver_bullet"]["list"]
             + WINDOWS.get("related_reference_times", []))
    assert [w.get("id", w.get("window_id")) for w in every if w["start"] == w["end"]] == []


# =============================================================================== guides (v2)

def test_guide_source_ids_resolve():
    known = C.source_ids()
    missing = [(lesson, sid) for lesson, g in GUIDES.items() for sid in g["sources"] if sid not in known]
    assert missing == []


@pytest.mark.parametrize("lesson,guide", [param("guide_link_source_registered", k, k, g) for k, g in GUIDES.items()])
def test_guide_link_source_registered(lesson, guide):
    assert guide["link"]["source"] in C.source_ids(), f"{lesson}: link source not in content/sources.json"
    assert guide["link"]["source"] in guide["sources"], f"{lesson}: link source not among the guide's sources"


def test_every_source_id_in_the_v2_curriculum_resolves():
    """Exercise sources, policy (OTE band, instruments), notices and guides."""
    known = C.source_ids()
    docs = [("curriculum.json", C.curriculum()), *((p.name, C.read_json(p)) for p in C.unit_files())]
    missing = [(name, path, sid) for name, doc in docs for path, ids in C.walk_key(doc, "sources")
               for sid in ids if sid not in known]
    missing += [(name, path, sid) for name, doc in docs for path, sid in C.walk_key(doc, "source") if sid not in known]
    assert missing == []
