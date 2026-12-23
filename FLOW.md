# Flow

How the pieces connect and what happens in what order. This describes **what exists in the code today**; parts still to come are marked *planned*. New to the topic? Read `STUDY.md` first.

**Now:** milestones 0 and 1 done. Milestone 2, the baseline, is built and waiting for a quiet laptop.

## 1. The whole system

```
 microphone ── voice loop ──┐                                        planned (4)
                            ├─► harness ─── gateway ──► llama-server ──► GPU
 fake callers ──────────────┘    WORKS     planned (3)     WORKS
    WORKS                          │
                                   └─► turns.jsonl, events.jsonl ─► summary   WORKS
```

Until the gateway exists, the harness talks straight to llama-server through `engine.py`.

## 2. Starting it

Run these from the project folder in PowerShell. Close other programs first: short memory spoils the timings.

To change the engine's settings for a run, put them after `--`, for example `... --live 2 -- --no-cache-idle-slots`. The two "Terminal" rows are only for the milestone 0 measurement.

| Step | Command | What happens |
|---|---|---|
| Once | `wsl -d Ubuntu -- bash deploy/get-engine.sh` | Downloads the engine and model (about 2.7 GB) into `~/emynum-engine` in WSL and checks their hashes |
| **Run callers** | `wsl -d Ubuntu -- bash deploy/experiment.sh --name my-run --calls 6 --live 2` | Starts a fresh engine, plays the calls, prints a summary, stops the engine. Results go to `experiments/my-run/` |
| Read a run again | `uv run python -m emynum.bench.report experiments/my-run` | Prints the summary |
| **Milestone 2** | `wsl -d Ubuntu -- bash deploy/sweep.sh 2026-12-24-m2` | Every setup at every load (§6.1). Takes hours. Stop it any time; the same line continues |
| Compare them | `uv run --group charts python -m emynum.bench.compare experiments/2026-12-24-m2` | Tables, two charts and the go/no-go answer. Works on a half-finished sweep too |
| Terminal 1 | `wsl -d Ubuntu -- bash deploy/start-engine.sh` | Starts the model. Ready when it prints `listening`. Ctrl+C stops it |
| Terminal 2 | `wsl -d Ubuntu -- bash deploy/in-wsl.sh python -m emynum.bench.first_token` | Takes the milestone 0 measurement, about two minutes |
| Turn-end test | `uv run python -m emynum.bench.turn_end` | Scores the turn-end rules on real phone calls (§6.2). No GPU. Needs the download below, once |
| Any time | `uv run pytest` | Unit tests. No GPU needed |

The phone calls for the turn-end test (47 MB, no licence limits, not in the repo). The hash printed should start with `7BBC4DD5EDC82B00`:

```
curl.exe --create-dirs -o data/switchboard_word_alignments.tar.gz https://www.openslr.org/resources/5/switchboard_word_alignments.tar.gz
Get-FileHash data/switchboard_word_alignments.tar.gz
```

What `start-engine.sh` does, in order:

```
read the pinned versions (engine.env)
  └─► find llama-server and the CUDA libraries
        └─► is a GPU visible?  no ─► stop with an error
              └─► yes ─► load the model, reserve space for 12,288 tokens, listen on port 8080
```

## 3. One request today

```
first_token.py            engine.py                 llama-server                  GPU
     │  complete(tokens)      │                          │                         │
     ├───────────────────────►│  POST /completion        │                         │
     │                        ├─────────────────────────►│ 1 pick a slot           │
     │                  clock starts                     │ 2 copy idle calls to RAM│
     │                        │                          │   and bring mine back   │
     │                        │                          │ 3 read tokens not cached├──► read
     │                        │      first token         │◄────────────────────────┤
     │                  clock stops ◄────────────────────┤ 4 generate              │
     │                        │      timings             │                         │
     │   Reply(ttft_ms, cached, computed, prompt_ms)     │                         │
     │◄───────────────────────┤                          │                         │
```

- **Step 2 is where the surprise is.** The caller waits through it, but the engine's own `prompt_ms` doesn't include it. That's why we time from our side too.
- `cached` is how many tokens were remembered. `computed` is how many had to be read.

## 4. How the engine picks a slot and what it does with idle calls

Read from the source of version `b13633`.

```
request arrives
   │
   ├─ does a slot already hold a similar prompt? ── yes ─► use that slot
   │                                                no ──► use the least recently used slot,
   │                                                       and look in RAM for a matching cache
   │
   ├─ idle parking on (default)?  yes ─► copy EVERY other idle call to RAM
   │                                     (shared space: also remove it from the GPU)
   │
   └─ GPU space full?  yes ─► wipe the first idle call in slot order. No copy is made
```

## 5. What one measurement trial does

`first_token.py` invents two new callers, *me* and *other*, and sends:

| # | Request | What it shows |
|---|---|---|
| 1 | me, 4,000 tokens | Reading everything |
| 2 | me, 25 new tokens | Cache still on the GPU |
| 3 | other, 4,000 tokens | Someone else needs the engine |
| 4 | me, 25 new tokens | What the other call cost me |
| 5 | other, 25 new tokens | Pushes me out again |
| 6 | me, warm-up that generates nothing | Bringing the cache back early |
| 7 | me, 25 new tokens | Whether the warm-up helped |
| 8 | save, erase, restore my slot as a file | Cost of doing it by hand |

The first trial is thrown away, because the GPU needs a moment to leave its power-saving speed.

## 6. What a run with fake callers does

```
experiment.sh   wait for the GPU to cool ─► is the laptop quiet?  no ─► refuse
     │                                    (memory, CPU, GPU)   yes ─► start a fresh engine
     └─► run.py
           ├─ workload.py   invent the calls from a seed (same seed, same calls)
           ├─ callers.py    play them all at once, in real time
           └─ report.py     print the summary
```

One caller, one turn (`callers.py`):

```
wait until the agent's last reply has finished playing, plus a pause
   (or cut in early: the words they never heard are removed from the prompt)
     └─► "speech_start"
           └─► speak (3.3 words a second)
                 └─► stop speaking: THE WAIT STARTS HERE
                       └─► harness asks the engine
                             ├─ first token: THE WAIT ENDS
                             ├─ 10 s and nothing: hang up
                             └─ a tool was needed: "tool_start", wait for it, ask again
                                   └─► "turn_end, this much audio left"
```

Inside "harness asks the engine" (`session.py`):

1. Add the new words to the end of the prompt.
2. **Audit:** is everything the engine already read still the same? If not, note the first token that differs.
3. Send it and time the first token.
4. Keep the engine's own reply tokens for next time.
5. Write one line to `turns.jsonl`.

### Reading the summary

| Row | Meaning | Whose fault |
|---|---|---|
| first turn | A new caller, nothing to remember | Nobody |
| remembered | The cache was there or came back from RAM. If this is slow, the time went on copying or queueing | The engine |
| engine forgot it | The prompt was unchanged but had to be read again | The engine |
| we changed the prompt | The audit found an early change | **Ours** |
| hung up waiting | 10 s without a word | |

*p50 reading* is the part the GPU spent reading. A long wait with little reading means the time went elsewhere.

### 6.1 The sweep (milestone 2)

```
sweep.sh
  ├─ cost curves   first_token.py at 500 to 5,500 tokens, seven rounds
  └─ for each seed (7, 8, 9)
        16 runs in mixed order = 4 setups × 2, 4, 8 or 16 calls at once
           └─► laptop busy?  try again every 2 minutes, give up after an hour
                 └─► experiment.sh ─► experiments/<sweep>/<setup>_live4_seed7/
                       └─► did other programs get busy during it?  set it aside and repeat
```

The four setups are the engine's own switches:

| | Parks idle calls in RAM | Doesn't |
|---|---|---|
| **One shared space** | `shared-park` (the default) | `shared-keep` |
| **Separate space per call** | `split-park` | `split-keep` |

`compare.py` then asks of every slow returning turn: were its tokens *read again*? If not, was anyone else being served? If nobody was, the time went on *copying*. Otherwise the *engine was busy*, and we don't guess further. A run is finished only when its folder has `conditions.txt`.

### 6.2 Has the caller finished? (`voice/turn_end.py`)

Works on its own today. The live call (*planned*, milestone 4) will ask it each time the caller falls silent.

```
caller falls silent ─► look at the words so far
   ├─ last word leaves the sentence open ("and", "the", "um") ─► allow 1,600 ms
   ├─ 15 words or fewer                                       ─► allow   600 ms
   └─ anything else                                           ─► allow   900 ms
        └─► they speak again first?  yes ─► same turn, keep listening
                                     no ──► the turn is over: ask the model
```

## 7. One turn in the finished system (*planned*)

```
caller stops talking
  └─► harness adds the words to the END of the prompt
        └─► audit: did anything earlier change?  yes ─► record where
              └─► gateway: is this call's cache on the GPU?
                    ├─ yes ─► forward
                    └─ no ──► make room, restore, forward
                          └─► tokens stream back ─► speech ─► caller hears it
                                └─► "turn_end, 6 s of audio left"
                                      └─► gateway: hold or park?
                                            └─► one trace line written
```

And the part that hides the wait:

```
caller STARTS talking ─► "speech_start" ─► gateway sends a warm-up
        ... they are still speaking while the cache is copied back ...
caller STOPS talking  ─► the request arrives ─► the cache is already there
```

A step-by-step example with four callers is in `DESIGN.md` §1.2.

## 8. Which file does what

| File | Job |
|---|---|
| `deploy/engine.env` | Exact engine and model versions |
| `deploy/get-engine.sh` | Downloads and checks them |
| `deploy/start-engine.sh` | Starts the engine. Settings: `CTX`, `SLOTS`, `CACHE_RAM`, `PORT` |
| `deploy/in-wsl.sh` | Runs our Python inside WSL |
| `emynum/gateway/engine.py` | The only code that talks to llama-server |
| `deploy/experiment.sh` | One run on a fresh engine, with the laptop's condition noted |
| `emynum/sim/workload.py` | Invents the calls. **All assumptions about people are here** |
| `emynum/sim/callers.py` | Plays one call |
| `emynum/harness/prompt.py` | The prompt, as tokens, growing only at the end |
| `emynum/harness/audit.py` | Finds the first changed token |
| `emynum/harness/session.py` | One call's state, signals and trace lines |
| `emynum/voice/turn_end.py` | How long a silence to allow before answering |
| `emynum/bench/turn_end.py` | Tests that on real phone calls, against a fixed wait |
| `emynum/bench/run.py` | Plays a whole workload and saves it |
| `emynum/bench/report.py` | The summary of one run |
| `deploy/laptop.ps1` | Reads how busy the laptop is, not counting WSL |
| `deploy/sweep.sh` | All milestone 2 runs, in mixed order |
| `emynum/bench/compare.py` | Compares a sweep, draws the charts, applies the go/no-go rule |
| `emynum/bench/first_token.py` | What it costs to bring one caller back, at one or more conversation sizes |
| `tests/` | `test_engine.py` checks the client, `test_rig.py` runs all the calls against a pretend engine at 100 times the speed, `test_compare.py` checks the causes and the rule, `test_turn_end.py` checks the turn-end rules |
| `experiments/` | Raw numbers of every run |
