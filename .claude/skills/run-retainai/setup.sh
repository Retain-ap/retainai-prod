#!/usr/bin/env bash
# Install what RetainAI needs to run locally. Safe to run again: each part is
# skipped when it is already up to date.
#   1. a Python venv in the state folder with backend/requirements.txt
#   2. frontend/node_modules from frontend/package-lock.json (npm ci)
# This is the only heavy step. start.sh calls it when something is missing; on
# a shared machine run it yourself first, under whatever lock the machine uses.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PYTHON="$(find_python)"
NODE="$(find_node)"
say "repository: $ROOT"
say "state folder: $STATE"
say "python: $PYTHON ($("$PYTHON" -V 2>&1))   node: $NODE ($("$NODE" -v))"

# --- backend ---------------------------------------------------------------
want="$("$PYTHON" -c 'import sys; print("%d.%d" % sys.version_info[:2])') $(sha_of "$ROOT/backend/requirements.txt")"
if [ -x "$VENV/bin/python" ] && [ "$(cat "$VENV/.run-retainai-stamp" 2>/dev/null || true)" = "$want" ]; then
  say "backend venv is up to date: $VENV"
else
  rm -rf "$VENV"
  timed "create venv" "$PYTHON" -m venv "$VENV"
  timed "install backend requirements" "$VENV/bin/python" -m pip install \
    --disable-pip-version-check --quiet -r "$ROOT/backend/requirements.txt"
  printf '%s' "$want" > "$VENV/.run-retainai-stamp"
fi

# --- frontend --------------------------------------------------------------
want="$("$NODE" -v) $(sha_of "$ROOT/frontend/package-lock.json")"
stamp="$ROOT/frontend/node_modules/.run-retainai-stamp"
if [ -f "$ROOT/frontend/node_modules/vite/bin/vite.js" ] && [ "$(cat "$stamp" 2>/dev/null || true)" = "$want" ]; then
  say "frontend dependencies are up to date"
else
  # npm must run under the same Node the app needs. --include=dev because Vite
  # is a development dependency, and npm leaves those out when NODE_ENV is
  # "production" in the calling shell.
  timed "install frontend dependencies (npm ci)" env PATH="$(dirname "$NODE"):$PATH" \
    npm ci --include=dev --prefix "$ROOT/frontend" --no-audit --no-fund --loglevel=error
  [ -f "$ROOT/frontend/node_modules/vite/bin/vite.js" ] ||
    die "npm ci finished but frontend/node_modules/vite is missing, so the frontend cannot start. Check the npm output above."
  printf '%s' "$want" > "$stamp"
fi
say "setup finished"
