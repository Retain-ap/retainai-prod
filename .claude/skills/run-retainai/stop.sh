#!/usr/bin/env bash
# Stop the backend and the frontend that start.sh started, by their pids.
# It stops nothing else: a pid is only signalled while its command line still
# looks like the process that was started.
#   stop.sh           stop both servers; keep logs, data and screenshots
#   stop.sh --purge   also delete the throwaway data, logs, run files and
#                     screenshots (the Python venv is kept for the next run)
set -euo pipefail
case "${BASH_SOURCE[0]}" in */*) . "${BASH_SOURCE[0]%/*}/lib.sh" ;; *) . ./lib.sh ;; esac

PURGE=0
case "${1:-}" in
  "") ;;
  --purge) PURGE=1 ;;
  *) die "usage: stop.sh [--purge]" ;;
esac

stopped=0
if [ -f "$PID_FILE" ]; then
  while read -r name pid marker; do
    [ -n "${pid:-}" ] || continue
    if ! pid_is "$pid" "$marker"; then
      say "$name (pid $pid) is not running"
      continue
    fi
    # start.sh gave each server its own process group when setsid exists.
    if [ "$(ps -p "$pid" -o pgid= 2>/dev/null | tr -d ' ')" = "$pid" ]; then target="-$pid"; else target="$pid"; fi
    kill -TERM -- "$target" 2>/dev/null || true
    for _ in $(seq 1 40); do
      pid_is "$pid" "$marker" || break
      sleep 0.25
    done
    if pid_is "$pid" "$marker"; then
      kill -KILL -- "$target" 2>/dev/null || true
      say "$name (pid $pid) did not exit in 10 s and was killed"
    else
      say "stopped $name (pid $pid)"
    fi
    stopped=$((stopped + 1))
  done < "$PID_FILE"
  rm -f "$PID_FILE"
else
  say "nothing to stop: no run recorded in $STATE"
fi

if [ "$PURGE" = 1 ]; then
  rm -rf "$DATA" "$LOGS" "$STATE/screenshots" "$RUN_FILE" "$STATE/login.json" "$STATE/seed-summary.json"
  say "deleted the throwaway data, logs, run files and screenshots in $STATE"
fi
