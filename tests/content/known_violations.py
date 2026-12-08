"""Known content-invariant violations, each tied to an issue in docs/ledger/issues.json.

Every entry turns the matching test case into a strict xfail (``raises=AssertionError``),
so:
  * the suite stays green while the issue is open;
  * the fix makes the case XPASS, which strict mode reports as a FAILURE: delete the
    entry in the same change that fixes the content (and set ``regression_test`` in the
    ledger to the test id);
  * a broken test (KeyError, bad regex) still shows up as a failure, not as an xfail.

Key = (check name, item id). Item id is the exercise / guide / source id the case is
parametrised on, or "*" for a whole-corpus check. Reasons describe the defect in words;
they deliberately carry no prices or counts, which the tests derive from the files.

``ledger=()`` marks a violation that has NO ledger entry yet (found by P2-09). Those
still xfail strictly so the fix is detected, but the reason starts with "UNLOGGED" and
test_known_violations.py lists them; the Leader should log them and fill in the id.
"""
from __future__ import annotations

from dataclasses import dataclass

import pytest


@dataclass(frozen=True)
class Known:
    ledger: tuple[str, ...]
    reason: str


_INN = "theinnercircletraders.com guide link not in the registry, so it carries no 'not affiliated' label (CU #24)"
_UNREG = "guide cites a URL that is not registered in content/sources.json"

KNOWN: dict[tuple[str, str], Known] = {
    # ---- multiple choice -------------------------------------------------------------
    ("mc_answer_position_balance", "*"): Known(
        ("CA-M3",), "almost every correct MC option is option 'a'; one position is correct far above 40% of the time"),

    # ---- trade setups (u2_b1 = CU #6, u4_b1 = CU #7) ---------------------------------
    ("trade_stop_beyond_stated_level", "u2_b1"): Known(
        ("CU-06", "CA-m13"), "accepted SL range reaches above the OB origin the prompt says to stop below (CU #6a)"),
    ("trade_stop_beyond_stated_level", "u4_b1"): Known(
        ("CU-07",), "accepted SL range starts below the C2 sweep high the prompt says to stop above (CU #7a)"),
    ("trade_entry_inside_stated_zone", "u2_b1"): Known(
        ("CU-06",), "accepted entry range extends below and above the stated BISI/OTE zone (CU #6b)"),
    ("trade_entry_inside_stated_zone", "u4_b1"): Known(
        ("CU-07",), "accepted entry range extends above the stated SIBI top (same item as CU #7; not itemised in the audit row)"),
    ("trade_target_at_or_beyond_stated_level", "u2_b1"): Known(
        ("CU-06",), "accepted TP range starts below the swing high the prompt says to target at/above (same item as CU #6; not itemised in the audit row)"),
    ("trade_target_at_or_beyond_stated_level", "u4_b1"): Known(
        ("CU-07",), "accepted TP range reaches above the SSL the prompt says to target at/below (CU #7b)"),
    ("trade_minrr_matches_prompt", "u2_b1"): Known(
        ("CU-06",), "graded minRR differs from the minimum R:R written in the prompt (CU #6c)"),
    ("trade_min_rr_reachable_across_entry_range", "u2_b1"): Known(
        ("CU-06",), "part of the accepted entry range cannot reach the required R:R with a rule-abiding stop and target (CU #6d)"),
    ("trade_single_min_rr_policy", "*"): Known(
        ("CU-06", "CU-07"), "trade setups grade different minRR values and neither equals the precision_rr badge threshold (CU #6c, #7e)"),

    # ---- guide sources -----------------------------------------------------------------
    ("guide_source_url_registered", "u1_l2"): Known(("CU-24",), "Medium listicle cited as the guide source; not registered or labelled (CU #24)"),
    ("guide_source_url_registered", "u1_l3"): Known(("CU-24",), "Medium listicle cited as the guide source; not registered or labelled (CU #24)"),
    ("guide_source_url_registered", "u1_l1"): Known(("CU-24",), _INN),
    ("guide_source_url_registered", "u1_boss"): Known(("CU-24",), _INN),
    ("guide_source_url_registered", "u2_l3"): Known(("CU-24",), _INN),
    ("guide_source_url_registered", "u4_l1"): Known(("CU-24",), _INN),
    ("guide_source_url_registered", "u4_l2"): Known(("CU-24",), _INN),
    ("guide_source_url_registered", "u1_l4"): Known((), _UNREG + " (fundingpips.com)"),
    ("guide_source_url_registered", "u4_l3"): Known((), _UNREG + " (fundingpips.com)"),
    ("guide_source_url_registered", "u4_boss"): Known((), _UNREG + " (fundingpips.com)"),
    ("guide_source_url_registered", "u5_l1"): Known((), _UNREG + " (takeprofittrader.com)"),
    ("guide_source_url_registered", "u5_l3"): Known((), _UNREG + " (tmgm.com)"),
    ("guide_source_url_registered", "u5_l4"): Known((), _UNREG + " (cmegroup.com)"),

    # ---- source registry ---------------------------------------------------------------
    ("source_cited_by_app_flag", "S11"): Known(
        (), "cited_by_app is false, but the u3_l2 guide in the legacy app links this exact URL"),
}


def known(check: str, item: str = "*") -> Known | None:
    return KNOWN.get((check, item))


def marks(check: str, item: str = "*") -> list:
    k = known(check, item)
    if k is None:
        return []
    tag = ", ".join(k.ledger) if k.ledger else "UNLOGGED (no ledger id yet)"
    out = [pytest.mark.xfail(strict=True, raises=AssertionError, reason=f"{tag}: {k.reason}")]
    out += [pytest.mark.ledger(i) for i in k.ledger]
    return out


def param(check: str, item: str, *values):
    """pytest.param for one parametrised case, with the known-violation marks if any."""
    return pytest.param(*values, id=item, marks=marks(check, item))


def xfail_if_known(check: str):
    """Decorator for a whole-corpus ("*") check."""
    def wrap(fn):
        for m in reversed(marks(check)):
            fn = m(fn)
        return fn
    return wrap
