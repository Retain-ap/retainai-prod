# Shared helpers for setup.sh, start.sh and stop.sh. Source it; do not run it.
# Everything a run creates lives in one state folder outside the repository:
#   venv/         Python environment for the backend (reused between runs)
#   data/, logs/  the throwaway fictional workspace; backend.log and frontend.log
#   run.json, login.json          addresses, pids and the generated sign-in
#   seed-summary.json, run.pids   what was seeded and when; the servers' pids
#   screenshots/  output of screens.cjs

# With CDPATH exported, `cd` to a relative path can land in another folder and
# prints where it went, which would end up inside HERE and STATE below.
unset CDPATH

# Tools are looked for only in the absolute folders of PATH. Any other entry
# (".", an empty one, node_modules/.bin) is looked up from the current folder,
# which is the repository when these scripts run, so a file there could be
# started in place of a tool. The servers and installs get this PATH too.
_path="" _entry=""
while IFS= read -r -d : _entry; do
  case "$_entry" in /*) _path="${_path:+$_path:}$_entry" ;; esac
done <<< "${PATH:-}:"
PATH="${_path:-/usr/local/bin:/usr/bin:/bin}"
unset _path _entry

# Without HOME (`env -i`, some containers and service managers), use the
# account's home folder as a login does: the scripts hand HOME on to what they
# start.
if [ -z "${HOME:-}" ]; then unset HOME; HOME=~; fi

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

# `install_env <command>` runs one of the two installs. They run the install
# code of every package they fetch, so the command starts with an empty
# environment (`env -i`) plus a few named values: PATH, HOME, the language, the
# temp folder, and what pip and npm need to reach their registries from behind
# a proxy (the proxy and certificate settings, the package index and the two
# settings files). A token or key that this shell holds for another tool is
# then not handed to that code. start.sh starts the seed steps, the backend and
# the frontend the same way, each with its own few names. The kept values are
# arguments of `env`, so until it starts the command they are on its command
# line, like those on the `env -i` lines in start.sh. A few named values are
# not a sandbox: SKILL.md, "Only for checkouts you trust", says what follows.
INSTALL_SETTINGS="HTTPS_PROXY https_proxy HTTP_PROXY http_proxy NO_PROXY no_proxy
NODE_EXTRA_CA_CERTS SSL_CERT_FILE NPM_CONFIG_USERCONFIG npm_config_https_proxy
npm_config_proxy npm_config_noproxy NODE_USE_ENV_PROXY
PIP_CERT PIP_CONFIG_FILE PIP_INDEX_URL REQUESTS_CA_BUNDLE"
install_env() {
  local name
  local -a keep=("PATH=$PATH" "HOME=$HOME" "LANG=${LANG:-C.UTF-8}")
  [ -z "${TMPDIR:-}" ] || keep+=("TMPDIR=$TMPDIR")
  for name in $INSTALL_SETTINGS; do
    [ -z "${!name+set}" ] || keep+=("$name=${!name}")
  done
  env -i "${keep[@]}" "$@"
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

# RETAINAI_PYTHON and RETAINAI_NODE can name a relative path, and the scripts change folder later.
absolute() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s/%s\n' "$(cd "$(dirname -- "$1")" && pwd -P)" "$(basename -- "$1")" ;;
  esac
}

# Python 3.12 is what CI uses; 3.11 also runs the backend. 3.13 does not.
find_python() {
  local candidate version
  for candidate in "${RETAINAI_PYTHON:-}" python3.12 /usr/bin/python3.12 python3.11 python3; do
    [ -n "$candidate" ] || continue
    command -v "$candidate" >/dev/null 2>&1 || continue
    version="$("$candidate" -I -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null || true)"
    if [ "$version" = "3.12" ] || [ "$version" = "3.11" ]; then
      absolute "$(command -v "$candidate")"
      return 0
    fi
  done
  die "Python 3.12 (or 3.11) is required for the backend and was not found. Install it or set RETAINAI_PYTHON=/path/to/python3.12."
}

# The frontend states its Node range in package.json ("engines"). RETAINAI_NODE
# is tried first, then /opt/node24/bin (Claude cloud containers), then `node` on PATH.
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
      found="$(absolute "$(command -v "$candidate")")"
      break
    fi
  done
  [ -n "$found" ] || die "the frontend needs Node $(sed -n 's/.*"node": *"\(.*\)".*/\1/p' "$ROOT/frontend/package.json") (frontend/package.json). Found:${seen:- none}. Install that version or set RETAINAI_NODE=/path/to/node."
  # start.sh starts the frontend as `env -i NAME=value ... "$NODE"`, and env reads a leading word with "=" as a variable.
  case "$found" in
    *=*) die "the Node path $found has \"=\" in it, which the scripts cannot use. Set RETAINAI_NODE to a path without it." ;;
  esac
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
