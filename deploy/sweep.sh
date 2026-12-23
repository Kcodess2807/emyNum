#!/usr/bin/env bash
# Milestone 2: the cost curves, then every stock setup at every load. Takes hours, so leave the laptop alone and plugged in.
#   wsl -d Ubuntu -- bash deploy/sweep.sh 2026-12-24-m2
# Stop it whenever you like and run the same line again: finished runs are skipped. PLAN=1 only prints the order.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sweep=${1:?give the sweep a name}
root="$here/../experiments"

fair() {  # name, then what to run. Waits for the laptop to calm down, and repeats a run that was disturbed.
  local name=$1 tries=0 code; shift
  [ -f "$root/$name/conditions.txt" ] && { echo "done already: $name"; return; }
  [ -n "${PLAN:-}" ] && { echo "$name: $*"; return; }
  [ -d "$root/$name" ] && mv "$root/$name" "$root/$name.unfinished-$(date +%s)"
  echo "=== $(date +%H:%M) $name"
  while :; do
    code=0; "$@" || code=$?
    [ $code -eq 0 ] && return
    [ $code -eq 4 ] && mv "$root/$name" "$root/$name.disturbed-$(date +%s)"
    [ $code -eq 3 ] || [ $code -eq 4 ] && [ $((tries++)) -lt "${TRIES:-30}" ] || { echo "stopped at $name" >&2; exit $code; }
    sleep 120
  done
}

fair "$sweep/cost-curves" env BENCH=first_token bash "$here/experiment.sh" --name "$sweep/cost-curves" \
  --tokens 500 1000 2000 3000 4000 5500 --trials 7

# One seed at a time, so stopping early still leaves complete comparisons. Within a seed the order is mixed (the same
# way every time), so a laptop that slowly heats up doesn't favour one setup.
for seed in ${SEEDS:-7 8 9}; do
  for live in ${LIVE:-2 4 8 16}; do for setup in shared-park shared-keep split-park split-keep; do echo "$setup $live"; done; done |
    shuf --random-source=<(yes "$seed") | while read -r setup live; do
      flags=(); slots=4
      case $setup in split-*) flags+=(--no-kv-unified); slots=3;; esac  # 3 slots of 4,096 tokens instead of one shared 12,288
      case $setup in *-keep) flags+=(--no-cache-idle-slots);; esac
      calls=$((live * 3)); [ $calls -ge 6 ] || calls=6
      name="$sweep/${setup}_live${live}_seed${seed}"
      fair "$name" env SLOTS=$slots bash "$here/experiment.sh" --name "$name" --calls $calls --live "$live" \
        --seed "$seed" --longest-record 1800 -- ${flags[@]+"${flags[@]}"} </dev/null
    done
done
