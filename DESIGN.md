# emyNum build design

**Status:** draft 3, 22 December 2026. Nothing is built. Section 10 records the decisions taken so far; section 11 lists the voice features added in this draft and still to be approved.

The README says *what we want to find out*. This document says *what we build to find it out*, in what order, and how we know each step is done.

## 1. What we are building

A voice agent sends its LLM requests through a small service, the **cache gateway**. The gateway also receives the call's signals (reply finished, caller started speaking, tool running, call ended). It uses them to decide, for every conversation, whether its KV cache stays on the GPU, is parked in system RAM, is brought back early, or is dropped. Everything is measured against what llama.cpp does by itself.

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

**Not yet confirmed** (first hour of milestone 0, against a running server): the exact fields the slot endpoints return, what a completion's `timings` contains (`cache_n`, `prompt_n`, `prompt_ms`), and what happens to a slot's cache when a different conversation is assigned to it.

## 4. Constraints

- **Machine:** RTX 3050 Laptop, 4 GB VRAM, 16 GB RAM, 12 threads. Windows 11 with WSL2 Ubuntu and Docker 28.
- **Memory arithmetic:** Llama 3.2 3B needs 112 KiB of 16-bit KV per token. With about 2 GB of quantized weights (to confirm), roughly 1.5 GB is left: about 13,000 tokens, or three 4,096-token calls. Pressure arrives early, which suits the experiment.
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
| **simulator** | Scripted callers with controlled pauses, tools, languages | Wait for the server (arrivals are open-loop) |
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

Live calls add the voice stages to the same line, so one report covers both:

```
speech_end_ts, stt_final_ts, first_sentence_ts, first_audio_ts,
interrupted, audio_stop_ms, filler_played
```

Latency is measured from `intended_send_ts`, so a slow server can't hide its own queue.

## 6. How the gateway controls the cache

| | Approach | For | Against |
|---|---|---|---|
| **A** | **Steer the engine's own RAM cache.** Leave `--cache-ram` on. On `speech_start`, send a zero-token warm-up request so the engine pulls that prompt back onto the GPU before the real request. On pressure, choose which session gives up its slot. | No file I/O, least code, uses the engine's fast path | Indirect: the engine still makes the final choice |
| **B** | **Explicit slot files.** Pin each session to a slot with `id_slot`, and call slot save, restore and erase on a RAM disk. | Full control, every decision is ours and is logged | Writes about 448 MiB per 4K call; may be too slow to help |
| **C** | **Change the engine.** Add a per-session retention hint that the server's eviction respects. | The clean answer, and the systems work in the project | C++ in a moving codebase; only worth it once A and B show where the limit is |

**Recommendation:** put A and B behind one small `Policy` interface, measure both, and let C be the stretch milestone 6, aimed at whichever limit the measurements expose. The policies compared are the six in README §5.1.

## 7. Build order

Measurement comes before the live voice agent, because the baseline decides whether the rest is worth building. This differs from the README's phase order, which will be updated to match.

| # | Milestone | Done when |
|---|---|---|
| **0** | **Engine up.** llama-server on the GPU in WSL2, pinned commit, metrics on. Confirm the three unknowns in §3. | One script starts it and prints TTFT for a cached and an uncached 4K prompt |
| **1** | **Rig.** Simulator, harness, trace writer, prefix audit. No gateway yet: requests go straight to the engine. | 20 scripted calls run and every turn has a trace line. The scripts include interruptions, slow tools and a mid-call language switch. The audit flags a deliberately changed prompt |
| **2** | **Baseline and cost curves.** Hold vs RAM restore vs recompute, across context size and pause length, at 0.5× to 4× pressure, engine defaults only. | Charts exist (p50 and p95 per stage, in Grafana and in the report), and we can state how often the default makes a caller wait. **Go/no-go:** if it almost never does, the project becomes the measurement study plus the audit, and we say so |
| **3** | **Gateway.** Proxy, session table, budget, policies A and B, oracle. | All six policies run on the same recorded workload, three repeats each |
| **4** | **Live call.** Streaming voice loop (Silero VAD, faster-whisper, a small local TTS, all on CPU) through the same gateway, with interruption and spoken filler during slow tools (§11). | One spoken conversation, fully traced, while simulated calls create pressure. Audio stops within 200 ms of detecting the caller (target), and a 3-second tool call leaves no silence |
| **5** | **Write-up.** The must-have. Method, charts, what was confirmed and what was rejected, with raw logs. | Someone else can rerun the main chart from the repo |
| *6* | *Stretch: engine change.* One focused llama.cpp patch. | Measured against the unmodified commit |
| *7* | *Stretch: two servers.* Cache-aware routing. Two copies of a 3B model don't fit in 4 GB, so this needs a 1B model or is dropped, leaving README hypothesis H5 untested. | Compared with round-robin |

Milestones 0 to 2 need no audio at all.

**How we work.** Claude writes each milestone; the owner reviews it. Every milestone ends with a short walkthrough of what was built and why, the commands to rerun it, and a handful of questions the owner should be able to answer about it without looking, since this is work they will defend in interviews.

## 8. Code

```
emynum/
  gateway/    app.py  policy.py  engine.py  budget.py
  harness/    session.py  prompt.py  audit.py
  sim/        callers.py  workload.py
  voice/      loop.py                      (milestone 4)
  bench/      run.py  report.py
deploy/       docker-compose.yml  prometheus.yml  grafana/
experiments/  one folder per run: config, engine commit, raw traces, charts
tests/
```

- **Stack:** Python 3.11, asyncio, httpx, a small ASGI app, `prometheus_client`, pytest. Environment managed with `uv`. **My call, say if you disagree:** Python for the gateway and C++ only for the engine patch.
- **Testing:** policies are pure functions of (sessions, budget, event) and are unit-tested without a GPU. A fake engine that mimics slots and timings covers the gateway. The real engine is used only in `bench/`.
- **Repo:** the landing page stays in `docs/`; this code lives at the top level and is public.

## 9. Risks

| Risk | What we do |
|---|---|
| The engine's defaults are already good enough | Find out in milestone 2, before the gateway exists, and report it |
| Saving 448 MiB per call is slower than recomputing | That is one of the cost curves; policy B is dropped if so |
| 4 GB is too tight for the model plus a useful number of calls | Smaller quantization or a 1B model, stated with every result |
| GPU passthrough in WSL2 or Docker misbehaves | Fall back to the native Windows CUDA build for development |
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
| 5 | **Turn-end detection** (small) | 4 | Rules on silence length and the words so far, no trained model. Compared with a fixed silence timeout |
| 6 | **Barge-in** | 4 | The caller never heard the rest of the reply, so history must be cut to what was spoken. That edits the prompt and can invalidate cached tokens. We measure what it costs; the unspoken text is kept by the harness |
| 7 | **Tool calls behind natural talk** | 4 | "One sec, checking that" fills the silence, and `tool_start` tells the gateway this conversation is idle for a while |

**Left out:** speech-to-speech comparison (its cache is not ours to manage), phone number and booking, CRM sync, live guardrails, and routing between small and large models (two models don't fit in 4 GB).
