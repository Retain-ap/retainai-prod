# Shared helpers for setup.sh, start.sh and stop.sh. Source it; do not run it.
# Everything a run creates lives in one state folder outside the repository:
#   venv/         Python environment for the backend (reused between runs)
#   data/         throwaway data folder with the fictional workspace
#   logs/         backend.log and frontend.log
#   run.json      addresses, pids and the generated sign-in for this run
#   screenshots/  output of screens.cjs

# With CDPATH exported, `cd` to a relative path can land in another folder and
# prints where it went, which would end up inside HERE and STATE below.
unset CDPATH

say() { printf '[run-retainai] %s\n' "$*"; }
die() { printf '[run-retainai] ERROR: %s\n' "$*" >&2; exit 1; }

# Print how long a step took and return the step's own exit status:
# `timed "label" command args...`. The status is kept by hand because bash
# ignores `set -e` inside a function called as `timed ... || handler`, so a
# failed step would otherwise be hidden by the successful timing line. For the
# same reason a shell function given as the step runs with `set -e` off: it
# must check its own commands, as wait_for in start.sh does.
timed() {
  local label="$1" began ended status=0; shift
  began=$(date +%s.%N)
  "$@" || status=$?
  ended=$(date +%s.%N)
  if [ "$status" -eq 0 ]; then
    say "$(awk -v a="$began" -v b="$ended" -v l="$label" 'BEGIN { printf "%s: %.1f s", l, b - a }')"
  else
    say "$(awk -v a="$began" -v b="$ended" -v l="$label" -v s="$status" 'BEGIN { printf "%s: failed after %.1f s (exit %d)", l, b - a, s }')"
  fi
  return "$status"
}

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

# The skill lives in <repository>/.claude/skills/run-retainai/.
ROOT="$(cd "$HERE/../../.." 2>/dev/null && pwd -P || true)"
if [ ! -f "$ROOT/backend/app.py" ] || [ ! -f "$ROOT/frontend/package.json" ]; then
  ROOT="$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || true)"
fi
[ -f "$ROOT/backend/app.py" ] && [ -f "$ROOT/frontend/package.json" ] ||
  die "cannot find the RetainAI repository (backend/app.py and frontend/package.json) from $HERE."

# start.sh runs the venv's Python as `env NAME=value ... "$VENV/bin/python"`.
# env reads every leading word that contains "=" as a variable, so with "=" in
# this path it would skip the interpreter and run the next word instead.
no_equals_sign() {
  case "$1" in
    *=*) die "the state folder $1 has \"=\" in its path, which the scripts cannot use. Set RETAINAI_LOCAL_DIR to a folder without it." ;;
  esac
}

# The state folder holds a venv, data and logs, so it must not be in the repository.
outside_repository() {
  case "$1/" in
    "$ROOT"/*) die "the state folder $1 is inside the repository. Set RETAINAI_LOCAL_DIR to a folder outside it." ;;
  esac
}

# Where a folder is, also before it exists: its nearest existing parent with
# links followed, then the rest of the path as written.
real_path() {
  local folder="$1" rest="" base
  while [ ! -d "$folder" ] && [ "$folder" != "/" ] && [ "$folder" != "." ]; do
    rest="/$(basename -- "$folder")$rest"
    folder="$(dirname -- "$folder")"
  done
  base="$(cd -- "$folder" 2>/dev/null && pwd -P)" || base=""
  [ "$base" != "/" ] || base=""
  printf '%s%s' "$base" "$rest"
}

STATE="${RETAINAI_LOCAL_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/retainai-local}"
# Both tests run before the folder is created, so a refused path leaves nothing behind...
no_equals_sign "$STATE"
outside_repository "$(real_path "$STATE")"
mkdir -p "$STATE" || die "cannot create the state folder $STATE (set RETAINAI_LOCAL_DIR to a writable folder)."
STATE="$(cd "$STATE" && pwd -P)"
# ...and again on the real path: a link can point at such a folder.
outside_repository "$STATE"
no_equals_sign "$STATE"
VENV="$STATE/venv"
DATA="$STATE/data"
LOGS="$STATE/logs"
RUN_FILE="$STATE/run.json"
PID_FILE="$STATE/run.pids"

# Python 3.12 is what CI uses; 3.11 also runs the backend. 3.13 does not.
find_python() {
  local candidate version
  for candidate in "${RETAINAI_PYTHON:-}" python3.12 /usr/bin/python3.12 python3.11 python3; do
    [ -n "$candidate" ] || continue
    command -v "$candidate" >/dev/null 2>&1 || continue
    version="$("$candidate" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null || true)"
    if [ "$version" = "3.12" ] || [ "$version" = "3.11" ]; then
      command -v "$candidate"
      return 0
    fi
  done
  die "Python 3.12 (or 3.11) is required for the backend and was not found. Install it or set RETAINAI_PYTHON=/path/to/python3.12."
}

# The frontend states its Node range in package.json ("engines"). Prefer
# /opt/node24/bin (Claude cloud containers), then whatever `node` is on PATH.
find_node() {
  local candidate found="" seen=""
  for candidate in "${RETAINAI_NODE:-}" /opt/node24/bin/node node; do
    [ -n "$candidate" ] || continue
    command -v "$candidate" >/dev/null 2>&1 || continue
    seen="$seen $("$candidate" -v 2>/dev/null)"
    if "$candidate" -e '
      const range = (require(process.argv[1]).engines || {}).node || "";
      const m = range.match(/>=\s*(\d+)\.(\d+)\.(\d+)\s*<\s*(\d+)/);
      if (!m) process.exit(0);
      const v = process.versions.node.split(".").map(Number);
      const min = m.slice(1, 4).map(Number);
      const atLeast = v[0] !== min[0] ? v[0] > min[0] : v[1] !== min[1] ? v[1] > min[1] : v[2] >= min[2];
      process.exit(atLeast && v[0] < Number(m[4]) ? 0 : 1);
    ' "$ROOT/frontend/package.json" 2>/dev/null; then
      found="$(command -v "$candidate")"
      break
    fi
  done
  [ -n "$found" ] || die "the frontend needs Node $(sed -n 's/.*"node": *"\(.*\)".*/\1/p' "$ROOT/frontend/package.json") (frontend/package.json). Found:${seen:- none}. Install that version or set RETAINAI_NODE=/path/to/node."
  printf '%s\n' "$found"
}

sha_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@" | awk '{ print $1 }' | tr -d '\n'
  else shasum -a 256 "$@" | awk '{ print $1 }' | tr -d '\n'; fi
}

# True when the pid is alive and its command line contains the marker.
pid_is() {
  local pid="$1" marker="$2" command
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || return 1
  command="$(ps -p "$pid" -o command= 2>/dev/null || true)"
  case "$command" in *"$marker"*) return 0 ;; *) return 1 ;; esac
}
