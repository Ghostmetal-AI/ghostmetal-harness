#!/usr/bin/env bash
set -euo pipefail
mode=${1:?compat or desktop is required}
[[ "$mode" == compat || "$mode" == desktop ]] || exit 2
# Ubuntu 24.04 restricts unprivileged user namespaces via AppArmor by default,
# causing Chromium's native sandbox to abort before rendering. Re-enable userns
# on this ephemeral CI VM so Electron keeps its real sandbox enabled without
# ever passing --no-sandbox.
if [[ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]] && [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" != "0" ]]; then
  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
fi
missing=()
# GitHub images provide g++ and make without the build-essential metapackage.
if ! command -v g++ >/dev/null || ! command -v make >/dev/null; then
  missing+=(build-essential)
fi
packages=(xvfb libgtk-3-0t64 libnss3 libasound2t64 libgbm1)
if [[ "$mode" == desktop ]]; then
  packages+=(pkg-config libxss1 libxshmfence1 libfuse2t64 xauth dbus-daemon gnome-keyring)
  command -v musl-gcc >/dev/null || missing+=(musl-tools)
fi
for package in "${packages[@]}"; do
  [[ "$(dpkg-query -W -f='${db:Status-Abbrev}' "$package" 2>/dev/null || true)" == ii* ]] || missing+=("$package")
done
if (( ${#missing[@]} == 0 )); then
  printf 'Required %s compiler and display dependencies already installed.\n' "$mode"
  exit 0
fi
printf 'Missing packages: %s\n' "${missing[*]}"
printf 'Public Ubuntu DNS diagnostics:\n'
ubuntu_uri=https://archive.ubuntu.com/ubuntu
if ! timeout 20s getent ahostsv4 archive.ubuntu.com; then
  # A failure of ubuntu.com's authoritative DNS also affects public resolvers.
  # APT still verifies Ubuntu's signed Release/Packages chain and Valid-Until;
  # this fixed HTTPS mirror changes transport, never trusted signing keys.
  ubuntu_uri=https://mirrors.edge.kernel.org/ubuntu
  curl --fail --silent --show-error --head --max-time 20 "$ubuntu_uri/dists/noble/InRelease"
  printf 'Using fixed archive mirror after Ubuntu DNS failure: %s\n' "$ubuntu_uri"
fi
# Use only Ubuntu's signed repository for this bounded install. Unrelated
# runner repositories must not hold up Electron qualification.
sudo sed -i "s|mirror+file:/etc/apt/apt-mirrors.txt|$ubuntu_uri|g;s|mirror+file:/etc/apt/apt-security-mirrors.txt|$ubuntu_uri|g;s|https://archive.ubuntu.com/ubuntu|$ubuntu_uri|g;s|https://security.ubuntu.com/ubuntu|$ubuntu_uri|g" /etc/apt/sources.list.d/ubuntu.sources
timeout --signal=TERM --kill-after=15s 300s sudo bash -c '
  set -euo pipefail
  options=(-o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources -o Dir::Etc::sourceparts=- -o Acquire::Retries=1 -o Acquire::http::Timeout=25 -o Acquire::https::Timeout=25 -o APT::Update::Error-Mode=any)
  apt-get "${options[@]}" update -q
  apt-get "${options[@]}" install -y --no-install-recommends "$@"
' bash "${missing[@]}"
