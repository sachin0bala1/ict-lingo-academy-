"""Constants and markers shared by the E2E tests (importable: tests/e2e is on sys.path).

Correct answers are derived from the v2 curriculum (content/units/*.json) at import time, so
the suite stays in step with content edits (P3-10 rebalanced option positions). Nothing here
is hand-typed except the lesson ids the tests play.
"""
import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
UNITS_DIR = REPO / "content" / "units"


def _lesson(lesson_id: str) -> dict:
    for path in sorted(UNITS_DIR.glob("unit_*.json")):
        doc = json.loads(path.read_text(encoding="utf-8"))
        for lesson in doc["lessons"]:
            if lesson["id"] == lesson_id:
                return lesson
    raise KeyError(f"lesson {lesson_id} not in content/units")


def _wrong_option(ex: dict) -> str:
    return next(o["id"] for o in ex["options"] if o["id"] != ex["correct"])


def _correct_answer(ex: dict):
    if ex["type"] == "multiple_choice":
        return ("mc", ex["correct"])
    if ex["type"] == "chart_spotter":
        return ("candle", ex["target"]["index"])
    if ex["type"] == "sequence":
        return ("seq", list(ex["correctOrder"]))
    raise NotImplementedError(ex["type"])


def _wrong_answer(ex: dict):
    if ex["type"] == "multiple_choice":
        return ("mc", _wrong_option(ex))
    if ex["type"] == "chart_spotter":
        return ("candle", (ex["target"]["index"] + 1) % len(ex["chart"]["candles"]))
    raise NotImplementedError(ex["type"])


def _answers(lesson_id: str, correct_mask: list[bool]):
    """One answer per exercise; True = the right answer, False = a wrong one."""
    lesson = _lesson(lesson_id)
    out = []
    for ex, right in zip(lesson["exercises"], correct_mask):
        out.append(_correct_answer(ex) if right else _wrong_answer(ex))
    return out


def _exercise(lesson_id: str, index: int) -> dict:
    return _lesson(lesson_id)["exercises"][index]


# u1_l1: MC, chart spotter, MC
U1_L1_CORRECT = _answers("u1_l1", [True, True, True])
U1_L1_ONE_OF_THREE = _answers("u1_l1", [True, False, False])   # 1/3 = 33 %
U1_L1_TWO_OF_THREE = _answers("u1_l1", [True, True, False])    # 2/3 = 67 %
# 10 + 10 + 15 (1.5x combo on the 3rd) + xpReward 20 + flawless bonus 10
U1_L1_XP_PERFECT = 65
U1_L1_XP_REWARD = 20

# u1_l2: MC, chart spotter, sequence
U1_L2_CORRECT = _answers("u1_l2", [True, True, True])

# Unit 1 boss: chart spotter, MC, MC
U1_BOSS_ALL_WRONG = _answers("u1_boss", [False, False, False])
U1_BOSS_TWO_OF_THREE = _answers("u1_boss", [True, True, False])  # 67 % < 80 % boss threshold
U1_L1_TO_L4_DONE = {lid: {"bestScore": 1, "attempts": 1, "masteryTier": 3}
                    for lid in ("u1_l1", "u1_l2", "u1_l3", "u1_l4")}

# Refill drill = u1_l1_e1 + u2_l1_e1
REFILL_ALL_CORRECT = [_correct_answer(_exercise("u1_l1", 0)), _correct_answer(_exercise("u2_l1", 0))]
REFILL_ALL_WRONG = [_wrong_answer(_exercise("u1_l1", 0)), _wrong_answer(_exercise("u2_l1", 0))]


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
