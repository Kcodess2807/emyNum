"""The causes and the go/no-go rule decide what gets built, so they are checked with hand-made traces."""
from emynum.bench.compare import RULE_LIVE, SETUPS, causes, decide, pooled


def turn(at, wait, read=20, turn=1, session="a", **more):
    row = {"session": session, "turn": turn, "step": "reply", "intended_ms": at, "sent_ms": at, "wait_ms": wait,
           "done_ms": at + wait + 100, "prompt_tokens": 3000, "reusable_tokens": 2980, "cached_tokens": 3000 - read,
           "read_tokens": read, "read_ms": 30, "audit_changed_at": None, "pressure": 1.0} | more
    if more.get("hung_up"):
        del row["done_ms"]
    return row


def labels(*turns):
    return [cause for _, cause in causes(list(turns))]


def test_each_cause_is_told_apart():
    assert labels(turn(0, 50)) == ["fine"]
    assert labels(turn(0, 3000, read=3000)) == ["read again"]
    assert labels(turn(0, 900)) == ["copying"]
    assert labels(turn(0, 900), turn(500, 50, session="b")) == ["engine busy", "fine"]
    assert labels(turn(0, 900), turn(5000, 50, session="b")) == ["copying", "fine"]
    assert labels(turn(0, 10_000, hung_up=True)) == ["hung up"]
    assert labels(turn(0, 3000, read=3000, audit_changed_at=11)) == ["ours"]


def test_first_turns_and_errors_are_not_returning_turns():
    assert labels(turn(0, 3000, read=3000, turn=0), turn(9000, 0, error="x")) == []
    assert labels(turn(0, 900, turn=0, step="after tool")) == ["copying"]


def table(slow, fast, live=RULE_LIVE):
    runs = {seed: [turn(i * 20_000, *w) for i, w in enumerate([slow] * 2 + [fast] * 8)] for seed in (7, 8, 9)}
    return {(s, n): pooled(runs) for s in SETUPS for n in live}


def test_rule():
    assert decide(table((3000, 3000), (50,)))[-1] == "DECISION: GO"
    assert decide(table((50,), (50,)))[-1] == "DECISION: NO-GO"
    assert "missing" in decide(table((50,), (50,), live=RULE_LIVE[:1]))[-1]


def test_rule_uses_the_best_setup_not_the_default():
    mixed = table((3000, 3000), (50,)) | {k: v for k, v in table((50,), (50,)).items() if k[0] == "split-keep"}
    assert decide(mixed)[-1] == "DECISION: NO-GO"
    assert "separate, no parking" in decide(mixed)[0]
