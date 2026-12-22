import asyncio
import json

import httpx
import pytest

from emynum.gateway.engine import Engine

DONE = {"content": "", "stop": True, "id_slot": 2, "timings": {"cache_n": 90, "prompt_n": 10, "prompt_ms": 5.0}}


def ask(*events, n_predict=2):
    body = "".join(f"data: {json.dumps(e)}\n\n" for e in events)
    engine = Engine(transport=httpx.MockTransport(lambda request: httpx.Response(200, text=body)))
    return asyncio.run(engine.complete([1, 2], n_predict=n_predict))


def test_reads_tokens_and_timings():
    r = ask({"content": "Hi", "tokens": [7]}, {"content": " there", "tokens": [8, 9]}, DONE)
    assert r.tokens == [7, 8, 9]
    assert (r.text, r.slot, r.cached, r.computed) == ("Hi there", 2, 90, 10)
    assert 0 < r.ttft_ms <= r.total_ms


def test_warm_up_has_no_first_token():
    assert ask(DONE, n_predict=0).ttft_ms is None


def test_a_cut_stream_is_an_error():
    with pytest.raises(RuntimeError):
        ask({"content": "Hi"})


def test_gives_up_only_while_waiting_for_the_first_token():
    class Slow(httpx.AsyncByteStream):
        def __init__(self, before, after):
            self.before, self.after = before, after

        async def __aiter__(self):
            await asyncio.sleep(self.before)
            yield b'data: {"content": "Hi", "tokens": [1]}\n\n'
            await asyncio.sleep(self.after)
            yield f"data: {json.dumps(DONE)}\n\n".encode()

    def reply(before, after):
        engine = Engine(transport=httpx.MockTransport(lambda request: httpx.Response(200, stream=Slow(before, after))))
        return asyncio.run(engine.complete([1], patience_s=.1))

    assert reply(0, .3).text == "Hi"  # slow to finish, but they already hear it
    with pytest.raises(TimeoutError):
        reply(.3, 0)
