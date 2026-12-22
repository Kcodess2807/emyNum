#!/usr/bin/env bash
# Downloads the pinned engine and model into ~/emynum-engine (inside WSL) and checks their hashes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); source "$here/engine.env"
root=${EMYNUM_ENGINE:-$HOME/emynum-engine}; mkdir -p "$root/downloads" "$root/$LLAMA_TAG" "$root/models"

get() { # url file sha256
  if [ ! -f "$2" ]; then curl -fL --retry 5 -C - -sS -o "$2.part" "$1" && mv "$2.part" "$2"; fi
  echo "$3  $2" | sha256sum -c -
}
gh=https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA_TAG
bin=llama-$LLAMA_TAG-bin-ubuntu-cuda-12.8-x64.tar.gz
get "$gh/$bin" "$root/downloads/$bin" "$LLAMA_SHA256" & a=$!
get "$gh/cudart-$bin" "$root/downloads/cudart-$bin" "$CUDART_SHA256" & b=$!
get "https://huggingface.co/$MODEL_REPO/resolve/$MODEL_REV/$MODEL_FILE" "$root/models/$MODEL_FILE" "$MODEL_SHA256" & c=$!
wait $a; wait $b; wait $c
for f in "$bin" "cudart-$bin"; do tar -xzf "$root/downloads/$f" -C "$root/$LLAMA_TAG"; done
find "$root/$LLAMA_TAG" -name llama-server -print
