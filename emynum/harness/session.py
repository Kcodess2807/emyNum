"""One phone call: its prompt, its signals and one trace line per request to the model.

Used by the simulated callers now and by the live voice loop later, so both take the same path.
"""
import json
import time

from emynum.harness.audit import first_change
from emynum.harness.prompt import Prompt


class Clock:
    """Milliseconds since the run began. speed > 1 makes tests fast; real measurements use 1."""

    def __init__(self, speed=1.0):
        self.speed, self._start = speed, time.perf_counter()

    def now(self) -> float:
        return (time.perf_counter() - self._start) * 1000 * self.speed


class Trace:
    """Collects what happened in a run. `live` maps each call in progress to the tokens it needs cached."""

    def __init__(self, clock: Clock, capacity: int, policy="engine default", turns_file=None, events_file=None):
        self.clock, self.capacity, self.policy = clock, capacity, policy
        self.turns, self.events, self.live = [], [], {}
        self._files = {id(self.turns): turns_file, id(self.events): events_file}

    def add(self, rows: list, row: dict):
        rows.append(row)
        if f := self._files[id(rows)]:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
            f.flush()  # a crashed run still leaves its evidence


class HungUp(Exception):
    """The caller waited too long and left."""


class Session:
    def __init__(self, name: str, engine, trace: Trace, patience_ms: float | None = None):
        self.name, self.engine, self.trace, self.patience_ms = name, engine, trace, patience_ms
        self.prompt = Prompt(engine.tokenize)
        self.turn = 0
        self._engine_has: list[int] = []  # what the engine read or wrote for us last time
        self._cut_at: int | None = None

    def emit(self, kind: str, **extra):
        """call_start | speech_start | turn_end | tool_start | call_end. The gateway will listen to these."""
        self.trace.add(self.trace.events, {"ts": self.trace.clock.now(), "session": self.name, "type": kind, **extra})
        if kind == "call_start":
            self.trace.live[self.name] = len(self.prompt.tokens)
        if kind == "call_end":
            self.trace.live.pop(self.name, None)

    async def interrupted(self, heard_tokens: int):
        self._cut_at = await self.prompt.cut_reply(heard_tokens)

    async def ask(self, role: str, text: str, reply_tokens: int, intended_ms: float, step="reply", **notes):
        """Add what was said and get the reply. intended_ms is when the caller began waiting."""
        clock, trace = self.trace.clock, self.trace
        await self.prompt.add(role, text)
        tokens, known = self.prompt.tokens, self._engine_has
        changed = first_change(known, tokens, self._cut_at)
        trace.live[self.name] = len(tokens)
        row = {"session": self.name, "turn": self.turn, "step": step, "policy": trace.policy,
               "intended_ms": intended_ms, "sent_ms": clock.now(), "prompt_tokens": len(tokens),
               # The most the engine could reuse if it had forgotten nothing. The last token it wrote is never
               # in its cache, hence the -1.
               "reusable_tokens": max(0, len(known) - 1 if self._cut_at is None else self._cut_at),
               "live_calls": len(trace.live), "pressure": round(sum(trace.live.values()) / trace.capacity, 3),
               "interrupted": self._cut_at is not None, "audit_changed_at": changed, **notes}
        if changed is not None:
            row |= {"audit_lost_tokens": len(known) - changed,
                    "audit_was": await self.engine.detokenize(known[max(0, changed - 6):changed + 6]),
                    "audit_now": await self.engine.detokenize(tokens[max(0, changed - 6):changed + 6])}
        try:
            left = None if self.patience_ms is None else (intended_ms + self.patience_ms - clock.now()) / 1000 / clock.speed
            reply = await self.engine.complete(tokens, n_predict=reply_tokens, patience_s=left)
        except TimeoutError:
            # They waited at least this long, so it still counts as a wait instead of vanishing from the results.
            trace.add(trace.turns, row | {"hung_up": True, "wait_ms": self.patience_ms})
            raise HungUp from None
        except Exception as e:
            trace.add(trace.turns, row | {"error": f"{type(e).__name__}: {e}"})
            raise
        first_ms = row["sent_ms"] + reply.ttft_ms * clock.speed
        trace.add(trace.turns, row | {
            "first_token_ms": first_ms, "done_ms": clock.now(), "wait_ms": first_ms - intended_ms,
            "cached_tokens": reply.cached, "read_tokens": reply.computed, "read_ms": reply.prompt_ms,
            "reply_tokens": len(reply.tokens), "slot": reply.slot})
        await self.prompt.add_reply(reply.tokens)
        self._engine_has, self._cut_at = tokens + reply.tokens, None
        trace.live[self.name] = len(self._engine_has)
        return first_ms, reply
