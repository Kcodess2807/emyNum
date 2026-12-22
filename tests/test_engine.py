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
    r = ask({"content": "Hi"}, {"content": " there"}, DONE)
    assert (r.text, r.slot, r.cached, r.computed) == ("Hi there", 2, 90, 10)
    assert 0 < r.ttft_ms <= r.total_ms


def test_warm_up_has_no_first_token():
    assert ask(DONE, n_predict=0).ttft_ms is None


def test_a_cut_stream_is_an_error():
    with pytest.raises(RuntimeError):
        ask({"content": "Hi"})
