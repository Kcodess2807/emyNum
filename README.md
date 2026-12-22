# emyNum: Voice-Aware KV Cache Management for LLM Inference

*An end-to-end study of cache retention across conversational pauses in cascaded voice agents*

> **Status: early implementation.** The inference engine and the measurement rig run. The cache gateway and the live voice agent are not built, and no hypothesis has been tested yet. This document states the problem, hypotheses, and method in advance. Findings will be added as they are produced, including negative ones.

## Abstract

A cascaded voice agent (speech-to-text → LLM → text-to-speech) uses its language model in short bursts, separated by long pauses while the reply plays, the caller thinks, or a tool runs. The session's key-value (KV) cache stays idle during these pauses but still occupies GPU memory. When memory is scarce, the inference engine must evict idle caches without knowing which caller will speak next. A wrong choice forces the conversation to be processed again and delays the next reply.

The voice runtime holds information the engine lacks: remaining audio playback, speech onset, tool activity, and call termination. emyNum proposes to pass these signals to a cache gateway that **holds**, **saves**, **restores**, or **releases** each session's cache within a fixed memory budget. The project will build the complete system, from microphone to inference engine, and measure when voice-aware management improves on the engine's default behaviour and when it does not.

## 1. Introduction

### 1.1 Motivation

Time to first token (TTFT) is a large part of voice response latency. One published budget assigns the LLM 250 ms of a median response time of about 680 ms [1]. In a phone call the LLM generates for only a small part of the time: the rest is playback, listening, and tool calls. Published production data reports a median call of 1 min 58 s [2].

The underlying problem is recognised in LLM serving. An open vLLM proposal observes that agent sessions pause on tool calls, during which least-recently-used (LRU) eviction can discard their caches under concurrent load [3]. OmniCast studies a related problem for omni-modal voice models on data-centre GPUs [4].

### 1.2 Gap

We found no open, reproducible measurement of this effect for cascaded, text-based voice agents on a single commodity GPU. emyNum addresses that gap.

### 1.3 Intended contributions

1. An open voice-agent stack in which every turn can be traced from speech to cache decision.
2. A prefix audit that detects when an agent invalidates its own cache.
3. A map of when holding, reloading, or recomputing is preferable.
4. A voice-aware retention policy with a strict memory budget, evaluated against an oracle.
5. A targeted llama.cpp modification that addresses a limitation found during measurement.

## 2. Background

**Cache size.** For a model with uniform attention layers, the KV cache of a session with $T$ tokens occupies

$$
M(T) = 2 \cdot n_{\text{layers}} \cdot n_{\text{kv}} \cdot d_{\text{head}} \cdot b \cdot T
$$

where $n_{\text{kv}}$ is the number of KV heads and $b$ the bytes per element. Llama 3.2 3B at 16-bit precision needs 112 KiB per token, so one 4,096-token session occupies 448 MiB. On a 4 GB GPU, a few callers are enough to exhaust the available memory.

**Exact-prefix rule.** A cached token is reusable only if every token before it is unchanged. A modified timestamp, trimmed history, or re-serialised tool call invalidates everything after the change. Such failures resemble eviction but need a different remedy.

**Cost of the next turn.** For a cached context $C$ and new input $\Delta$, ignoring queueing:

| Choice during the pause | Approximate cost on return | GPU memory held |
|---|---|---|
| Hold on GPU | $T_{\text{prefill}}(\Delta)$ | $M(C)$ |
| Save to system RAM | $T_{\text{load}}(C) + T_{\text{prefill}}(\Delta)$ | None |
| Release | $T_{\text{prefill}}(C + \Delta)$ | None |

## 3. Research Questions and Hypotheses

**RQ1.** How do pause length, context size, and memory pressure determine the best choice?
**RQ2.** How much do voice-runtime signals improve on the engine's default policy?
**RQ3.** How many concurrent calls can one GPU serve within a fixed latency target?

| | Hypothesis |
|---|---|
| **H1** | When all sessions fit in GPU memory, policies that retain the cache perform alike. |
| **H2** | llama.cpp's existing system-RAM cache [5] recovers much of the benefit. The remaining gain comes from restoring a cache while the caller is still speaking. |
| **H3** | Some cache misses in default configurations come from changed prompts and not from eviction. |
| **H4** | Hindi and Hinglish conversations use more tokens than equivalent English ones, and so reach memory limits with fewer callers. |
| **H5** | With multiple servers, routing callers to the server holding their cache lowers TTFT compared with cache-unaware routing. |

Rejecting any of these hypotheses is also a reportable result.

## 4. System Design

```mermaid
flowchart TB
    V["Voice loop<br/>VAD, STT, TTS, interruption"] --> H
    S["Call simulator<br/>concurrent synthetic callers"] --> H
    H["Harness<br/>turn state, prompt builder, prefix audit"] -->|requests + call events| G
    G["Cache gateway<br/>policy, memory budget, routing"] --> E1["llama.cpp server A"]
    G --> E2["llama.cpp server B<br/>(milestone 7)"]
    G <-->|save / restore| R["System RAM"]
    G -.-> O["Metrics and traces"]
    E1 -.-> O
    E2 -.-> O
```

Live and simulated calls use the same events and the same path, so measurements taken under simulation exercise the same gateway code as the live agent.

### 4.1 Components

| Component | Responsibility |
|---|---|
| **Voice loop** | Captures speech, plays replies, handles interruption, and tracks the audio actually heard |
| **Call simulator** | Generates concurrent sessions with controlled pauses, tool calls, languages, and context sizes |
| **Harness** | Manages turn state, maintains append-only history, and compares token IDs between turns |
| **Cache gateway** | Applies the retention policy, enforces the memory budget, and routes sessions |
| **Inference engine** | Runs the model and stores the KV cache. Initially an unmodified llama.cpp server |
| **Observability** | Records latency, cached tokens, memory held, and the reason for each decision |

### 4.2 Voice signals

| Event | Meaning | Gateway response |
|---|---|---|
| `call_start` | A session begins | Register the session |
| `turn_end` | Generation is complete and audio is still playing | Predict the next turn, then hold or save |
| `tool_start` | A tool is running | Use that tool's typical duration as the expected pause |
| `speech_start` | The caller begins speaking | Restore a saved cache before the request arrives |
| `call_end` | The session ends | Release all memory immediately |

### 4.3 Retention policy

After each reply, the expected time to the next turn is

$$
T_{\text{next}} = T_{\text{playback remaining}} + T_{\text{typical reply gap}}
$$

When the budget is exceeded, the gateway first saves the idle session with the largest $T_{\text{next}}$. This ranking follows OmniCast [4] and is not claimed as a new contribution. The budget is strict because prior work reports that cached serving systems can remain degraded long after a load burst ends [6].

## 5. Evaluation Method

### 5.1 Policies compared

| Policy | Role |
|---|---|
| Always recompute | Lower bound on memory, upper bound on recomputation |
| Engine default | Current practice |
| Always hold | Upper bound on memory held |
| Fixed timeout | Simple, signal-free baseline |
| **Voice-aware lease** | Proposed policy |
| Oracle | Knows each pause in advance and estimates the best achievable result |

### 5.2 Variables

| Variable | Planned values |
|---|---|
| Pause length | 0.5 s to 300 s |
| Context size | 2K, 4K, and 8K tokens |
| Memory pressure (live cache ÷ available cache memory) | 0.5×, 1×, 2×, and 4× |
| Language | English, Hindi, and Hinglish |
| Model | One ~3B model with standard attention and one with a different attention design |

### 5.3 Metrics

**Primary**
- **Post-pause TTFT:** P50 and P90 for the first turn after a pause
- **Call capacity:** the highest number of concurrent calls for which at least 90% of turns start within 600 ms (provisional target)

**Secondary:** cached-token fraction, tokens recomputed, restore time, and GPU memory held while idle.

### 5.4 Experimental controls

- The server restarts between configurations, so no cache carries over.
- The prefix audit runs first, so changed prompts are not mistaken for eviction.
- Sessions arrive independently of server speed, and latency is measured from the intended send time.
- Each configuration is repeated at least three times, with confidence intervals computed over sessions.
- Engine version, model files, configuration, and raw logs are published with each result.

## 6. Implementation Plan

| Layer | Technology |
|---|---|
| Inference | llama.cpp with quantized models |
| Harness and gateway | Python, asyncio |
| Speech | Silero VAD, faster-whisper, and a streaming TTS, all on CPU |
| Infrastructure | Docker, Prometheus, Grafana, OpenTelemetry |
| Hardware | RTX 3050 Laptop (4 GB) with 16 GB RAM |

| Milestone | Deliverable | Complete when |
|---|---|---|
| **0. Engine** (done) | A pinned llama.cpp server on the GPU | Cached and uncached TTFT are measured |
| **1. Rig** (done) | Simulated callers, tracing, and prefix audit | Twenty overlapping calls are traced turn by turn |
| **2. Baseline** | Cost of holding, restoring, and recomputing, using the unmodified engine | The trade-off is charted under increasing memory pressure |
| **3. Cache gateway** | Voice-aware policy with a memory budget | All policies are compared on the same workload |
| **4. Live agent** | One spoken call, with interruption | Every turn has a full trace |
| **5. Write-up** | Results, including rejected hypotheses | The main chart can be reproduced from this repository |
| *6. Engine modification* | *One focused C++ change to llama.cpp* | *Its effect is measured against the unmodified engine* |
| *7. Multi-server routing* | *Two servers with cache-aware routing* | *Compared with cache-unaware routing* |

Milestones 6 and 7 are undertaken only if time allows. Measurement comes before the gateway because the engine's default behaviour determines how much room a new policy has to improve. The full design is in [DESIGN.md](DESIGN.md), and findings are recorded in [DESIGN_LOGS.md](DESIGN_LOGS.md).

## 7. Scope and Limitations

- **Cascaded agents only.** Speech-to-speech models, telephony, and WebRTC are excluded.
- **Synthetic pauses.** We found no public voice dataset containing turn gaps and tool durations. All simulator assumptions will be published, along with sensitivity to them.
- **Quantized models.** Absolute latencies will differ from full-precision deployments.
- **Small scale.** All results come from one 4 GB laptop GPU and may not extend to larger cards or clusters.
- **Self-hosted inference only.** Hosted LLM APIs manage cache lifetime themselves.

## 8. Related Work

| Work | Approach | Relation to emyNum |
|---|---|---|
| OmniCast [4] | Next-use eviction and speech-triggered preloading for omni-modal voice models | Closest prior work. emyNum studies cascaded agents on small GPUs |
| InferCept [7] | Chooses to preserve, discard, or swap the cache at each pause | Basis for the hold, reload, or recompute framing |
| Continuum [8] | Sets cache lifetimes from tool-call durations | Informs the handling of tool pauses |
| PARK [9] | Joint routing and retention for multi-turn agents | Related to milestone 7, at a much larger scale |

## References

1. ElevenLabs. [Voice agent latency optimization](https://elevenlabs.io/blog/voice-agent-latency-optimization). 2026.
2. alloq.digital. [AI voice agent latency: production data](https://alloq.digital/en/blog/ai-voice-agent-latency-production-data.md). 2026.
3. vLLM. [RFC #37003: Context-Aware KV-Cache Retention API](https://github.com/vllm-project/vllm/issues/37003). 2026.
4. OmniCast. [arXiv:2606.22983](https://arxiv.org/abs/2606.22983). Preprint, 2026.
5. llama.cpp. [PR #16391: Host-memory prompt caching](https://github.com/ggml-org/llama.cpp/pull/16391). 2025.
6. Bursts That Outlast Themselves. [arXiv:2611.13412](https://arxiv.org/abs/2611.13412). Preprint, 2026.
7. InferCept. [arXiv:2402.01869](https://arxiv.org/abs/2402.01869). ICML 2024.
8. Continuum. [arXiv:2511.02230](https://arxiv.org/abs/2511.02230). Preprint, 2025.
9. PARK. [arXiv:2611.34584](https://arxiv.org/abs/2611.34584). Preprint, 2026.
