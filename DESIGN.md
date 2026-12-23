# emyNum build design

**Status:** approved 23 December 2026. Milestones 0 and 1 are done. Milestone 2 is built but not yet measured. What we found and why things changed is in `DESIGN_LOGS.md`, how the pieces connect is in `FLOW.md`, and the background is explained in `STUDY.md`.

The README says *what we want to find out*. This document says *what we build to find it out*, in what order, and how we know each step is done.

## 1. What we are building

A voice agent sends its LLM requests through a small service, the **cache gateway**. The gateway also receives the call's signals (reply finished, caller started speaking, tool running, call ended). It uses them to decide, for every conversation, whether its KV cache stays on the GPU, is parked in system RAM, is brought back early, or is dropped. Everything is measured against what llama.cpp does by itself.

### 1.1 What you will have at the end

Five things, all in one repo:

1. **A phone agent you can talk to.** You speak into the laptop's microphone, it answers out loud, and you can interrupt it. It plays a clinic receptionist that can look up and move appointments. The calendar is a fake one with a delay we control.
2. **A crowd of fake callers.** A program that plays many scripted calls at once, as text. It creates the memory pressure that one person talking to a laptop never could.
3. **The cache gateway.** A small web service between those callers and llama.cpp. This is the original part of the project; everything else exists to feed it or to measure it.
4. **A dashboard.** Grafana charts that move while calls run: who is on the GPU, who is parked, and how long each caller waited.
5. **The write-up.** The main charts, what we expected, what happened, and the commands to reproduce it.

It is **not** an app with accounts or a hosted product. It runs from a terminal on one laptop. The public face is the write-up, the website and a short recording of the live call.

**Words used below**

| Word | Meaning |
|---|---|
| **Session** | One phone call, from pick-up to hang-up |
| **Turn** | The caller says something and the agent answers |
| **KV cache** | The model's working memory of a conversation. With it, only the new words are processed. Without it, the whole conversation is read again |
| **Slot** | One conversation's place on the GPU |
| **Hold / park / restore / release** | Keep the cache on the GPU / copy it to system RAM and free its place / copy it back / delete it |
| **TTFT** | Time to first token: how long the model takes to begin answering |
| **Pressure** | How much cache the live calls need, divided by how much fits. Above 1×, somebody has to give up their place |

### 1.2 One busy moment, step by step

Four calls are live and the GPU has room for three. The times are a made-up script, chosen to show each kind of decision.

| Time | On the phone | Signal | What the gateway does | On the GPU | Parked in RAM |
|---|---|---|---|---|---|
| 0.0 s | The agent has finished *writing* its reply to Asha, but 6 s of audio is still playing | `turn_end`, 6000 ms left | Expects Asha to speak in about 7 s (6 s of audio plus a typical 1 s gap). Nobody needs her place, so it holds | Asha, Ravi, Meera | John |
| 1.0 s | John starts talking | `speech_start` | John will need his cache soon. Ravi is mid-reply and can't be moved. Meera is expected in 2 s, Asha in 6 s. **Parks Asha, restores John** | John, Ravi, Meera | Asha |
| 3.0 s | John stops talking | the request arrives | His cache is already back, so only his new words are processed | John, Ravi, Meera | Asha |
| 4.0 s | Ravi's agent looks up the calendar | `tool_start` | That lookup usually takes 5 s. Nobody needs the room, so it holds | John, Ravi, Meera | Asha |
| 7.5 s | Asha starts talking | `speech_start` | Meera is mid-reply. Ravi's lookup is due in 1.5 s. John is listening to a long answer and is expected in 7 s. **Parks John, restores Asha** | Asha, Ravi, Meera | John |
| 9.5 s | Asha stops talking | the request arrives | Ready. She doesn't wait for a restore | Asha, Ravi, Meera | John |
| 12.0 s | Meera hangs up | `call_end` | Releases her cache at once, leaving a free place | Asha, Ravi | John |

**Where the gain would come from.** Without signals, the engine learns that Asha is back only at 9.5 s, when her request arrives. The copy back from RAM starts then, and she waits through it. With signals it starts at 7.5 s and is hidden behind her own speech.

**Where it could fail.** If the copy is so quick that nobody would notice it, the head start is worth nothing. If it takes longer than people speak, it only helps partly. Milestone 2 measures exactly this, before the gateway is written.

### 1.3 What it looks like on screen

The commands and layouts here are proposals. **Every value is invented to show the format; none is a result.**

Running an experiment:

```
$ uv run python -m emynum.bench.run --workload clinic-20 --policy voice-aware --pressure 2
engine    llama.cpp @ <commit>   Llama 3.2 3B
workload  clinic-20: 20 calls, 164 turns, seed 7
audit     164 turns checked, 0 changed prompts
running   [##############------]  live 6   on GPU 3   parked 3
saved     experiments/<date>-voice-aware-2x/
```

One turn from its trace, trimmed. "Why was this caller slow?" is always answered by one line like this:

```json
{"session": "asha", "turn": 4, "policy": "voice-aware",
 "prompt_tokens": 4010, "cached_tokens": 3985,
 "decision": "restore", "reason": "speech_start while parked",
 "restore_ms": 300, "pressure": 1.3}
```

Of 4,010 tokens, 3,985 were remembered and 25 were new. If `cached_tokens` were near zero, the model would have re-read the whole call.

Comparing the policies, which becomes the main table of the write-up:

```
$ uv run python -m emynum.bench.report experiments/<date>-*
policy            TTFT p50   TTFT p90   turns under 600 ms   cache reused
always recompute     ...        ...            ...               ...
engine default       ...        ...            ...               ...
always hold          ...        ...            ...               ...
fixed timeout        ...        ...            ...               ...
voice-aware          ...        ...            ...               ...
oracle               ...        ...            ...               ...
```

The dashboard has four panels:

```
+------------------------------+------------------------------+
| Who is where                 | Wait before each reply       |
| one row per call, coloured   | p50 and p90 over time        |
| GPU / parked / recomputing   |                              |
+------------------------------+------------------------------+
| Memory held vs the budget    | Where the wait went          |
| a line that must not cross   | speech-to-text / cache /     |
| the limit                    | model / text-to-speech       |
+------------------------------+------------------------------+
```

The live call prints the conversation, with the gateway's decisions beside it:

```
you     can I move it to Thursday?            gateway  speech_start  restore
agent   One sec, checking Thursday...         gateway  tool_start    hold (nobody waiting)
agent   Thursday at 3 or 5, which is bett-
you     five please                           gateway  speech_start  already on GPU
```

## 2. Goals, non-goals, failure

**Goals**
1. A measurement rig that can replay many concurrent calls against one GPU and report, per turn, how long the first token took and why.
2. An honest baseline: how good is unmodified llama.cpp under memory pressure?
3. A gateway with interchangeable policies, compared on the same workload.
4. One live voice call running through the same gateway, as proof it is a real agent and not only a benchmark.
5. Results anyone can reproduce: pinned engine commit, model file, configs, raw logs.

**The must-have deliverable is the measured results write-up** (repo, charts, and a plain account of when listening helps and when it doesn't). The engine patch and the two-server phase are built on top only if time allows.

**Non-goals:** telephony or WebRTC, speech-to-speech models, a production-grade service (auth, multi-tenant, autoscaling), a new eviction algorithm (the ranking follows OmniCast), training anything.

**This project has failed if**
- a result can't be reproduced from the repo,
- a number is reported without the baseline next to it,
- the simulator and the live agent take different code paths through the gateway,
- we build the gateway before knowing whether the baseline leaves room to improve.

## 3. What the engine already does

Checked against the llama.cpp server README on 20 December 2026.

| Feature | Flag | Default |
|---|---|---|
| Parallel conversations | `-np, --parallel` | auto |
| One KV buffer shared by all slots | `-kvu, --kv-unified` | on when slots are auto |
| Prompt cache in system RAM | `-cram, --cache-ram` | 8192 MiB |
| Park idle slots in that cache when a new task needs room | `--cache-idle-slots` | on |
| When the shared buffer is full, pause the newest request and recompute it later | `--kv-unified-preempt` | on |
| Save and restore a slot to a file | `--slot-save-path`, `POST /slots/{id}?action=save\|restore\|erase` | off |
| Pick a slot by prompt similarity | `-sps, --slot-prompt-similarity` | 0.10 |
| Prometheus metrics | `--metrics` | off |

**Consequence.** The engine already moves quiet conversations to RAM without being asked. So the README's hypothesis H2 is the heart of the project: the gateway only earns its place if knowing *who speaks next* beats the engine's own choice, or if restoring *before the request arrives* removes a wait the engine can't avoid.

**Confirmed in milestone 0** (version `b13633`, details in `DESIGN_LOGS.md`):
- A reply's `timings` give the tokens reused (`cache_n`), the tokens read (`prompt_n`) and the reading time (`prompt_ms`). That time leaves out copies to and from RAM, so we also time from the client.
- `GET /slots` gives each slot's id, whether it is busy and its token count. It doesn't say which call it belongs to, so the gateway has to remember.
- When any request starts, **every** idle call is copied to RAM first, even if there is room, and the new request waits for it.
- With idle parking off and shared space full, the engine wipes the first idle slot in order and keeps no copy.

**So the baseline is several stock setups, not one:** shared or separate space, each with idle parking on and off. The gateway has to beat the best of them.

## 4. Constraints

- **Machine:** RTX 3050 Laptop, 4 GB VRAM, 16 GB RAM, 12 threads. Windows 11 with WSL2 Ubuntu and Docker 28.
- **Memory arithmetic:** Llama 3.2 3B needs 112 KiB of 16-bit KV per token. With 1.9 GB of quantized weights, 12,288 tokens of cache fit: three 4,096-token calls, leaving about 150 MiB free (measured). WSL is limited to 6 GB of RAM, so the parking space is set to 3 GB, about six such calls. Pressure arrives early, which suits the experiment.
- **One person, 10 to 25 hours a week, one to two months.**
- **Laptop only.** No rented GPU, so every result is for a 4 GB card and we make no claim about how capacity scales with memory. Development runs in WSL2 Ubuntu.

## 5. Architecture

```
 mic/speaker ── voice loop ─┐
                            ├─► harness ──► gateway ──► llama-server (GPU)
 call simulator ────────────┘   (turns,     (policy,        │
                                 prompt,     budget,        └─ system RAM cache
                                 audit)      slots)
                                    └── traces (JSONL) + /metrics ──► Prometheus, Grafana
```

| Process | Does | Does not |
|---|---|---|
| **llama-server** | Runs the model, owns the KV cache | Know anything about calls |
| **gateway** | Maps session to slot, enforces the budget, runs the policy, proxies completions | Build prompts or touch audio |
| **harness** | Turn state, append-only prompt, prefix audit, emits call events | Decide anything about memory |
| **simulator** | Scripted callers with controlled pauses, tools, languages | Slow down new calls when the server is slow. Within a call, people wait for the answer, and hang up after 10 s of silence |
| **voice loop** | VAD, speech-to-text, text-to-speech, interruption | Exist before milestone 4 |

**Two interfaces, both HTTP on localhost:**

```
POST /v1/chat/completions      header X-Session-Id        → streamed tokens (OpenAI-compatible)
POST /v1/events                { session, type, ts, playback_remaining_ms?, tool? }
                               type: call_start | turn_end | tool_start | speech_start | call_end
```

**One trace line per turn** is the unit of every result:

```
session, turn, policy, intended_send_ts, sent_ts, first_token_ts,
prompt_tokens, cached_tokens, decision (hold|park|restore|release|none), reason,
restore_ms, gpu_tokens_held, pressure
```

**How one turn travels through it**

1. The caller stops talking. The harness adds their words to the end of the conversation. It only ever adds, because changing anything earlier makes the cache after that point useless. The one exception is an interruption, where the unheard end of the last reply is cut (§11, feature 6).
2. The **prefix audit** compares the new prompt's tokens with the previous turn's. If something earlier changed, it records where. Otherwise a bug in our prompt would look like a memory problem.
3. The harness sends the prompt to the gateway with the session's id.
4. The gateway checks where that session's cache is, makes room if needed, and forwards the request to llama-server.
5. Tokens stream back through the gateway to the harness. The first one stops the TTFT clock.
6. When the reply is complete, the harness sends `turn_end` with the amount of audio still to play, and the gateway decides what to do with the cache.
7. One trace line is written.

A simulated caller and a live caller differ only before step 1 and after step 5: a script and a timer instead of a microphone and a speaker.

Live calls add the voice stages to the same line, so one report covers both:

```
speech_end_ts, stt_final_ts, first_sentence_ts, first_audio_ts,
interrupted, audio_stop_ms, filler_played
```

Latency is measured from `intended_send_ts`, the moment the caller stops speaking, so a slow server can't hide its own queue. The fields as built are in `harness/session.py`; the gateway's own (`decision`, `reason`, `restore_ms`) arrive with milestone 3.

## 6. How the gateway controls the cache

| | Approach | For | Against |
|---|---|---|---|
| **A** | **Steer the engine's own RAM cache.** Leave `--cache-ram` on. On `speech_start`, send a zero-token warm-up request so the engine pulls that prompt back onto the GPU before the real request. On pressure, choose which session gives up its slot. | No file I/O, least code, uses the engine's fast path | Indirect: the engine still makes the final choice |
| **B** | **Explicit slot files.** Pin each session to a slot with `id_slot`, and call slot save, restore and erase on a RAM disk. | Full control, every decision is ours and is logged | Writes about 448 MiB per 4K call; may be too slow to help |
| **C** | **Change the engine.** Add a per-session retention hint that the server's eviction respects. | The clean answer, and the systems work in the project | C++ in a moving codebase; only worth it once A and B show where the limit is |

**Recommendation:** put A and B behind one small `Policy` interface, measure both, and let C be the stretch milestone 6, aimed at whichever limit the measurements expose. The policies compared are the six in §6.2.

### 6.1 How the gateway decides

It keeps one row per session: where its cache is, how many tokens it holds, whether it is busy, and when it is expected back.

```
expected back = audio still playing + this caller's typical gap     after turn_end
              = this tool's typical duration                        after tool_start

on any event:
    update that session's row
    call_end                      -> release it
    speech_start, and it's parked -> make room, then restore it
    over budget                   -> make room

make room:
    consider sessions that are not speaking, not generating, not being copied
    park the one expected back last
    if there are none, wait, and log "no session could be parked"
```

- **The budget is a hard limit.** It is a number of tokens, set a little below what the GPU can hold.
- **The guess can be wrong.** A caller may cut in early while parked. The restore then starts late and they wait, as they would without the gateway. We count how often this happens.
- **If the gateway has no signals,** it does nothing clever and the engine's defaults apply. A lost event must not make a call worse than the baseline.
- **The typical gap** starts as a fixed number and then follows a running average for that caller. No trained model.

### 6.2 The six policies

All six run on the same recorded calls, so only the policy changes.

| Policy | What it does | Why it is there |
|---|---|---|
| **Always recompute** | Never reuses a cache; reads the whole conversation every turn | The worst case for waiting |
| **Engine default** | The gateway passes requests through and llama.cpp decides | **The one to beat** |
| **Always hold** | Never parks anyone; when the GPU is full, others wait for a place | Shows what holding costs the callers left out |
| **Fixed timeout** | Parks a session after a set number of idle seconds | Tests whether a simple timer is already enough |
| **Voice-aware** | The rules in §6.1 | Our proposal |
| **Oracle** | The same rules, but reads the true next-speech time from the script | The best possible. Simulation only, since no real system knows the future |

**How to read the outcome.** The gap between *engine default* and *oracle* is all there is to win. If it is small, no policy is worth building, and that is a finding. If it is large, the question is how much of it *voice-aware* captures.

## 7. Build order

Measurement comes before the live voice agent, because the baseline decides whether the rest is worth building. This differs from the README's phase order, which will be updated to match.

| # | Milestone | Done when |
|---|---|---|
| **0** ✓ | **Engine up.** llama-server on the GPU in WSL2, pinned commit, metrics on. Confirm the three unknowns in §3. | One script starts it and prints TTFT for a cached and an uncached 4K prompt |
| **1** ✓ | **Rig.** Simulator, harness, trace writer, prefix audit. No gateway yet: requests go straight to the engine. | 20 scripted calls run and every turn has a trace line. The scripts include interruptions, slow tools and a mid-call language switch. The audit flags a deliberately changed prompt |
| **2** | **Baseline and cost curves.** Hold vs RAM restore vs recompute, across context size and pause length, at 0.5× to 4× pressure, stock engine only, in the setups listed in §3. | Charts exist (p50 and p90 per stage, in Grafana and in the report), and we can state how often the default makes a caller wait. **Go/no-go:** if it almost never does, the project becomes the measurement study plus the audit, and we say so. The exact rule is in §7.2 |
| **3** | **Gateway.** Proxy, session table, budget, policies A and B, oracle. | All six policies run on the same recorded workload, three repeats each |
| **4** | **Live call.** Streaming voice loop (Silero VAD, faster-whisper, a small local TTS, all on CPU) through the same gateway, with interruption and spoken filler during slow tools (§11). | One spoken conversation, fully traced, while simulated calls create pressure. Audio stops within 200 ms of detecting the caller (target), and a 3-second tool call leaves no silence |
| **5** | **Write-up.** The must-have. Method, charts, what was confirmed and what was rejected, with raw logs. | Someone else can rerun the main chart from the repo |
| *6* | *Stretch: engine change.* One focused llama.cpp patch. | Measured against the unmodified commit |
| *7* | *Stretch: two servers.* Cache-aware routing. Two copies of a 3B model don't fit in 4 GB, so this needs a 1B model or is dropped, leaving README hypothesis H5 untested. | Compared with round-robin |

Milestones 0 to 2 need no audio at all.

### 7.1 What each milestone looks like

**0. Engine up.** The smallest possible proof that the idea has something to work with.
- *You run* one script. It starts the model and sends the same 4,000-token conversation twice.
- *You see* two times: the first reads everything, the second reuses the cache. The difference is what a caller loses when their cache is gone.
- *You learn* whether the GPU works inside WSL2, how much memory is really free, and the three unknowns in §3. If the memory figure in §4 is wrong, we change the model or the context size here, cheaply.

**1. Rig.** The fake callers and the recorder.
- *You run* the 20-call workload.
- *You see* calls overlapping in the terminal and a trace file with one line per turn. Then we deliberately put the current time at the top of the prompt, and the audit points to the exact token that changed.
- *What a script looks like:* a caller has a list of lines, a pause before each, and sometimes a tool call, an interruption or a switch to Hindi. A seed fixes the randomness, so the same workload always replays the same way.

**2. Baseline and cost curves.** The first real result, and the decision point.
- *You run* a sweep over pause lengths, context sizes and pressure, using llama.cpp alone.
- *You see* a chart of the time to hold, restore or recompute as the conversation grows, and another of how waiting changes as more calls arrive.
- *You decide* with me whether the gateway is worth building. Both answers give a publishable write-up; "the default is already good, and here is the proof" is a legitimate ending.

**3. Gateway.** The core of the project.
- *You run* the same workload six times, once per policy.
- *You see* the comparison table from §1.3 filled in, and can follow any decision back to its reason.
- *You review* `policy.py` most closely. It is short, has no network or GPU code, and is what interviewers will ask about.

**4. Live call.** The demo.
- *You run* the agent and talk to it while simulated callers fill the GPU behind you.
- *You see and hear* it answer, stop when you interrupt, and say "one sec" during a slow lookup. You can switch the policy between engine default and voice-aware and compare the two yourself.
- *You get* the recording for the website and for applications.

**5. Write-up.** What people will actually read.
- *Contents:* the question, the setup, the baseline, the policy comparison, each hypothesis marked confirmed, rejected or untested, and the limits (one laptop, one small model, simulated callers).
- *Test:* a fresh clone of the repo reproduces the main chart with one command.

**6 and 7. Stretch.** Started only once 5 is finished. The engine patch is the stronger one for inference roles, so it goes first.

**How we work.** Claude writes each milestone; the owner reviews it. Every milestone ends with a short walkthrough of what was built and why, the commands to rerun it, and a handful of questions the owner should be able to answer about it without looking, since this is work they will defend in interviews.

### 7.2 The go/no-go rule for milestone 2

Written on 23 December 2026, before any milestone 2 run, so the results can't influence it. It is in code at the top of `bench/compare.py`.

**Build the gateway if**, at about 1× or 2× pressure, the *best* stock setup (not the default) still has both:
1. at least **10% of returning turns slower than 600 ms** (a hang-up counts as slow), and
2. at least **half of those slow because of the cache**: tokens read again, or a copy while nobody else was being served.

Otherwise it's a no-go. The second part matters because a gateway can't help a GPU that is simply busy with other callers. The 10% and the half are our judgement, not from research.

## 8. Code

```
emynum/
  gateway/
    app.py        the two HTTP endpoints; streams tokens through
    policy.py     the six policies: given sessions, budget and event, return a decision
    engine.py     the only file that talks to llama-server; approaches A and B live here
    budget.py     counts tokens held and enforces the limit
  harness/
    session.py    one call's state: whose turn it is, what has been heard so far
    prompt.py     builds the prompt, only ever adding to the end
    audit.py      compares tokens between turns and reports the first change
  sim/
    callers.py    plays one scripted caller
    workload.py   generates a repeatable set of callers from a seed
  voice/
    turn_end.py   decides how long a silence to allow before answering
    loop.py       microphone, speech-to-text, text-to-speech, interruption (milestone 4)
  bench/
    run.py        runs one workload with one policy and saves the traces
    report.py     summarises one run
    turn_end.py   tests the turn-end rules on real phone calls
    compare.py    compares a whole sweep, draws the charts, applies the rule in §7.2
deploy/           docker-compose.yml, prometheus.yml, grafana/
experiments/      one folder per run: config, engine commit, raw traces, charts
tests/
```

- **Stack:** Python 3.11, asyncio, httpx, a small ASGI app, `prometheus_client`, pytest. Environment managed with `uv`. **My call, say if you disagree:** Python for the gateway and C++ only for the engine patch.
- **Testing:** policies are pure functions of (sessions, budget, event) and are unit-tested without a GPU. A fake engine that mimics slots and timings covers the gateway. The real engine is used only in `bench/`.
- **Repo:** the landing page stays in `docs/`; this code lives at the top level. The repo is private for now; it has to be public by milestone 5, or nobody can reproduce the results. `site-src/` must leave the git history before that.

## 9. Risks

| Risk | What we do |
|---|---|
| The engine's defaults are already good enough | Find out in milestone 2, before the gateway exists, and report it |
| Saving 448 MiB per call is slower than recomputing | That is one of the cost curves; policy B is dropped if so |
| 4 GB is too tight for the model plus a useful number of calls | Smaller quantization or a 1B model, stated with every result |
| GPU passthrough in WSL2 or Docker misbehaves | Fall back to the native Windows CUDA build for development |
| The laptop itself distorts the timings (short memory, a hot GPU) | It already has, see `DESIGN_LOGS.md`. Every run records both, waits for the GPU to cool and warns when memory is short |
| llama.cpp changes under us | Pin one commit for every published number |
| Synthetic pauses don't resemble real calls | Publish the assumptions and show sensitivity to them |

## 10. Decisions

Taken on 20 December 2026.

| Question | Decision |
|---|---|
| Build order | Measure first; the live voice call comes after the gateway |
| Where development runs | WSL2 Ubuntu |
| Speech for the live call | Local models on CPU |
| What matters most at the end | The measured results write-up |
| Who writes the code | Claude writes, the owner reviews every milestone |
| Pace | 10 to 25 hours a week |
| Hardware | Laptop only, no rented GPU |
| Owner's background | Has built with Python asyncio, C/C++, Docker and Linux, and llama.cpp or similar serving |

Still Claude's calls, open to challenge: Python for the gateway, both control approaches (A and B) behind one policy interface, Llama 3.2 3B as the first model.

## 11. Voice features and why each is here

Chosen on 22 December 2026 from a list of twelve voice-agent project ideas. The test for each: does it produce a signal the gateway uses, or a number the write-up needs? Anything else is a separate project.

| Build order| Feature | Milestone | What it gives the cache work |
|---|---|---|---|
| 1 | **Simulated-caller test harness** | 1 | Already the simulator. Grows from 20 scripted calls to 100, scored on dead air, interruptions and prefix breaks. No accents or background noise, since the simulator is text only |
| 2 | **Language switch** (small) | 1, simulated | Tests one thing: does switching language rewrite the system prompt and throw away the cache? No live language detection |
| 3 | **Latency budget dashboard** | 2, extended in 4 | Shows how much of the wait is cache and how much is speech-to-text, model or text-to-speech |
| 4 | **Streaming pipeline from scratch** | 4 | Without streaming, the speech stages would hide the cache's effect. Speech is synthesized one sentence at a time |
| 5 | **Turn-end detection** (small) | 4 | Rules on silence length and the words so far, no trained model. Compared with a fixed silence timeout. **Built early** and tested on real calls: 864 ms against 1,007 ms at the same rate of interruptions |
| 6 | **Barge-in** | 4 | The caller never heard the rest of the reply, so history must be cut to what was spoken. That edits the prompt and can invalidate cached tokens. We measure what it costs; the unspoken text is kept by the harness |
| 7 | **Tool calls behind natural talk** | 4 | "One sec, checking that" fills the silence, and `tool_start` tells the gateway this conversation is idle for a while |

**Left out:** speech-to-speech comparison (its cache is not ours to manage), phone number and booking, CRM sync, live guardrails, and routing between small and large models (two models don't fit in 4 GB).
