#!/usr/bin/env bash
# Start RetainAI on this machine with a fictional, seeded workspace.
#   backend   Flask (backend/app.py) on 127.0.0.1:<backend port>
#   frontend  Vite dev server (frontend/) on 127.0.0.1:<frontend port>
# The script installs what is missing (setup.sh), writes a fresh throwaway data
# folder, starts both servers in the background, waits until both answer and
# prints the address, the pids and how to stop them. No repository file is
# changed; no email, payment, messaging or AI provider is configured.
set -euo pipefail
case "${BASH_SOURCE[0]}" in */*) . "${BASH_SOURCE[0]%/*}/lib.sh" ;; *) . ./lib.sh ;; esac

BACKEND_PORT="${RETAINAI_BACKEND_PORT:-5000}"
FRONTEND_PORT="${RETAINAI_FRONTEND_PORT:-3000}"
STATUS="active"
KEEP_DATA=0
usage() {
  cat <<'EOF'
Usage: start.sh [--backend-port N] [--frontend-port N] [--trial] [--keep-data]
  --backend-port N    port for the Flask backend (default 5000)
  --frontend-port N   port for the Vite frontend (default 3000)
  --trial             seed the owner on day 4 of the free trial (shows the trial banner)
  --keep-data         keep the data folder and sign-in from the previous run
Environment: RETAINAI_LOCAL_DIR (state folder, default ~/.cache/retainai-local),
RETAINAI_BACKEND_PORT, RETAINAI_FRONTEND_PORT, RETAINAI_PYTHON, RETAINAI_NODE.
EOF
}
while [ $# -gt 0 ]; do
  case "$1" in
    --backend-port) BACKEND_PORT="${2:?--backend-port needs a number}"; shift 2 ;;
    --frontend-port) FRONTEND_PORT="${2:?--frontend-port needs a number}"; shift 2 ;;
    --trial) STATUS="trial"; shift ;;
    --keep-data) KEEP_DATA=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done
case "$BACKEND_PORT$FRONTEND_PORT" in *[!0-9]*) die "ports must be numbers." ;; esac
[ "$BACKEND_PORT" != "$FRONTEND_PORT" ] || die "the backend and the frontend need different ports."

# One run per state folder.
if [ -f "$PID_FILE" ]; then
  while read -r name pid marker; do
    if pid_is "$pid" "$marker"; then
      die "a previous run is still up ($name, pid $pid). Stop it first: bash $HERE/stop.sh"
    fi
  done < "$PID_FILE"
  rm -f "$PID_FILE"
fi

# find_node refuses a Node path the scripts cannot use, before anything is installed.
NODE="$(find_node)"

# 1. Install anything that is missing (skipped when up to date).
bash "$HERE/setup.sh"
# The venv holds the packages from backend/requirements.txt. The small helper
# snippets below need only Python's own library, so they run as `"$PY" -I -S`:
# no venv packages, no PYTHON* settings. The date check is the one exception.
PY="$VENV/bin/python"

# The app only trusts the origin http://localhost:<frontend port>, and the
# browser only keeps its Secure session cookie on "localhost", so both
# addresses use that name (not 127.0.0.1).
APP_URL="http://localhost:$FRONTEND_PORT"
API_URL="http://localhost:$BACKEND_PORT"

port_busy() {
  "$PY" -I -S - "$1" <<'EOF'
import socket, sys
with socket.socket() as probe:
    probe.settimeout(0.5)
    sys.exit(0 if probe.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0 else 1)
EOF
}
for port in "$BACKEND_PORT" "$FRONTEND_PORT"; do
  if port_busy "$port"; then
    die "port $port is already in use. Choose others with --backend-port and --frontend-port."
  fi
done

# Kept data still carries the dates of the day it was seeded. When that day is
# over, or the data records no date or no known time zone, this prints one
# sentence saying so (as screens.cjs does), so thinner "today" screens are not
# read as an app fault. Run like the seed steps: the venv can hold the zone data.
stale_data_hint() {
  env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ="${TZ:-UTC}" "$PY" -I - "$STATE/seed-summary.json" <<'EOF'
import datetime, json, sys
from zoneinfo import ZoneInfo
try:
    seeded = json.load(open(sys.argv[1]))
except (OSError, ValueError):
    seeded = {}
if not isinstance(seeded, dict):
    seeded = {}
zone = seeded.get("timezone") or "America/Toronto"
try:
    today = datetime.datetime.now(ZoneInfo(zone)).date().isoformat()
except Exception:
    print(f"the date of the kept data could not be checked: Python found no time zone data for {zone}. "
          "It comes with the system's tzdata package.")
    sys.exit(0)
if not seeded.get("seeded_on"):
    print("this data has no seed date, so it may be from an earlier day. "
          "For current dates, stop and start again without --keep-data.")
elif seeded["seeded_on"] != today:
    print(f"the data was seeded on {seeded['seeded_on']} and today is {today} in {zone}, "
          "so screens that show today or this week no longer match it. "
          "For current dates, stop and start again without --keep-data.")
EOF
}

# 2. Seed the throwaway data folder (accounts, clients, appointments).
OWNER_EMAIL="owner@example-studio.test"
if [ "$KEEP_DATA" = 1 ] && [ -f "$DATA/retainai.db" ] && [ -f "$STATE/login.json" ]; then
  OWNER_PASSWORD="$("$PY" -I -S -c 'import json, sys; print(json.load(open(sys.argv[1]))["password"])' "$STATE/login.json")"
  PASSWORD_NOTE="kept from the previous run"
  say "keeping the data folder from the previous run: $DATA"
  stale="$(stale_data_hint || true)"
  [ -z "$stale" ] || say "$stale"
else
  rm -rf "$DATA"
  mkdir -p "$DATA"
  # A new password for every fresh data folder. It is never printed.
  PASSWORD_NOTE="generated for this run"
  OWNER_PASSWORD="$("$PY" -I -S -c 'import secrets; print("Local-" + secrets.token_urlsafe(18) + "-7a")')"
  ( umask 077
    OWNER_EMAIL="$OWNER_EMAIL" OWNER_PASSWORD="$OWNER_PASSWORD" "$PY" -I -S -c \
      'import json, os, sys; json.dump({"email": os.environ["OWNER_EMAIL"], "password": os.environ["OWNER_PASSWORD"]}, open(sys.argv[1], "w"))' \
      "$STATE/login.json" )
  # `env -i`, as for the backend below: the backend's storage module lets
  # SQLITE_PATH override DATA_ROOT, so a value exported in this shell must
  # never reach the seed and point it at another database.
  timed "seed data folder" env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ="${TZ:-UTC}" \
    PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 \
    DATA_ROOT="$DATA" USE_SQLITE=true SQLITE_PATH="$DATA/retainai.db" \
    SEED_OWNER_EMAIL="$OWNER_EMAIL" SEED_OWNER_PASSWORD="$OWNER_PASSWORD" SEED_STATUS="$STATUS" \
    SEED_SUMMARY_FILE="$STATE/seed-summary.json" "$PY" "$HERE/seed.py" files ||
    die "could not seed the data folder $DATA."
fi

mkdir -p "$LOGS"
: > "$LOGS/backend.log"
: > "$LOGS/frontend.log"
if command -v setsid >/dev/null 2>&1; then DETACH="setsid"; else DETACH="nohup"; fi

# 3. Start the backend. `env -i` gives it an empty environment plus the few
#    values below, so no provider key from this shell or from a .env file can
#    reach it: it cannot send email or messages, charge cards or call an AI.
#    Two switches keep .env files out, and both are needed:
#    PYTHON_DOTENV_DISABLED stops app.py's own load, FLASK_SKIP_DOTENV stops
#    Flask reading .env and .flaskenv again when the server starts.
#    RUN_SCHEDULER=0 keeps the scheduled jobs (automations, backups) off.
(
  cd "$ROOT/backend"
  exec $DETACH env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ="${TZ:-UTC}" \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHON_DOTENV_DISABLED=1 FLASK_SKIP_DOTENV=1 \
    DATA_ROOT="$DATA" USE_SQLITE=true SQLITE_PATH="$DATA/retainai.db" RUN_SCHEDULER=0 \
    HOST=127.0.0.1 PORT="$BACKEND_PORT" \
    ALLOWED_ORIGINS="$APP_URL" FRONTEND_URL="$APP_URL" PUBLIC_API_URL="$API_URL" \
    "$PY" app.py
) >> "$LOGS/backend.log" 2>&1 < /dev/null &
BACKEND_PID=$!
printf 'backend %s app.py\n' "$BACKEND_PID" > "$PID_FILE"

# 4. Start the frontend. REACT_APP_API_BASE and REACT_APP_API_URL tell the app
#    where the backend is; without them it calls the production API. Both are
#    set because some screens read the second name first, and because Vite
#    also reads frontend/.env files: a value given here wins over those.
#    `env -i`, as for the backend: no other REACT_APP_* value from this
#    shell reaches Vite or the frontend's own configuration. Of this shell's
#    variables they get only PATH, HOME and the time zone.
#    The push key is given empty so a frontend/.env file cannot supply one
#    either: no real publishable key is compiled in, and the app asks the
#    local backend.
(
  cd "$ROOT/frontend"
  exec $DETACH env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ="${TZ:-UTC}" \
    REACT_APP_API_BASE="$API_URL" REACT_APP_API_URL="$API_URL" REACT_APP_VAPID_PUBLIC_KEY= \
    "$NODE" node_modules/vite/bin/vite.js \
    --host 127.0.0.1 --port "$FRONTEND_PORT" --strictPort
) >> "$LOGS/frontend.log" 2>&1 < /dev/null &
FRONTEND_PID=$!
printf 'frontend %s vite.js\n' "$FRONTEND_PID" >> "$PID_FILE"

give_up() {
  say "last lines of $LOGS/backend.log:"; tail -n 25 "$LOGS/backend.log" >&2 || true
  say "last lines of $LOGS/frontend.log:"; tail -n 25 "$LOGS/frontend.log" >&2 || true
  bash "$HERE/stop.sh" >&2 || true
  die "$1"
}

# 5. Wait until both answer (the backend's health check, the frontend's page).
http_ok() {
  "$PY" -I -S - "$1" <<'EOF'
import sys, urllib.request
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # stay on this machine
try:
    sys.exit(0 if opener.open(sys.argv[1], timeout=3).status == 200 else 1)
except Exception:
    sys.exit(1)
EOF
}
wait_for() {
  local label="$1" url="$2" pid="$3" marker="$4" tries=0
  until http_ok "$url"; do
    pid_is "$pid" "$marker" || give_up "the $label stopped while starting."
    tries=$((tries + 1))
    [ "$tries" -lt 90 ] || give_up "the $label did not answer at $url within 90 tries."
    sleep 0.5
  done
}
timed "wait for backend" wait_for backend "$API_URL/api/health" "$BACKEND_PID" app.py
timed "wait for frontend" wait_for frontend "$APP_URL/" "$FRONTEND_PID" vite.js

# 6. Save two of the backend's own automation templates, paused, through the
#    API (needs the running backend), so the Automations screen has rows.
#    `env -i`, as for the first seed step: Python starts with the venv's
#    packages here.
timed "seed automations" env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 TZ="${TZ:-UTC}" \
  PYTHONDONTWRITEBYTECODE=1 SEED_API_BASE="$API_URL" SEED_ORIGIN="$APP_URL" \
  SEED_OWNER_EMAIL="$OWNER_EMAIL" SEED_OWNER_PASSWORD="$OWNER_PASSWORD" \
  SEED_SUMMARY_FILE="$STATE/seed-summary.json" "$PY" "$HERE/seed.py" api ||
  give_up "could not seed automations through the API."

( umask 077
  APP_URL="$APP_URL" API_URL="$API_URL" BACKEND_PID="$BACKEND_PID" FRONTEND_PID="$FRONTEND_PID" \
  DATA="$DATA" LOGS="$LOGS" ROOT="$ROOT" STATUS="$STATUS" "$PY" -I -S - "$STATE/login.json" "$STATE/seed-summary.json" "$RUN_FILE" <<'EOF'
import json, os, sys, time
login = json.load(open(sys.argv[1]))
try:
    seeded = json.load(open(sys.argv[2]))
except OSError:
    seeded = {}
env = os.environ
json.dump({
    "app_url": env["APP_URL"], "api_url": env["API_URL"],
    "backend_pid": int(env["BACKEND_PID"]), "frontend_pid": int(env["FRONTEND_PID"]),
    "owner_email": login["email"], "owner_password": login["password"],
    "account_status": env["STATUS"], "seeded": seeded,
    "data_dir": env["DATA"], "logs_dir": env["LOGS"], "repository": env["ROOT"],
    "started_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
}, open(sys.argv[3], "w"), indent=2)
EOF
)

cat <<EOF

RetainAI is running.
  App (open this):   $APP_URL          public home page
  Sign in at:        $APP_URL/login
    email:           $OWNER_EMAIL
    password:        in $RUN_FILE ("owner_password"); $PASSWORD_NOTE
  Backend API:       $API_URL   (health: $API_URL/api/health)
  Pids:              backend $BACKEND_PID, frontend $FRONTEND_PID
  Logs:              $LOGS/backend.log  $LOGS/frontend.log
  Data folder:       $DATA   (fictional; replaced on the next start)

  Screenshots:       node $HERE/screens.cjs
  Stop both:         bash $HERE/stop.sh
EOF
