"""How long does a caller wait, depending on where their conversation's cache is and how long it is?

    python -m emynum.bench.first_token [--tokens 500 2000 4000] [--trials 7] [--name cost-curves]

Each trial invents a new conversation, so nothing is left over from the trial before.
"""
import argparse
import asyncio
import json
import random
import statistics
import time
from pathlib import Path

from emynum.gateway.engine import Engine

WORDS = ("appointment doctor Thursday morning clinic please move change report blood test Friday evening "
         "name number wait check calendar free slot three five confirm cancel mother son fever week").split()
NEW_WORDS = 25  # what the caller just said


async def conversation(engine, rng, tokens):
    text = f"Call {rng.getrandbits(64):x}. "
    while True:
        text += "".join(f"{who}: {' '.join(rng.choices(WORDS, k=14))}.\n" for who in ("Caller", "Agent") * 40)
        ids = await engine.tokenize(text)
        if len(ids) >= tokens + NEW_WORDS * 3:
            return ids


async def trial(engine, rng, n):
    me, other = await conversation(engine, rng, n), await conversation(engine, rng, n)
    rows = {}

    def note(name, reply, **extra):
        rows[name] = {"ttft_ms": reply.ttft_ms, "total_ms": reply.total_ms, "prompt_ms": reply.prompt_ms,
                      "cached": reply.cached, "computed": reply.computed, "slot": reply.slot, **extra}

    note("nothing cached", await engine.complete(me[:n]))
    note("still on the GPU", await engine.complete(me[:n + NEW_WORDS]))
    await engine.complete(other[:n])  # someone else calls
    note("after another call", await engine.complete(me[:n + NEW_WORDS * 2]))
    await engine.complete(other[:n + NEW_WORDS])
    note("the warm-up itself", await engine.complete(me[:n + NEW_WORDS * 2], n_predict=0))
    note("after a warm-up", await engine.complete(me[:n + NEW_WORDS * 3]))

    slot = rows["after a warm-up"]["slot"]
    for action in ("save", "erase", "restore"):  # DESIGN.md approach B
        start = time.perf_counter()
        info = await engine.slot_file(slot, action, None if action == "erase" else "probe.bin")
        rows[f"slot file: {action}"] = {"total_ms": (time.perf_counter() - start) * 1000, "engine": info}
    return rows


def wait_ms(row):
    return row.get("ttft_ms") or row["total_ms"]


def show(tokens, trials):
    print(f"\n{tokens}-token conversation, {len(trials)} trials. Milliseconds, median (min to max)\n")
    print(f"{'where the cache was':<22}{'wait for first token':<25}{'of it, reading':>15}{'tokens reused':>17}{'tokens read':>21}")
    for name in trials[0]:
        ms = [wait_ms(t[name]) for t in trials]
        wait = f"{statistics.median(ms):.0f} ({min(ms):.0f} to {max(ms):.0f})"
        read = [t[name]["prompt_ms"] for t in trials if "prompt_ms" in t[name]]
        read = f"{statistics.median(read):.0f}" if read else ""
        seen = {(t[name]["cached"], t[name]["computed"]) for t in trials if "cached" in t[name]}
        cached, computed = (" / ".join(str(x) for x in sorted({s[i] for s in seen})) for i in (0, 1))
        print(f"{name:<22}{wait:<25}{read:>15}{cached:>17}{computed:>21}")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8080")
    ap.add_argument("--tokens", type=int, nargs="+", default=[4000], help="two calls of this size must fit on the GPU")
    ap.add_argument("--trials", type=int, default=7)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--name", help="save the raw numbers to experiments/<name>")
    a = ap.parse_args()
    engine, rng = Engine(a.url), random.Random(a.seed)
    out = Path("experiments") / a.name if a.name else None
    if out:
        out.mkdir(parents=True)  # refuses to overwrite an earlier run
    await trial(engine, rng, a.tokens[0])  # thrown away: the GPU's clocks need waking up
    results = {n: [] for n in a.tokens}
    for _ in range(a.trials):  # every size once per round, in a new order, so heat doesn't favour one size
        for n in rng.sample(a.tokens, len(a.tokens)):
            results[n].append(await trial(engine, rng, n))
    slots = await engine.slots()
    await engine.close()

    for n, trials in results.items():
        show(n, trials)
    if out:
        (out / "first_token.json").write_text(json.dumps({"args": vars(a), "trials": results, "slots": slots}, indent=1),
                                              encoding="utf-8")
        print(f"raw numbers: {out}")


if __name__ == "__main__":
    asyncio.run(main())
