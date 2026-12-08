"""Constants and markers shared by the E2E tests (importable: tests/e2e is on sys.path)."""
import pytest

# Correct answers for the lessons the suite plays, read from the legacy UNITS
# literal in index.html (u1_l1: MC "a", candle index 3, MC "b").
U1_L1_CORRECT = [("mc", "a"), ("candle", 3), ("mc", "b")]
U1_L1_ONE_OF_THREE = [("mc", "a"), ("candle", 0), ("mc", "a")]   # 1/3 = 33 %
U1_L1_TWO_OF_THREE = [("mc", "a"), ("candle", 3), ("mc", "a")]   # 2/3 = 67 %
# 10 + 10 + 15 (1.5x combo on the 3rd) + xpReward 20 + flawless bonus 10
U1_L1_XP_PERFECT = 65
U1_L1_XP_REWARD = 20

U1_L2_CORRECT = [
    ("mc", "a"),
    ("candle", 2),
    ("seq", [
        "Price forms an obvious internal swing low (Inducement)",
        "Early retail buyers place stops below the internal low",
        "Price sweeps Inducement into the deeper Bullish POI",
        "Price displaces upward toward opposing BSL",
    ]),
]

# Unit 1 boss: correct = candle 2, MC "a", MC "b"
U1_BOSS_ALL_WRONG = [("candle", 0), ("mc", "b"), ("mc", "a")]
U1_BOSS_TWO_OF_THREE = [("candle", 2), ("mc", "a"), ("mc", "a")]  # 67 % < 80 % boss threshold
U1_L1_TO_L4_DONE = {lid: {"bestScore": 1, "attempts": 1, "masteryTier": 3}
                    for lid in ("u1_l1", "u1_l2", "u1_l3", "u1_l4")}

# Refill drill = u1_l1_e1 (correct "a") + u2_l1_e1 (correct "a")
REFILL_ALL_CORRECT = [("mc", "a"), ("mc", "a")]
REFILL_ALL_WRONG = [("mc", "b"), ("mc", "b")]


def known_bug(ca_id: str, reason: str, deferred: bool = False):
    """Strict xfail for a logged bug. ``raises=AssertionError`` makes a broken
    test (timeout, bad selector) show up as FAILED instead of hiding as XFAIL.
    When the fix lands the test XPASSes, which strict mode reports as a failure:
    remove the decorator in the same change."""
    marks = [
        pytest.mark.ca(ca_id),
        pytest.mark.xfail(strict=True, raises=AssertionError,
                          reason=f"CA-{ca_id}: {reason} (docs/audit/code_audit.md)"),
    ]
    if deferred:
        marks.append(pytest.mark.deferred)

    def wrap(fn):
        for m in reversed(marks):
            fn = m(fn)
        return fn
    return wrap


def play(app, answers):
    for kind, value in answers:
        app.answer(kind, value)
