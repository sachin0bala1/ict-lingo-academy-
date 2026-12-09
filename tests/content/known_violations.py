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


KNOWN: dict[tuple[str, str], Known] = {
    # ---- multiple choice -------------------------------------------------------------
    # CA-M3 (data part): the v2 curriculum (content/units/*.json) spreads the correct option
    # over positions a-d (P3-10, tools/convert_content_v2.py rebalance). Entry removed; the
    # case passes as a regression. content/legacy/units.json still stores the legacy order
    # (the E2E helpers and the running app read it until the loader switches).

    # ---- trade setups -----------------------------------------------------------------
    # u2_b1 (CU #6) and u4_b1 (CU #7) ranges were fixed in P2-18; the precision_rr badge
    # check in src/app/app.js now uses policy.json risk.min_rr (2) as well (P2-18 patch
    # applied in the integration step). Entries removed; cases pass as regressions.

    # ---- guide sources / source registry ------------------------------------------------
    # CU #24: every guide link is registered in content/sources.json since P2-18 (S25-S34
    # added; S11's cited_by_app flag corrected). Entries removed; cases pass as regressions.

    # ---- schema lag (P2-16) ------------------------------------------------------------
    # dataProvenance is in content/schemas/legacy-units.schema.json since the integration
    # step. Entry removed; legacy/units.json validates again. The v2 files are validated
    # against content/schemas/curriculum-v2.schema.json (P3-10).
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
