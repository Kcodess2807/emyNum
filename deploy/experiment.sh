#!/usr/bin/env bash
# One run on a fresh engine, so no cache is left over from an earlier one. Run inside WSL:
#   deploy/experiment.sh --name my-run --calls 20 --live 6 -- --no-cache-idle-slots
# Before "--": options for emynum.bench.run (or another program: BENCH=first_token). After it: options for llama-server.
# Exits with 3, running nothing, if the laptop is too busy for trustworthy timings. FORCE=1 runs anyway.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
run=(); while [ $# -gt 0 ] && [ "$1" != "--" ]; do run+=("$1"); shift; done; [ $# -gt 0 ] && shift
name=$(printf '%s\n' "${run[@]}" | grep -A1 -x -- --name | tail -1)
[ -n "$name" ] || { echo "--name is missing" >&2; exit 1; }
curl -s -m 2 http://127.0.0.1:8080/health >/dev/null && { echo "an engine is already running, stop it first" >&2; exit 1; }

# This laptop is part of the experiment. Short memory, a hot GPU or another program has already caused 10-second waits.
# Memory counts what WSL itself holds as free, because WSL keeps some after each run and the engine can reuse it.
smi=/usr/lib/wsl/lib/nvidia-smi
laptop() {
  local win; win=$(cd /mnt/c && /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command '
    $free = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024
    $wsl = (Get-Process vmmem* -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum / 1MB
    $cpu = (1..3 | ForEach-Object { (Get-CimInstance Win32_Processor).LoadPercentage } | Measure-Object -Average).Average
    "{0} {1} {2}" -f [int]$free, [int]$wsl, [int]$cpu' | tr -d '\r')
  echo "$win $($smi --query-gpu=memory.used,temperature.gpu --format=csv,noheader,nounits | tr -d ,)"
}
describe() { echo "Windows free memory $1 MB, WSL holds $2 MB, CPU $3 % busy, GPU memory in use $4 MB, GPU $5 C"; }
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

log=$(mktemp); bash "$here/start-engine.sh" "$@" >"$log" 2>&1 & engine=$!
trap 'kill $engine 2>/dev/null; wait $engine 2>/dev/null || true; rm -f "$log"' EXIT
until curl -s -m 2 http://127.0.0.1:8080/health | grep -q ok; do
  kill -0 $engine 2>/dev/null || { cat "$log" >&2; exit 1; }; sleep 1
done
bash "$here/in-wsl.sh" python -m "emynum.bench.${BENCH:-run}" "${run[@]}"
out="$here/../experiments/$name"
sed "s#$HOME#~#g" "$log" | gzip > "$out/engine.log.gz"
# Written last: a run folder without conditions.txt is unfinished.
{ echo "engine flags: $*"; echo "slots: ${SLOTS:-4}"; echo "before: $(describe $before)"; echo "problems:${problem:- none}"
  echo "after: $(describe $(laptop))"; } > "$out/conditions.txt"
