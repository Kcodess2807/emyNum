# Study guide

What is happening, from the beginning. It grows with every milestone. Every number marked **measured** comes from your own laptop (see `DESIGN_LOGS.md`).

Read parts 1 to 5 in order. Try the questions at the end without looking.

---

## 1. The problem in one minute

A business lets an AI answer its phone. Asha calls to move an appointment. She says something, and there is silence before the AI answers. If it is long, she thinks the line is dead.

Some of that silence is the AI **re-reading the whole conversation** because it forgot it. It forgot because the graphics card's memory is small and other callers needed the space.

On a phone call, though, we can *hear* what is about to happen. If Asha has started talking, she will need her memory back in a few seconds. emyNum uses that warning to fetch it early.

## 2. How an LLM answers

**Tokens.** The model doesn't see words. It sees tokens, which are pieces of words. "Appointment" may be one token or several. A few minutes of conversation plus instructions can reach thousands of tokens.

**Answering has two stages:**

| Stage | What happens | Speed |
|---|---|---|
| **Reading** (*prefill*) | The model processes all the input. Many tokens at once | About 1,000 to 1,800 tokens per second here (**measured**) |
| **Writing** (*decode*) | It produces the answer, one token at a time | Not measured yet |

**TTFT** (time to first token) is the wait before the first piece of the answer. It is mostly the reading stage. For a phone call this matters more than total speed, because once speaking starts the caller is no longer in silence.

At about 1,640 tokens per second, 4,000 tokens take about 2.4 seconds to read. Far too long for a phone call.

## 3. The KV cache

For each token, every layer of the model computes two lists of numbers, a **key** and a **value**. Later tokens look back at them to understand the context. A simple picture: the key says "this is what I'm about", and the value says "this is what I contain".

They don't change once computed, so the engine keeps them. That store is the **KV cache**. On the next turn only the *new* words need reading.

**Measured, 4,000-token call:**

| | Tokens read | Wait |
|---|---|---|
| Cache gone | 4,000 | seconds (reading alone about 2,400 ms) |
| Cache on the GPU | 25 | 44 ms |

### The prefix rule

Each token's key and value depend on everything **before** it. If you change one early token, everything after it is wrong and must be read again.

```
Turn 1:  [instructions][hello][how can I help]
Turn 2:  [instructions][hello][how can I help][move my appointment]     only the end is new: fast
Turn 2:  [10:42 am][instructions][hello][how can I help][move my ...]   the start changed: read it all
```

Putting the current time at the top of the prompt is a classic mistake. It looks harmless and ruins the cache every turn. That is why milestone 1 has a **prefix audit**.

### How big is it?

For our model, Llama 3.2 3B:

```
28 layers × 8 key/value heads × 128 numbers × 2 (key and value) = 57,344 numbers per token
57,344 × 2 bytes (16-bit)                                       = 112 KiB per token
112 KiB × 4,096 tokens                                          = 448 MiB for one long call
```

**Checked:** a saved 4,075-token call was 467,419,524 bytes, or 112 KiB per token. The formula is right.

### What fits on a 4 GB card

| Item | Memory |
|---|---|
| Windows and the screen | about 393 MiB (**measured**) |
| The model's weights | about 1,926 MiB (file size) |
| Cache space for 12,288 tokens | 1,344 MiB (12,288 × 112 KiB) |
| Working space | about 155 MiB (what was left over) |
| **Total in use** | **3,818 of 4,096 MiB (measured)** |

So three long calls fit. The fourth caller is the whole problem.

## 4. What to do with a silent caller

Asha is listening to the answer. Her 448 MiB sit on the GPU doing nothing. Four choices:

| Choice | Meaning | Good | Bad |
|---|---|---|---|
| **Hold** | Leave it on the GPU | Instant next reply | Uses scarce space |
| **Park** | Copy to normal RAM, free the GPU | Space for someone else | Must be copied back |
| **Recompute** | Delete it, read everything again | Uses no memory | Seconds of waiting |
| **Release** | Delete it because the call ended | Free space | None, if the call is really over |

This is like a desk and a cupboard. Papers on the desk are instantly usable, but the desk is small. The cupboard is bigger and takes a moment. Throwing papers away means writing them again.

**The idea of the project:** choose with knowledge of the call. If the answer still has 6 seconds of audio left, Asha won't speak for about 6 seconds. She can go in the cupboard. When she starts talking, fetch her papers while she is still speaking.

The rule "park the person who will be back last" isn't ours. It follows earlier research (OmniCast). Our questions are whether call signals make it work in practice, and how much they gain over what the engine already does.

## 5. What we found in milestone 0

**llama.cpp** is the program that runs the model. Each conversation it has loaded sits in a **slot**. It already parks idle calls in RAM by itself. So the fair question is not "does parking help?" but "**can we do better than the engine alone?**"

**Finding 1. It parks too eagerly.** When anyone sends a request, it first copies *every* idle call to RAM, even if there's room. With just two callers, the wait went from 44 ms to 762 ms (**measured**).

**Finding 2. With that switched off, it forgets badly.** When space runs out it wipes the first idle call in its list, even one that spoke a moment ago, and keeps no copy. That caller then waits over 3 seconds.

**Finding 3. An early fetch works.** We sent a "warm-up": the prompt, with a request for zero new tokens. That took about 595 ms. The real request after it took 47 ms, nearly the same as if nothing had been moved.

```
Without a signal:   she speaks ........ stops | fetch 595 ms | answer 47 ms     she hears the gap
With a signal:      she speaks ........ stops | answer 47 ms                    fetch was hidden
                      └ fetch 595 ms ┘
```

**What we can't claim yet.** These were two callers, one after the other. We don't know what happens with ten at once, or how much of the slowness is this laptop being short of memory. Milestone 2 answers that.

## 6. What we found in milestone 1

Now 20 fake callers phone in, overlapping, each with their own notes and history. They pause, use tools, interrupt, and some switch to Hindi.

**Why fake callers?** You can't phone your own laptop twenty times at once. And a script can be replayed exactly, so when we change one thing, only that thing is different.

### Three reasons a reply is slow

| Reason | What you see in the trace | Fix |
|---|---|---|
| **We changed the prompt** | The audit names the token | Fix our code |
| **The engine forgot** | Prompt unchanged, but thousands of tokens read | Better memory decisions |
| **Copying or queueing** | Everything remembered, little reading, long wait | Copy earlier, copy less, or serve fewer callers |

From outside, all three are just silence. Telling them apart is what the rig is for.

### The clock mistake

We put the time at the top of the prompt on purpose. At the next turn, `09:00` became `09:01`, at token 11 of 3,230. Everything after it had to be read again, so turns took about 3.4 s (**measured**). One changed token cost over 3,000.

### The engine doesn't know who hung up

It wiped a caller in the middle of their call, and kept two who had already left (**measured**, idle parking off). To the engine, a finished call and a quiet one look the same. The phone side knows the difference. This is the project's idea in its simplest form.

### The spiral

At first our callers waited forever. Waits passed 100 seconds. Slow replies made calls longer, longer calls meant more at once, and more at once made replies slower. This is why real systems limit how much work they accept.

### The laptop was part of the experiment

Two callers waited over 10 seconds while the GPU was mostly free. The engine was copying idle calls to RAM, and Windows had almost no RAM left. We tested that guess by turning the copying off and playing **the same six calls**:

| | Hung up | Typical wait |
|---|---|---|
| Copying on | 2 of 6 | 608 ms |
| Copying off | 0 of 6 | 258 ms |

Had we published the first number as "llama.cpp is slow", we'd have been wrong. Part of it was a laptop short of memory.

## 7. How to measure honestly

These habits matter more in an interview than any single number.

- **Use the median, and show the spread.** One slow run can drag an average. "762 ms" alone hides that it ranged from 471 to 1,593.
- **p50 and p90.** p50 is the typical wait. p90 means 9 in 10 were faster. People remember the bad ones, so p90 matters.
- **Always show the baseline.** "47 ms" means nothing without the 762 ms beside it.
- **Beat the best alternative, not the worst.** If one flag gets most of the gain, say so.
- **Check it's doing what you think.** Our first run was quietly on the CPU. The clue was GPU memory that hadn't moved.
- **Time from the outside.** The engine reported about 43 ms of reading while the caller waited 762 ms. Both were true. It wasn't counting the copy.
- **Predict, then test.** We guessed that the missing time was copying, predicted it would vanish with parking off, and it did. That is stronger than guessing after the fact.
- **Send requests on schedule** (*open loop*). If a fake caller waits for a slow server before speaking again, the test hides the slowness it should reveal.

### How milestone 2 is set up

It asks one question: **how good is llama.cpp with nothing of ours added?** If it's good enough, the gateway isn't worth building.

- **Decide what counts before you look.** Our rule is in `DESIGN.md` §7.2. If you choose the threshold after seeing the numbers, you can always find one that gives the answer you wanted.
- **Mix the order.** If setup A always ran first on a cool laptop and D last on a hot one, D would look worse because of heat.
- **Repeat with different callers.** Three seeds give three sets of calls. If a setup only wins with one of them, it hasn't won.
- **Know what you can't tell apart.** If a caller waits while the engine also serves someone else, we can't say whether copying or queueing caused it. So we call it "busy" and don't count it in our favour.
- **Refuse bad conditions.** On the first attempt the laptop was rendering video and training models. Those timings would have been about the video.

## 8. The voice side (milestone 4)

```
your voice ─► VAD ─► speech-to-text ─► LLM ─► text-to-speech ─► speaker
              is someone  what did       what to   say it
              talking?    they say?      answer
```

- **VAD** (voice activity detection) notices speech starting and stopping. The *start* is our early warning.
- **Streaming** means each stage starts before the previous one has finished. The first sentence can be spoken while the second is being written.
- **Barge-in** is interrupting the AI. It must go quiet, and the words she never heard must be removed from the history. That changes the prompt, so it costs some cache.

### Has she finished, or is she thinking?

"I'd like to come on..." and then silence. Answer now and you talk over her. Wait two seconds every time and the agent feels slow. This is called **turn-end detection** or *endpointing*, and every voice agent has to solve it.

The simple way is a fixed silence, say one second. Ours also looks at the last word. In real calls, people were done only 2% of the time after "their" and 4% after "because", but 62% after "though" (**measured**, odd-numbered calls).

| Same share of pauses talked into (10.3%) | Wait at a real end |
|---|---|
| Fixed wait | 1,007 ms |
| Looking at the words | 864 ms |

- **There are always two numbers.** Anyone can be faster by interrupting more. So compare the wait *at the same rate of interruptions*. If someone quotes only one of them, ask for the other.
- **Choose on one half, score on the other.** We picked the words from the odd-numbered calls and scored on the even ones. Scoring on the same calls would partly measure our memory of them.
- **The gain is small, and we say so.** Commercial systems also listen to the tone of voice, which usually falls at the end of a sentence. Ours can't hear that.

This wait is also useful time: the cache could be fetched during it.

## 9. Reading the code

Start with these, in this order:

1. `emynum/bench/first_token.py`, function `trial`. It is the experiment, nearly line by line as in `FLOW.md` §5.
2. `emynum/gateway/engine.py`, function `complete`. It sends the prompt, reads the answer as it streams in, and stops the clock at the first token.
3. `emynum/sim/callers.py`, function `play`. One phone call from start to end.
4. `emynum/harness/session.py`, function `ask`. The heart of the rig: add, audit, send, record.
5. `emynum/harness/audit.py`. About ten lines, and a good thing to be able to explain.

**Try it yourself.** Start the engine (`FLOW.md` §2), then:

- Run with `--tokens 1000`, then `--tokens 2000`. Which rows grow, and which stay flat? Why?
- Start the engine with `--no-cache-idle-slots` added and run again. Which row gets worse?
- Watch `nvidia-smi` in another window while it runs.
- Play some callers (`FLOW.md` §2), then again with `--fault clock` and a new name. Compare the two summaries.

## 10. Test yourself

1. Why is reading 25 tokens enough when the cache is there?
2. Why does changing the first line of a prompt cost more than changing the last?
3. How much cache does a 2,000-token call need?
4. Why might holding everyone's cache be a bad policy, even though it gives the fastest reply?
5. The engine says 43 ms and the caller waited 762 ms. Who is wrong?
6. When would an early fetch *not* help?
7. Why do we also compare with an "oracle" that knows the future?
8. A reply took 4 seconds, everything was remembered, and only 30 ms went on reading. Where did the time go?
9. Why does a caller who hangs up count as a 10-second wait instead of being left out?
10. Which signal would have saved the caller the engine wiped by mistake?
11. Why does the go/no-go rule look at the *best* stock setup and not the default?
12. A turn-end detector answers in 400 ms on average. Is it better than ours?

<details>
<summary>Answers</summary>

1. The keys and values of the earlier tokens are stored and don't change. Only the new words need computing.
2. Every token depends on the ones before it. Change the first line and everything after it is invalid.
3. 2,000 × 112 KiB = about 219 MiB.
4. The space runs out. Callers who don't fit must wait or have everything read again.
5. Neither. The engine counts only reading. The caller also waited for copies between the GPU and RAM.
6. If she says something very short, like "yes", the copy may not finish in time. If her cache is still on the GPU there is nothing to fetch. And if someone busy holds the space, there's nowhere to put it.
7. It shows the most that any policy could gain. If the oracle barely beats the default, building a clever policy is pointless.
8. Copying caches to or from RAM, or waiting behind other callers.
9. Leaving them out would make the worst systems look best: the slower it is, the more bad waits would vanish.
10. `call_end`. Two finished calls were taking up space that could have been freed.
11. If changing one flag fixes the waiting, nobody needs a gateway. Beating only the default would exaggerate our gain.
12. You can't say until you know how often it talks into a pause. A fixed 300 ms is faster still, and talked into 80% of them.

</details>

## 11. Words

| Word | Meaning |
|---|---|
| **Inference** | Running a trained model, as opposed to training it |
| **Token** | A piece of text the model reads or writes |
| **Prefill / decode** | Reading the input / writing the output |
| **TTFT** | Time to first token |
| **KV cache** | Stored keys and values of tokens already read |
| **Slot** | One conversation's place in the engine |
| **Evict** | Remove a cache to make room |
| **VRAM / RAM** | The graphics card's memory / the computer's normal memory |
| **Quantized** | Weights stored with fewer bits so the model fits. Ours is `Q4_K_M`, roughly 4 to 5 bits per number |
| **Unified KV** | All calls share one space on the GPU instead of a fixed share each |
| **Pressure** | Cache needed by live calls, divided by the space there is |
| **Policy** | The rule that decides who stays on the GPU |
| **Baseline** | What you compare against |
| **Workload** | The set of calls we play |
| **Seed** | A number that makes random choices repeatable |
| **Trace** | The record of what happened, one line per request |
| **Harness** | The code around the model that runs a conversation |
