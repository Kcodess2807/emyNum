"""The rig against a pretend engine: no GPU, and time runs 100 times faster."""
import asyncio

import pytest

from emynum.bench.report import percentile, summary, why
from emynum.gateway.engine import Reply
from emynum.harness.audit import first_change
from emynum.harness.session import Clock, Trace
from emynum.sim.callers import play
from emynum.sim.workload import generate


class PretendEngine:
    """One token per character. Remembers every prompt it has seen, so only changed prompts miss."""

    def __init__(self, stuck_after=None):
        self.seen, self.stuck_after = [], stuck_after

    async def tokenize(self, text):
        return [ord(c) for c in text]

    async def detokenize(self, tokens):
        return "".join(map(chr, tokens))

    async def complete(self, prompt, n_predict, patience_s=None):
        if self.stuck_after is not None and len(self.seen) >= self.stuck_after:
            async with asyncio.timeout(patience_s):
                await asyncio.sleep(60)

        def shared(old):
            return next((i for i, (a, b) in enumerate(zip(old, prompt)) if a != b), min(len(old), len(prompt)))
        cached = max(map(shared, self.seen), default=0)
        reply = [ord("x")] * n_predict
        self.seen.append(prompt + reply[:-1])
        return Reply("x" * n_predict, reply, .01, .02, 0, cached, len(prompt) - cached, .01)


def run(calls, fault=None, engine=None):
    trace, engine = Trace(Clock(speed=100), 12288), engine or PretendEngine()

    async def everyone():
        await asyncio.gather(*(play(c, engine, trace, fault) for c in calls))
    asyncio.run(everyone())
    return trace


CALLS = generate()


def test_same_seed_same_calls():
    assert generate() == CALLS != generate(seed=8)


def test_default_workload_covers_what_milestone_1_promises():
    turns = [t for c in CALLS for t in c.turns]
    assert len(CALLS) == 20
    assert any(t.cuts_in_ms for t in turns) and any(t.tool for t in turns)
    assert any({"en", "hi"} == {t.lang for t in c.turns} for c in CALLS)


def test_every_request_is_traced_and_nothing_is_flagged():
    trace = run(CALLS)
    assert len(trace.turns) == sum(1 + bool(t.tool) for c in CALLS for t in c.turns)
    assert any(t["interrupted"] for t in trace.turns)
    assert [t for t in trace.turns if t["audit_changed_at"] is not None] == []
    assert {why(t) for t in trace.turns} == {"first turn", "remembered"}
    assert trace.live == {}
    for c in CALLS:
        kinds = [e["type"] for e in trace.events if e["session"] == c.name]
        assert (kinds[0], kinds[-1]) == ("call_start", "call_end")
        assert kinds.count("speech_start") == kinds.count("turn_end") == len(c.turns)


def test_a_clock_in_the_prompt_is_caught_on_every_later_turn():
    trace = run(CALLS[:3], fault="clock")
    replies = [t for t in trace.turns if t["step"] != "after tool"]
    assert all((t["audit_changed_at"] is not None) == (t["turn"] > 0) for t in replies)
    caught = next(t for t in replies if t["turn"] == 1)
    assert "09:00" in caught["audit_was"] and "09:01" in caught["audit_now"]


def test_rewriting_the_instructions_for_hindi_is_caught_once_per_switch():
    switchers = [c for c in CALLS if {"en", "hi"} == {t.lang for t in c.turns}]
    trace = run(switchers, fault="language")
    assert sum(t["audit_changed_at"] is not None for t in trace.turns) == len(switchers)


def test_a_caller_hangs_up_when_the_engine_stops_answering():
    trace = run(CALLS[:1], engine=PretendEngine(stuck_after=2))
    assert [bool(t.get("hung_up")) for t in trace.turns] == [False, False, True]
    assert trace.turns[-1]["wait_ms"] == 10_000 and trace.live == {}
    assert trace.events[-1]["type"] == "call_end"
    assert "1 of 1 callers hung up" in summary(trace.turns)


@pytest.mark.parametrize("before, after, cut, expected", [
    ([1, 2, 3], [1, 2, 3, 4], None, None),
    ([1, 2, 3], [1, 9, 3, 4], None, 1),
    ([1, 2, 3], [1, 2], None, 2),
    ([1, 2, 3, 4], [1, 2, 9], 2, None),  # an interruption cut from 2 on
    ([1, 2, 3, 4], [9, 2, 9], 2, 0),  # but something earlier changed too
    ([], [1], None, None),
])
def test_first_change(before, after, cut, expected):
    assert first_change(before, after, cut) == expected


def test_percentile():
    assert percentile([5, 1, 3, 2, 4], 50) == 3
    assert percentile(range(1, 11), 90) == 9
    assert percentile([7], 90) == 7
