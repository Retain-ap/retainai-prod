#!/usr/bin/env bash
# Install what RetainAI needs to run locally. Safe to run again: each part is
# skipped when it is already up to date.
#   1. a Python venv in the state folder with backend/requirements.txt
#   2. frontend/node_modules from frontend/package-lock.json (npm ci)
# This is the only heavy step. start.sh calls it when something is missing; on
# a shared machine run it yourself first, under whatever lock the machine uses.
set -euo pipefail
case "${BASH_SOURCE[0]}" in */*) . "${BASH_SOURCE[0]%/*}/lib.sh" ;; *) . ./lib.sh ;; esac

PYTHON="$(find_python)"
NODE="$(find_node)"
say "repository: $ROOT"
say "state folder: $STATE"
say "python: $PYTHON ($("$PYTHON" -V 2>&1))   node: $NODE ($("$NODE" -v))"

# --- backend ---------------------------------------------------------------
want="$("$PYTHON" -I -c 'import sys; print("%d.%d" % sys.version_info[:2])') $(sha_of "$ROOT/backend/requirements.txt")"
if [ -x "$VENV/bin/python" ] && [ "$(cat "$VENV/.run-retainai-stamp" 2>/dev/null || true)" = "$want" ]; then
  say "backend venv is up to date: $VENV"
else
  rm -rf "$VENV"
  # -I, here and for pip: Python's own venv module and the venv's pip, whatever
  # the current folder and the PYTHON* settings of this shell hold.
  timed "create venv" "$PYTHON" -I -m venv "$VENV"
  # Both installs run the install code of the packages they fetch, so they get
  # a few named values from this shell (lib.sh, install_env) and no others.
  timed "install backend requirements" install_env "$VENV/bin/python" -I -m pip install \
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
  # is a development dependency. install_env already keeps NODE_ENV away from
  # npm; the flag also covers an npm settings file that leaves development
  # packages out.
  timed "install frontend dependencies (npm ci)" install_env env PATH="$(dirname "$NODE"):$PATH" \
    npm ci --include=dev --prefix "$ROOT/frontend" --no-audit --no-fund --loglevel=error
  [ -f "$ROOT/frontend/node_modules/vite/bin/vite.js" ] ||
    die "npm ci finished but frontend/node_modules/vite is missing, so the frontend cannot start. Check the npm output above."
  printf '%s' "$want" > "$stamp"
fi
say "setup finished"
