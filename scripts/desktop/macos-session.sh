#!/usr/bin/env bash
# Qualification only: never unlock or modify a developer's login keychain.
set -euo pipefail
umask 077

[[ "$(uname -s)" == Darwin && "$EUID" -ne 0 ]] || { printf 'macOS qualification requires a non-root user.\n' >&2; exit 2; }
[[ "${1:-}" == -- && $# -gt 1 ]] || { printf 'Usage: macos-session.sh -- command [arguments...]\n' >&2; exit 2; }
shift
for executable in security mktemp openssl; do
  command -v "$executable" >/dev/null || { printf 'Missing macOS qualification dependency: %s\n' "$executable" >&2; exit 2; }
done

temporary_parent=$(cd "${TMPDIR:-/tmp}" && pwd -P)
session_root=$(mktemp -d "$temporary_parent/gm-macos-qualification.XXXXXXXX")
keychain_path="$session_root/ci.keychain-db"

orig_default=$(security default-keychain -d user 2>/dev/null | sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//' || true)
orig_list=()
while IFS= read -r line; do
  cleaned=$(printf '%s' "$line" | sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//')
  [[ -n "$cleaned" ]] && orig_list+=("$cleaned")
done < <(security list-keychains -d user 2>/dev/null || true)

cleanup() {
  if (( ${#orig_list[@]} > 0 )); then
    security list-keychains -d user -s "${orig_list[@]}" 2>/dev/null || true
  fi
  if [[ -n "$orig_default" ]]; then
    security default-keychain -d user -s "$orig_default" 2>/dev/null || true
  fi
  security delete-keychain "$keychain_path" 2>/dev/null || true
  if [[ -d "$session_root" && ! -L "$session_root" && "$(cd "$session_root" && pwd -P)" == "$session_root" ]]; then
    rm -rf -- "$session_root"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Disposable qualification keychain password (never logged or exported).
session_password=$(openssl rand -base64 32)
security create-keychain -p "$session_password" "$keychain_path"
security set-keychain-settings "$keychain_path"
security unlock-keychain -p "$session_password" "$keychain_path"
unset session_password
security list-keychains -d user -s "$keychain_path"
security default-keychain -d user -s "$keychain_path"

# Snapshot the disposable search-list plist so isolated-HOME child processes
# (gm-profile-smoke) resolve the exact same disposable CI keychain.
plist_src="$HOME/Library/Preferences/com.apple.security.plist"
plist_copy="$session_root/com.apple.security.plist"
if [[ -f "$plist_src" ]]; then
  cp "$plist_src" "$plist_copy"
  export GM_QUALIFICATION_MACOS_PLIST="$plist_copy"
fi
export GM_QUALIFICATION_MACOS_KEYCHAIN="$keychain_path"

set +e
"$@"
command_status=$?
set -e
exit "$command_status"
