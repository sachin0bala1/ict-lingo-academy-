"""Meta-checks for known_violations.py: every expected failure points at a real ledger
issue and a real content item, so an xfail can never hide behind a typo."""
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
    "guide_link_source_registered": set(C.guides()),
    "source_cited_by_app_flag": C.source_ids(),
    "content_file_matches_schema": {"legacy/units.json", "legacy/guides.json", "legacy/badges.json",
                                    "windows.json", "sources.json", "curriculum.json",
                                    *(f"units/{p.name}" for p in C.unit_files())},
}


# Loops instead of parametrize: KNOWN may be empty (it is since P3-10), and an empty
# parameter set would show up as a skip.

def test_known_violation_targets_an_existing_check_and_item():
    bad = [(check, item) for check, item in KNOWN if check not in ITEMS or item not in ITEMS[check]]
    assert bad == [], "unknown check name or item id in known_violations.KNOWN"


def test_known_violation_ledger_ids_exist_and_are_not_verified():
    bad = []
    for key, known in KNOWN.items():
        for lid in known.ledger:
            if lid not in LEDGER:
                bad.append((key, lid, "not in docs/ledger/issues.json"))
            elif LEDGER[lid]["status"] == "verified":
                # a verified fix cannot coexist with a still-expected failure
                bad.append((key, lid, "verified but still expected to fail"))
    assert bad == []
