# Design log

What we decided, what we found, and what it changed. Newest first. `DESIGN.md` says what the plan is now; this file says how it got that way.

Each entry: what happened, the evidence, and what we do about it. Old entries are not rewritten. If one turns out wrong, a new entry says so.

---

## 2026-12-23: Turn-end detection, tested on real phone calls

**Built early,** while the laptop was too busy for milestone 2: `voice/turn_end.py` (the rules) and `bench/turn_end.py` (the test). 8 unit tests. Nothing uses it yet; the live call will.

**The rules:** wait 1,600 ms if the last word leaves the sentence open ("and", "the", "um"), 600 ms if the turn is 15 words or shorter, otherwise 900 ms. No trained model.

**The test:** Switchboard, over 2,400 recorded phone conversations with every word timed. A pause the speaker ends themselves was not the end of the turn; one the other person answers was. The word list and waits were chosen on the odd-numbered calls. These scores are from the even-numbered ones (138,270 pauses):

| | Talks into an unfinished pause | Wait at a real end |
|---|---|---|
| Fixed 700 ms | 25.4% | 700 ms |
| Fixed 1,000 ms | 10.5% | 1,000 ms |
| **Our rules** | **10.3%** | **864 ms** |
| Fixed wait that interrupts as often as our rules | 10.3% | 1,007 ms |

### Finding 1: the words help, but only a little

About 140 ms faster (14%) for the same number of interruptions. On turns of up to 15 words it is 695 against 823 ms, with 18.9% talked into. If speech-to-text drops "um", as some do, interruptions rise from 10.3% to 12.3%.

**What it changes:** we keep the rules, since they are a few lines, but don't present them as a breakthrough. One in ten pauses is still talked into, so barge-in has to work well. Tone of voice is what these rules can't hear.

### Finding 2: this wait may be bigger than the one we are working on

600 to 1,600 ms pass *before* the model is even asked. With the cache on the GPU, the first token took 44 ms.

**What it changes:** the gateway gets a second chance to act early. When the caller falls silent, it can fetch the cache during this wait, before we're sure they have finished. A warm-up took 595 ms (median, milestone 0), so this could cover even a short "yes". An idea to test in milestone 3, not a result. The write-up must also say that our 600 ms target leaves this wait out.

### Finding 3: real people speak faster than our fake callers

3.3 words a second, against the 2.5 we assumed. Faster speech leaves less time to fetch a cache behind it. **Changed** in `sim/workload.py` before the sweep, since changing it later would mean measuring everything again. The agent still speaks at 2.5. Milestone 1's runs used the old speed, so they can't be compared directly with new ones.

### Limits

- These are Americans chatting with strangers, not clinic callers. They also know the other side is human.
- Hindi words are in the list but untested on real speech.
- Turns that are only "yeah" or "uh-huh" were left out, because we can't tell answering from listening.
- The transcript is hand-corrected. Real speech-to-text makes mistakes and arrives late.

---

## 2026-12-23: Runs now watch the laptop from start to finish

**Why:** the busy check only looked before a run. Other jobs on this laptop start and stop all day, so one could spoil a run halfway and nobody would know.

**Now:** `deploy/laptop.ps1` reads free memory and the CPU used by programs *outside* WSL, so the engine's own work isn't counted. `experiment.sh` reads it every 15 seconds into `laptop.txt`. If other programs were busy in more than a fifth of the samples, the run is marked unfair, and `sweep.sh` sets it aside as `.disturbed-…` and repeats it.

**Tested** in WSL with a pretend engine: a good run, a disturbed one and a failed reading each end as they should. The real engine has not run under the new script yet.

**Bugs the test caught before any real run:** a failed CPU reading showed up as "0% busy", and a cleanup step made good runs look failed, which would have stopped the sweep after its first run.

**Still blind to:** a program that uses the GPU but hardly any CPU. `gpu.csv` and `laptop.txt` would show its memory, but nothing flags it.

---

## 2026-12-23: Milestone 2 built, not yet measured

**Built:** `deploy/sweep.sh` (every run in one command, can be stopped and continued), `bench/compare.py` (tables, charts, the go/no-go rule), several conversation sizes in `bench/first_token.py`, and stricter checks in `deploy/experiment.sh`. 21 unit tests.

**Not measured yet.** When we were ready, the laptop was rendering a video, training two models and running Blender. The CPU was at 100%, 2.9 GB of the 4 GB GPU was taken, and WSL couldn't start. Any number from then would describe those programs, not llama.cpp.

**Not tested yet:** the new checks in `experiment.sh` on the real engine. The sweep's order, refusing, crashing and resuming were tested with a stand-in script, and the charts with invented data that isn't in the repo.

### Decisions

| Decision | Why |
|---|---|
| The go/no-go rule was written before the data (`DESIGN.md` §7.2) | Choosing a threshold after seeing the results lets us pick the answer |
| A run now *refuses* to start when the laptop is busy, instead of warning | Milestone 1's warning would have been easy to ignore at 3 a.m. `FORCE=1` overrides it, and the report then marks the run as unfair |
| Four setups × four loads × three seeds, order mixed within each seed | Stopping early still leaves complete comparisons, and a slowly heating laptop doesn't favour one setup |
| Notes about each caller are capped at 1,800 words in the sweep | The longest calls came close to 4,096 tokens, which is all a separate slot holds. They would have failed for a reason unrelated to the question |
| Separate space gets 3 slots, shared space 4 | Both have 12,288 tokens. Four separate slots would hold only 3,072 each, too little for one call |
| "Copying" is only claimed when nobody else was being served | From outside, copying and queueing look the same. So the cache's share is a lower bound |
| **Grafana moves to milestone 3** | It would run in the same 6 GB of WSL as the engine and disturb the measurement. Charts come from the saved traces instead. It becomes useful once the gateway has live metrics |

---

## 2026-12-23: Milestone 1, twenty simulated callers

**Built:** the call generator (`sim/workload.py`), the callers (`sim/callers.py`), the harness (`harness/prompt.py`, `audit.py`, `session.py`), the runner and summary (`bench/run.py`, `report.py`), and `deploy/experiment.sh`, which gives every run a fresh engine. 17 unit tests, no GPU needed.

### Is it done?

| Promise | Result |
|---|---|
| 20 calls run and every request has a trace line | Yes. Requests nobody answered in time are in the trace too |
| Scripts include interruptions, slow tools and a language switch | Yes: 15 interruptions, 35 tool calls, 3 callers who switch to Hindi |
| The audit catches a changed prompt | Yes, on the real engine with a clock at the top of the prompt: it named the token, `09:00` became `09:01`. The rewritten-instructions mistake is only tested on the pretend engine |
| No false alarms | 0 in 331 requests across the four runs without a planted mistake |

### The runs

One run each, so these show what happens, not how often. **Not results to publish**, for the reason in finding 1.

| Run | Hung up | Typical wait (p50) | Slow wait (p90) |
|---|---|---|---|
| 20 calls, about 6 at once, callers never give up (one call lost to a bug, below) | (not allowed) | 23,667 ms | 76,364 ms |
| The same, callers leave after 10 s of silence | 9 of 20 | 2,757 ms | 9,870 ms |
| 6 calls, about 2 at once | 2 of 6 | 608 ms | 8,924 ms |
| **The same 6 calls, engine's idle parking off** | **0 of 6** | **258 ms** | **1,709 ms** |

### Finding 1: on this laptop, copying to RAM is the biggest cost

Two callers waited over 10 seconds while the GPU had room to spare. The engine copies idle calls to RAM before each request and serves nobody meanwhile. Windows had under 1 GB free and was holding 4.3 GB in compressed memory, so space had to be found for each copy.

We predicted that without the copies the long waits would vanish. They did.

**What it changes:** the copy cost we measured belongs partly to a laptop short of memory, not to the method. `experiment.sh` now records free memory and GPU temperature, waits for the GPU to cool, and warns when memory is short. **Milestone 2 needs other programs closed, with about 6 GB free.**

### Finding 2: the engine keeps callers who hung up and forgets callers who are still there

With parking off, the engine wiped call-05 in the middle of its call while two finished calls were still on the GPU. The live calls needed only 0.7 times the space.

**What it changes:** `call_end`, the simplest signal of all, may be worth a lot. Milestone 3 should measure the gateway with *only* that signal before adding the clever part. If it gets most of the gain, we say so.

### Finding 3: overload feeds itself

With endlessly patient callers, waits climbed past 100 seconds. Slow replies make calls last longer, so more calls overlap (16 instead of about 6), which makes replies slower. The engine also began pausing requests, throwing away their cache and re-reading it.

**What it changes:** callers now hang up after 10 seconds. A hang-up counts as a 10-second wait, so it can't disappear from the results. "How many callers hung up" becomes a headline measure.

### Problems we hit

| Problem | Cause | Fix |
|---|---|---|
| One call dropped with an empty `ReadError` | The engine closes idle connections after 5 seconds, and so did our client, so sometimes both at once | Our client now lets go after 2 seconds |
| The GPU reached 95 °C and slowed down | A thin laptop under steady load | Wait for it to cool before each run; log temperature and clock every second |

### Decisions

| Decision | Why |
|---|---|
| New calls arrive on schedule, but *within* a call people wait for the answer before speaking | That is how phone calls work. `DESIGN.md` said every request is on a fixed schedule, which would have callers talking over a slow agent |
| Waiting is counted from the moment the caller stops speaking | Nothing on our side can hide in the gap |
| We keep the engine's own reply tokens | Converting text back to tokens could differ and break our own cache |
| Replies have a fixed length | Every policy then does the same work |
| An interruption takes effect once the reply is fully written | Writing (about 68 tokens a second for one caller) is far faster than speaking (about 3). Stopping the engine midway comes with the live call |

**Assumptions to challenge,** all in `sim/workload.py`: silences of 0.3 to 2.5 s, 2.5 words a second, tools taking 0.6 to 6 s, 15% interruptions, 10 s of patience. We made these up; they are not from recordings.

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
