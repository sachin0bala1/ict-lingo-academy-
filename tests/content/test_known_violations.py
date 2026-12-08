"""Meta-checks for known_violations.py: every expected failure points at a real ledger
issue and a real content item, so an xfail can never hide behind a typo."""
import pytest

import contentlib as C
from known_violations import KNOWN

LEDGER = {i["id"]: i for i in C.ledger()["issues"]}

# check name -> ids its cases are parametrised on ("*" = whole-corpus check)
ITEMS = {
    "mc_answer_position_balance": {"*"},
    "trade_single_min_rr_policy": {"*"},
    "trade_stop_beyond_stated_level": {ex["id"] for ex in C.exercises("trade_setup")},
    "trade_target_at_or_beyond_stated_level": {ex["id"] for ex in C.exercises("trade_setup")},
    "trade_entry_inside_stated_zone": {ex["id"] for ex in C.exercises("trade_setup")},
    "trade_minrr_matches_prompt": {ex["id"] for ex in C.exercises("trade_setup") if C.stated_min_rr(ex) is not None},
    "trade_min_rr_reachable_across_entry_range": {ex["id"] for ex in C.exercises("trade_setup")},
    "guide_source_url_registered": set(C.guides()),
    "source_cited_by_app_flag": C.source_ids(),
    "content_file_matches_schema": {"legacy/units.json", "legacy/guides.json", "legacy/badges.json",
                                    "windows.json", "sources.json"},
}


@pytest.mark.parametrize("key", list(KNOWN), ids=[f"{c}[{i}]" for c, i in KNOWN])
def test_known_violation_targets_an_existing_check_and_item(key):
    check, item = key
    assert check in ITEMS, f"unknown check name {check!r}"
    assert item in ITEMS[check], f"{item!r} is not a case of {check}"


@pytest.mark.parametrize("key", list(KNOWN), ids=[f"{c}[{i}]" for c, i in KNOWN])
def test_known_violation_ledger_ids_exist_and_are_not_verified(key):
    for lid in KNOWN[key].ledger:
        assert lid in LEDGER, f"{lid} not in docs/ledger/issues.json"
        # a verified fix cannot coexist with a still-expected failure
        assert LEDGER[lid]["status"] != "verified", f"{lid} is verified but {key} still expects a failure"
