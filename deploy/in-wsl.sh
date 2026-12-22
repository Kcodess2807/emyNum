#!/usr/bin/env bash
# Runs a command in the project's Python environment inside WSL, next to the engine, e.g.
#   wsl bash deploy/in-wsl.sh python -m emynum.bench.first_token
set -euo pipefail
cd "$(dirname "$0")/.."
# The environment lives on the Linux disk: the one in the repo folder belongs to Windows.
export UV_PROJECT_ENVIRONMENT=$HOME/emynum-engine/venv PATH=$HOME/.local/bin:$PATH UV_LINK_MODE=copy
exec uv run --quiet "$@"
