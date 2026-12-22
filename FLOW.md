# Flow

How the pieces connect and what happens in what order. This describes **what exists in the code today**; parts still to come are marked *planned*. New to the topic? Read `STUDY.md` first.

**Now:** milestone 0 done. Next: milestone 1, the simulated callers.

## 1. The whole system

```
 microphone ── voice loop ──┐                                    planned (4)
                            ├─► harness ──► gateway ──► llama-server ──► GPU
 fake callers ──────────────┘   planned (1)  planned (3)    WORKS
                                                 ▲
 first_token.py ─► engine.py ────────────────────┘
     WORKS           WORKS      (goes straight to llama-server for now)
```

## 2. Starting it

Run these from the project folder in PowerShell.

| Step | Command | What happens |
|---|---|---|
| Once | `wsl -d Ubuntu -- bash deploy/get-engine.sh` | Downloads the engine and model (about 2.7 GB) into `~/emynum-engine` in WSL and checks their hashes |
| Terminal 1 | `wsl -d Ubuntu -- bash deploy/start-engine.sh` | Starts the model. Ready when it prints `listening`. Ctrl+C stops it |
| Terminal 2 | `wsl -d Ubuntu -- bash deploy/in-wsl.sh python -m emynum.bench.first_token` | Takes the milestone 0 measurement, about two minutes |
| Any time | `uv run pytest` | Unit tests. No GPU needed |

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

## 6. One turn in the finished system (*planned*)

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

## 7. Which file does what

| File | Job |
|---|---|
| `deploy/engine.env` | Exact engine and model versions |
| `deploy/get-engine.sh` | Downloads and checks them |
| `deploy/start-engine.sh` | Starts the engine. Settings: `CTX`, `SLOTS`, `CACHE_RAM`, `PORT` |
| `deploy/in-wsl.sh` | Runs our Python inside WSL |
| `emynum/gateway/engine.py` | The only code that talks to llama-server |
| `emynum/bench/first_token.py` | The milestone 0 measurement |
| `tests/test_engine.py` | Checks `engine.py` against made-up responses |
| `experiments/` | Raw numbers of every run |
