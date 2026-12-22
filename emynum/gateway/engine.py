"""The only file that talks to llama-server."""
import json
import time
from dataclasses import dataclass

import httpx


@dataclass
class Reply:
    text: str
    ttft_ms: float | None  # client side: request sent -> first token received. None if no token was asked for
    total_ms: float
    slot: int
    cached: int  # prompt tokens reused from the cache
    computed: int  # prompt tokens the GPU had to read
    prompt_ms: float  # server side: time spent reading the prompt


class Engine:
    def __init__(self, url="http://127.0.0.1:8080", transport=None):
        self.http = httpx.AsyncClient(base_url=url, timeout=120, transport=transport)

    async def tokenize(self, text: str) -> list[int]:
        return (await self._post("/tokenize", {"content": text}))["tokens"]

    async def complete(self, prompt: list[int], n_predict=1, slot=-1, cache=True) -> Reply:
        """n_predict=0 only loads the prompt into the cache: the 'warm-up' of DESIGN.md approach A."""
        body = {"prompt": prompt, "n_predict": n_predict, "id_slot": slot, "cache_prompt": cache,
                "stream": True, "temperature": 0, "ignore_eos": True}
        text, first, last = [], None, None
        start = time.perf_counter()
        async with self.http.stream("POST", "/completion", json=body) as r:
            if r.status_code != 200:
                raise RuntimeError(f"engine said {r.status_code}: {(await r.aread()).decode()}")
            async for line in r.aiter_lines():
                if not line.startswith("data: ") or line == "data: [DONE]":
                    if line.startswith("error"):
                        raise RuntimeError(line)
                    continue
                last = json.loads(line[6:])
                if "error" in last:
                    raise RuntimeError(last["error"])
                if n_predict and first is None and (last.get("content") or last.get("tokens")):
                    first = time.perf_counter()
                text.append(last.get("content", ""))
        end = time.perf_counter()
        if not last or "timings" not in last:
            raise RuntimeError("the stream ended before the engine reported its timings")
        t = last["timings"]
        return Reply("".join(text), (first - start) * 1000 if first else None, (end - start) * 1000,
                     last["id_slot"], t["cache_n"], t["prompt_n"], t["prompt_ms"])

    async def slots(self) -> list[dict]:
        r = await self.http.get("/slots")
        r.raise_for_status()
        return r.json()

    async def slot_file(self, slot: int, action: str, name: str | None = None) -> dict:
        """action: save | restore | erase"""
        return await self._post(f"/slots/{slot}?action={action}", {"filename": name} if name else {})

    async def _post(self, path, body):
        r = await self.http.post(path, json=body)
        if r.status_code != 200:
            raise RuntimeError(f"engine said {r.status_code} to {path}: {r.text}")
        return r.json()

    async def close(self):
        await self.http.aclose()
