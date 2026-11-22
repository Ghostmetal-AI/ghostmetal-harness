#!/usr/bin/env bash
# Qualification only: never unlock or reuse a developer's desktop keyring.
set -euo pipefail
umask 077

if [[ "${1:-}" == --inside ]]; then
  session_root=${2:?owned session directory required}
  shift 2
  [[ "${1:-}" == -- && $# -gt 1 ]] || exit 2
  shift
  [[ "$session_root" == "${GM_QUALIFICATION_SESSION_ROOT:-}" && -f "$session_root/.owned" && ! -L "$session_root" ]] || exit 2
  [[ "$(stat -c '%u:%a' -- "$session_root")" == "$UID:700" ]] || exit 2
  [[ "${XDG_DATA_HOME:-}" == "$session_root/data" && "${XDG_RUNTIME_DIR:-}" == "$session_root/runtime" ]] || exit 2
  [[ "${DBUS_SESSION_BUS_ADDRESS:-}" == unix:* ]] || exit 2
  daemon_pid=
  cleanup_daemon() {
    if [[ -n "$daemon_pid" ]]; then
      kill "$daemon_pid" 2>/dev/null || true
      for attempt in {1..20}; do
        kill -0 "$daemon_pid" 2>/dev/null || break
        sleep 0.1
      done
      kill -KILL "$daemon_pid" 2>/dev/null || true
      wait "$daemon_pid" 2>/dev/null || true
    fi
  }
  trap cleanup_daemon EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  # This is a disposable local collection password, not a provider credential.
  # Keep it out of argv, exported environment and logs.
  session_password=$(head -c 32 /dev/urandom | base64)
  printf '%s' "$session_password" | gnome-keyring-daemon --foreground --unlock --components=secrets >"$session_root/keyring.log" 2>&1 &
  daemon_pid=$!
  unset session_password
  ready=0
  deadline=$((SECONDS + 10))
  while (( SECONDS < deadline )); do
    kill -0 "$daemon_pid" 2>/dev/null || break
    if timeout 2s dbus-send --session --dest=org.freedesktop.DBus --type=method_call --print-reply \
      /org/freedesktop/DBus org.freedesktop.DBus.NameHasOwner string:org.freedesktop.secrets 2>/dev/null | grep -q 'boolean true'; then
      ready=1
      break
    fi
    sleep 0.1
  done
  if (( ready == 0 )); then
    printf 'Isolated Secret Service did not become ready.\n' >&2
    exit 1
  fi
  set +e
  "$@"
  command_status=$?
  set -e
  exit "$command_status"
fi

[[ "$(uname -s)" == Linux && "$EUID" -ne 0 ]] || { printf 'Linux qualification requires a non-root user.\n' >&2; exit 2; }
[[ "${1:-}" == -- && $# -gt 1 ]] || { printf 'Usage: linux-session.sh -- command [arguments...]\n' >&2; exit 2; }
shift
for executable in xvfb-run xauth dbus-run-session dbus-send gnome-keyring-daemon setsid timeout realpath stat; do
  command -v "$executable" >/dev/null || { printf 'Missing Linux qualification dependency: %s\n' "$executable" >&2; exit 2; }
done

script=$(realpath -- "${BASH_SOURCE[0]}")
temporary_parent=$(realpath -- "${TMPDIR:-/tmp}")
session_root=$(mktemp -d "$temporary_parent/gm-linux-qualification.XXXXXXXX")
session_root=$(realpath -- "$session_root")
session_identity=$(stat -c '%d:%i:%u' -- "$session_root")
session_pid=
cleanup() {
  # setsid below owns this process group; never signal a caller's session.
  if [[ -n "$session_pid" ]]; then
    kill -TERM -- "-$session_pid" 2>/dev/null || kill -TERM "$session_pid" 2>/dev/null || true
    for attempt in {1..20}; do
      kill -0 -- "-$session_pid" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$session_pid" 2>/dev/null || true
    wait "$session_pid" 2>/dev/null || true
  fi
  # Only remove the exact private directory created by this invocation.
  if [[ -d "$session_root" && ! -L "$session_root" && "$(realpath -- "$session_root")" == "$session_root" \
    && "$(stat -c '%d:%i:%u' -- "$session_root")" == "$session_identity" ]]; then
    rm -rf -- "$session_root"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir "$session_root/home" "$session_root/data" "$session_root/config" "$session_root/state" "$session_root/cache" "$session_root/runtime" "$session_root/dsh"
: >"$session_root/.owned"
export GM_QUALIFICATION_SESSION_ROOT="$session_root"
export HOME="$session_root/home" XDG_DATA_HOME="$session_root/data" XDG_CONFIG_HOME="$session_root/config"
export XDG_STATE_HOME="$session_root/state" XDG_CACHE_HOME="$session_root/cache" XDG_RUNTIME_DIR="$session_root/runtime"
export DSH_HOME="$session_root/dsh"
unset GM_PREVIEW_HOME GNOME_KEYRING_CONTROL GNOME_KEYRING_PID
# Chromium's sandbox remains enabled. The runner must support its namespaces;
# a restricted container must fail qualification rather than add --no-sandbox.
setsid --wait xvfb-run -a dbus-run-session -- bash "$script" --inside "$session_root" -- "$@" &
session_pid=$!
set +e
wait "$session_pid"
command_status=$?
set -e
exit "$command_status"
