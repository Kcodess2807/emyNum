# Design log

What we decided, what we found, and what it changed. Newest first. `DESIGN.md` says what the plan is now; this file says how it got that way.

Each entry: what happened, the evidence, and what we do about it. Old entries are not rewritten. If one turns out wrong, a new entry says so.

---

## 2026-12-23: Milestone 0, the engine is running

**Built:** `deploy/get-engine.sh`, `deploy/start-engine.sh`, `deploy/in-wsl.sh`, `emynum/gateway/engine.py`, `emynum/bench/first_token.py`, three unit tests.

### Result

A 4,000-token call on the RTX 3050 Laptop (4 GB). Wait for the first token in milliseconds: median of 7 trials, with the lowest and highest in brackets.

| Where the caller's cache was | Shared space, engine defaults | Shared space, idle parking off | Separate space per call |
|---|---|---|---|
| Nowhere: read everything | 5131 (2983 to 7315) | 3439 (2548 to 3791) | 3825 (3288 to 6701) |
| Still on the GPU | **44** (43 to 99) | 50 (45 to 69) | 50 (43 to 110) |
| After one other call spoke | **762** (471 to 1593) | 3360 (53 to 3833) | 3073 (1343 to 5583) |
| Warm-up sent first, then the real request | **47** (38 to 88) | 54 (47 to 58) | 45 (39 to 242) |

Raw numbers: `experiments/2026-12-23-m0-first-token/`. "Shared space" is `--kv-unified` with 4 slots, "separate" is `--no-kv-unified` with 3 slots. Both have 12,288 tokens in total.

### Finding 1: the default makes callers wait even when there is room

Two 4,000-token calls fit in the 12,288-token GPU space. Yet after the other call spoke, the first caller waited 762 ms instead of 44 ms.

The cause is in the engine's source (`server-context.cpp`, `cache_idle_slots`). When any request starts, every idle call is copied to RAM and, with shared space, removed from the GPU. The new request waits for those copies.

**What it changes:** our baseline has more room for improvement than we feared, but part of it can be won with a flag. We must compare against the *best* stock setup, not only the default, or our result would be unfair.

### Finding 2: with idle parking off, a full GPU wipes the wrong caller

The engine then removes the first idle call it finds in slot order, without saving it to RAM. In the log it wiped the call that had spoken a few milliseconds earlier. The next reply had to read all 4,000 tokens again (about 3.4 s). The authors' own comment above that function (`try_clear_idle_slots`) asks for a "smarter decision which slot to clear".

**What it changes:** milestone 6 now has a precise target.

### Finding 3: the early warm-up works

Sending the prompt with `n_predict: 0` brings the cache back without generating anything. The real request then took 47 ms. The warm-up itself took 595 ms (457 to 2576).

**What it changes:** approach A in `DESIGN.md` §6 is viable. If the caller speaks for longer than the warm-up takes, the copy is hidden behind their speech.

### Finding 4: slot files are not too slow

A 4,075-token slot file is 446 MiB. On a RAM disk, restoring took 243 ms and saving 950 ms (medians, default setup).

**What it changes:** approach B stays in. It was at risk of being dropped.

### Problems we hit

| Problem | Cause | Fix |
|---|---|---|
| The engine ran on the CPU without any error | The CUDA libraries unpack into their own folder and weren't found | Corrected the path. The start script now refuses to run if no GPU is visible |
| The default RAM cache (8 GB) is bigger than this WSL (6 GB) | `.wslconfig` limits WSL on purpose | `--cache-ram 3072`, about six parked 4K calls |
| Times vary a lot between trials | Reading on the GPU is fairly steady within a run. The copies to RAM are not, and Windows had only about 700 MB of memory free. The GPU also reached 82 °C | The report now shows reading time separately. Not solved; see below |

### Not yet known

- **How much of the copy time is this laptop being short of memory.** Before milestone 2 we rerun with other programs closed.
- **Reading speed differed between runs** (2.4 s against 3.3 s for the same work). Heat is the likely cause, not proven. Milestone 2 must mix the order of the setups instead of running one after another.
- **Separate space with idle parking off** has not been measured. It may be the strongest stock setup, so it goes into the baseline.
- Seven trials with two callers show the mechanism. They say nothing yet about many callers at once.

### Decisions

| Decision | Why |
|---|---|
| Use the ready-made CUDA build `b13633` instead of compiling | Pinned by hash and nothing to install. We compile only for the engine patch |
| `--fit off` | Otherwise the engine may quietly shrink the context to fit |
| The measuring program runs inside WSL, beside the engine | No Windows-to-WSL network hop in the timings |
| Report p90 instead of p95 | Matches the README |

---

## 2026-12-22: Design approved, voice features added

- Seven features chosen from a list of twelve (`DESIGN.md` §11). The test was: does it give the gateway a signal, or the write-up a number?
- Left out: speech-to-speech, phone numbers, CRM, and small/large model routing.
- The repo went private and the site went live at emynum.arushk.tech. The repo has to be public again by milestone 5, after `site-src/` is removed from its history.

## 2026-12-20: The main choices

- **Measure first.** llama.cpp already parks idle calls in RAM. If it does that well, the gateway isn't needed, so we find out before building it.
- **Laptop only.** Results are for one 4 GB card and we claim nothing beyond it.
- **WSL2 Ubuntu** for running, **local speech models on the CPU** for the live call.
- **The measured write-up is the must-have.** The engine patch and the second server are extras.
- **Python for the gateway**, C++ only for the patch.
