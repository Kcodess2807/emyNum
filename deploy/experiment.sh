#!/usr/bin/env bash
# One run on a fresh engine, so no cache is left over from an earlier one. Run inside WSL:
#   deploy/experiment.sh --name my-run --calls 20 --live 6 -- --no-cache-idle-slots
# Before "--": options for emynum.bench.run. After it: options for llama-server.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
run=(); while [ $# -gt 0 ] && [ "$1" != "--" ]; do run+=("$1"); shift; done; [ $# -gt 0 ] && shift
curl -s -m 2 http://127.0.0.1:8080/health >/dev/null && { echo "an engine is already running, stop it first" >&2; exit 1; }
# This laptop is part of the experiment. Short memory or a hot GPU has already caused 10-second waits, so let the
# GPU cool, and record both. MIN_FREE_MB is how much memory Windows should have free before the engine starts.
smi=/usr/lib/wsl/lib/nvidia-smi
for _ in $(seq 60); do [ "$($smi --query-gpu=temperature.gpu --format=csv,noheader)" -le "${MAX_START_TEMP:-65}" ] && break; sleep 5; done
temp=$($smi --query-gpu=temperature.gpu --format=csv,noheader)
free=$(cd /mnt/c && /mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command \
  '[int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)' | tr -d '\r')
echo "before the run: Windows has $free MB free, GPU at $temp C"
[ "$free" -ge "${MIN_FREE_MB:-6000}" ] || echo "WARNING: too little free memory for trustworthy timings. Close other programs."
log=$(mktemp); bash "$here/start-engine.sh" "$@" >"$log" 2>&1 & engine=$!
trap 'kill $engine 2>/dev/null; wait $engine 2>/dev/null || true' EXIT
until curl -s -m 2 http://127.0.0.1:8080/health | grep -q ok; do
  kill -0 $engine 2>/dev/null || { cat "$log" >&2; exit 1; }; sleep 1
done
bash "$here/in-wsl.sh" python -m emynum.bench.run "${run[@]}"
name=$(printf '%s\n' "${run[@]}" | grep -A1 -x -- --name | tail -1)
printf 'engine flags: %s\nWindows free memory before start: %s MB\nGPU temperature before start: %s C\n' "$*" "$free" "$temp" > "$here/../experiments/$name/conditions.txt"; sed "s#$HOME#~#g" "$log" | gzip > "$here/../experiments/$name/engine.log.gz"
