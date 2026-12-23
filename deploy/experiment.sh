#!/usr/bin/env bash
# One run on a fresh engine, so no cache is left over from an earlier one. Run inside WSL:
#   deploy/experiment.sh --name my-run --calls 20 --live 6 -- --no-cache-idle-slots
# Before "--": options for emynum.bench.run (or another program: BENCH=first_token). After it: options for llama-server.
# Exits with 3, running nothing, if the laptop is too busy for trustworthy timings. FORCE=1 runs anyway.
# Exits with 4 if other programs got busy during the run. The results are kept, but marked as unfair.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
run=(); while [ $# -gt 0 ] && [ "$1" != "--" ]; do run+=("$1"); shift; done; [ $# -gt 0 ] && shift
name=$(printf '%s\n' "${run[@]}" | grep -A1 -x -- --name | tail -1)
[ -n "$name" ] || { echo "--name is missing" >&2; exit 1; }
curl -s -m 2 http://127.0.0.1:8080/health >/dev/null && { echo "an engine is already running, stop it first" >&2; exit 1; }

# This laptop is part of the experiment. Short memory, a hot GPU or another program has already caused 10-second waits.
# Memory counts what WSL itself holds as free, because WSL keeps some after each run and the engine can reuse it.
# CPU counts only programs outside WSL, measured over two seconds, so the engine's own work isn't held against it.
smi=/usr/lib/wsl/lib/nvidia-smi
laptop() {
  local win; win=$(/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -ExecutionPolicy Bypass \
    -File "$(wslpath -w "$here/laptop.ps1")" | tr -d '\r') || { echo "could not read the laptop's state" >&2; return 1; }
  echo "$win $($smi --query-gpu=memory.used,temperature.gpu --format=csv,noheader,nounits | tr -d ,)"
}
describe() { echo "Windows free memory $1 MB, WSL holds $2 MB, other programs use $3 % of the CPU, GPU memory in use $4 MB, GPU $5 C"; }
for _ in $(seq 60); do [ "$($smi --query-gpu=temperature.gpu --format=csv,noheader)" -le "${MAX_START_TEMP:-65}" ] && break; sleep 5; done
before=$(laptop); read -r free wsl cpu gpu temp <<<"$before"
echo "before the run: $(describe $before)"
problem=
[ $((free + wsl)) -ge "${MIN_FREE_MB:-6000}" ] || problem+=" too little free memory;"
[ "$cpu" -le "${MAX_CPU:-30}" ] || problem+=" other programs are using the CPU;"
[ "$gpu" -le "${MAX_GPU_MB:-600}" ] || problem+=" other programs are using GPU memory;"
[ "$temp" -le "${MAX_START_TEMP:-65}" ] || problem+=" the GPU is still hot;"
if [ -n "$problem" ]; then
  echo "NOT A FAIR TEST:$problem close other programs" >&2
  [ -n "${FORCE:-}" ] || exit 3
fi

watched=$(mktemp)
log=$(mktemp); bash "$here/start-engine.sh" "$@" >"$log" 2>&1 & engine=$!
trap 'kill $engine ${watcher:-} 2>/dev/null || true; wait $engine 2>/dev/null || true; rm -f "$log" "$watched"' EXIT
until curl -s -m 2 http://127.0.0.1:8080/health | grep -q ok; do
  kill -0 $engine 2>/dev/null || { cat "$log" >&2; exit 1; }; sleep 1
done
while sleep 15; do now=$(laptop) && echo "$(date +%T) $now"; done >"$watched" & watcher=$!
bash "$here/in-wsl.sh" python -m "emynum.bench.${BENCH:-run}" "${run[@]}"
kill $watcher 2>/dev/null || true
out="$here/../experiments/$name"; after=$(laptop)
{ echo "time free_mb wsl_mb others_cpu gpu_mb gpu_c"; cat "$watched"; } > "$out/laptop.txt"
# A short burst is normal on Windows. Busy in more than a fifth of the samples is not, and neither is having no samples.
disturbed=$(awk -v max="${MAX_CPU:-30}" '$4 > max {n++} END {print (!NR || n / NR > .2) ? 1 : 0}' "$watched")
[ "$disturbed" = 0 ] || problem+=" other programs used the CPU during the run;"
sed "s#$HOME#~#g" "$log" | gzip > "$out/engine.log.gz"
# Written last: a run folder without conditions.txt is unfinished.
{ echo "engine flags: $*"; echo "slots: ${SLOTS:-4}"; echo "before: $(describe $before)"; echo "problems:${problem:- none}"
  echo "after: $(describe $after)"; } > "$out/conditions.txt"
[ "$disturbed" = 0 ] || { echo "NOT A FAIR TEST: other programs used the CPU during the run" >&2; exit 4; }
