"""Plays a workload against the engine and saves everything that happened.

    python -m emynum.bench.run --name first-try [--calls 20 --live 6] [--fault clock]
"""
import argparse
import asyncio
import contextlib
import json
import shutil
from pathlib import Path

from emynum.bench.report import summary
from emynum.gateway.engine import Engine
from emynum.harness.session import Clock, Trace
from emynum.sim.callers import FAULTS, play
from emynum.sim.workload import generate

NVIDIA_SMI = shutil.which("nvidia-smi") or "/usr/lib/wsl/lib/nvidia-smi"
GPU_FIELDS = "timestamp,memory.used,utilization.gpu,clocks.sm,temperature.gpu,power.draw"


@contextlib.asynccontextmanager
async def gpu_log(path):
    """One line a second. Heat and clock speed explain differences that would otherwise look like results."""
    with open(path, "w") as f:
        p = await asyncio.create_subprocess_exec(NVIDIA_SMI, f"--query-gpu={GPU_FIELDS}", "--format=csv", "-l", "1", stdout=f)
        try:
            yield
        finally:
            p.terminate()
            await p.wait()


async def progress(trace, total):
    while True:
        await asyncio.sleep(10)
        held = f"{sum(trace.live.values()):,} tokens"
        print(f"  {trace.clock.now() / 1000:4.0f} s   {len(trace.live)} calls live, needing {held} "
              f"({sum(trace.live.values()) / trace.capacity:.1f}x)   {len(trace.turns)}/{total} requests", flush=True)


async def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True, help="results go to experiments/<name>")
    ap.add_argument("--url", default="http://127.0.0.1:8080")
    ap.add_argument("--calls", type=int, default=20)
    ap.add_argument("--live", type=float, default=6, help="roughly how many calls overlap")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--longest-record", type=int, default=2000, help="most words of notes about one caller. 1800 keeps "
                    "every call under 4,096 tokens, so it fits in a separate slot")
    ap.add_argument("--capacity", type=int, default=12288, help="tokens the GPU can hold (CTX in start-engine.sh)")
    ap.add_argument("--fault", choices=FAULTS, help="; ".join(f"{k}: {v}" for k, v in FAULTS.items()))
    a = ap.parse_args()

    engine = Engine(a.url)
    about = await engine.about()
    if about["prompt_tokens_so_far"]:
        print("WARNING: this engine has already served requests. Its caches may help this run. Restart it for real results.")
    calls = generate(a.seed, a.calls, a.live, record_words=(900, a.longest_record))
    total = sum(1 + bool(t.tool) for c in calls for t in c.turns)
    out = Path("experiments") / a.name
    out.mkdir(parents=True)  # refuses to overwrite an earlier run
    (out / "config.json").write_text(json.dumps({"args": vars(a), "engine": about, "requests": total}, indent=1))
    print(f"{len(calls)} calls, {total} requests, about {a.live:g} at once -> {out}")

    with open(out / "turns.jsonl", "w", encoding="utf-8") as t, open(out / "events.jsonl", "w", encoding="utf-8") as e:
        async with gpu_log(out / "gpu.csv"):
            trace = Trace(Clock(), a.capacity, turns_file=t, events_file=e)
            ticker = asyncio.create_task(progress(trace, total))
            results = await asyncio.gather(*(play(c, engine, trace, a.fault) for c in calls), return_exceptions=True)
            ticker.cancel()
    await engine.close()
    for call, r in zip(calls, results):
        if isinstance(r, BaseException):
            print(f"FAILED {call.name}: {type(r).__name__}: {r}")
    print("\n" + summary(trace.turns, total))


if __name__ == "__main__":
    asyncio.run(main())
