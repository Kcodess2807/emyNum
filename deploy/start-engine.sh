#!/usr/bin/env bash
# Starts the pinned llama-server on the GPU (run inside WSL). Extra arguments go straight to llama-server.
#   CTX=8192 deploy/start-engine.sh --no-cache-idle-slots
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); source "$here/engine.env"
root=${EMYNUM_ENGINE:-$HOME/emynum-engine}
bin=$(find "$root/$LLAMA_TAG" -name llama-server -type f | head -1)
[ -n "$bin" ] || { echo "engine not found, run deploy/get-engine.sh first" >&2; exit 1; }
slots=/dev/shm/emynum-slots; mkdir -p "$slots"   # RAM disk, so slot files never touch the SSD
cuda=$(dirname "$(find "$root/$LLAMA_TAG" -name 'libcudart.so*' | head -1)")
export LD_LIBRARY_PATH="$(dirname "$bin"):$cuda:/usr/lib/wsl/lib:${LD_LIBRARY_PATH:-}"
# If CUDA fails to load, llama-server carries on using the CPU without an error. Don't let it.
"$bin" --list-devices 2>&1 | grep -q CUDA0 || { echo "no GPU visible to llama-server" >&2; exit 1; }
# --fit off: never silently shrink the context or move layers to the CPU. Fail loudly instead.
# --cache-ram: the default 8192 MiB is more than this WSL has, and swapping would ruin every timing.
exec "$bin" -m "$root/models/$MODEL_FILE" --host 127.0.0.1 --port "${PORT:-8080}" \
  --gpu-layers 99 --fit off --ctx-size "${CTX:-12288}" --parallel "${SLOTS:-4}" --kv-unified \
  --cache-ram "${CACHE_RAM:-3072}" --slot-save-path "$slots" --metrics "$@"
