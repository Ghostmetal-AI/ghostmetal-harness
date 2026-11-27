# GhostMetal Desktop Alpha - Install Guide

GhostMetal Desktop Alpha is distributed as native installers on [GitHub Releases](https://github.com/Ghostmetal-AI/ghostmetal-harness/releases) alongside `SHA256SUMS.txt` and `release-manifest.json`.

> **Unsigned Alpha notice:** Installers are built and smoke-tested on native GitHub runners (`windows-2022`, `macos-15`, `macos-15-intel`, `ubuntu-24.04`), without Windows Authenticode or Apple Developer ID signing yet. OS security prompts on first launch are expected.

## Installers

| Platform | File | Notes |
|---|---|---|
| **Windows 10/11 (x64)** | `GhostMetal-Alpha-win-x64-setup.exe` | Per-user NSIS installer (no admin required) |
| **macOS (Apple Silicon M1-M4)** | `GhostMetal-Alpha-mac-arm64.dmg` | Universal app bundle for Apple Silicon |
| **macOS (Intel)** | `GhostMetal-Alpha-mac-x64.dmg` | App bundle for Intel Macs |
| **Linux (x64 AppImage)** | `GhostMetal-Alpha-linux-x64.AppImage` | Portable self-contained binary |
| **Linux (Debian/Ubuntu)** | `GhostMetal-Alpha-linux-amd64.deb` | System package |

## Platform Install Steps

### Windows (x64)
1. Download `GhostMetal-Alpha-win-x64-setup.exe` from the latest Alpha release.
2. Double-click the installer. If Windows SmartScreen warns about an unrecognized app, click **More info -> Run anyway**.
3. Complete the per-user install and launch **GhostMetal Preview**.
4. Uninstalling preserves all chats, attachments, local memory, settings, and encrypted credentials on your machine.

### macOS (Apple Silicon & Intel)
1. Download `GhostMetal-Alpha-mac-arm64.dmg` (Apple Silicon) or `GhostMetal-Alpha-mac-x64.dmg` (Intel).
2. Open the `.dmg` and drag **GhostMetal Preview.app** into **Applications**.
3. Because the Alpha build is ad-hoc signed (not Apple notarized yet), clear the Gatekeeper quarantine attribute before first launch:
   ```bash
   xattr -cr "/Applications/GhostMetal Preview.app"
   ```
   *(Alternatively, open it once, then click **Open Anyway** under **System Settings -> Privacy & Security**.)*

### Linux (x64)
- **Debian / Ubuntu (`.deb`):**
  ```bash
  sudo apt install ./GhostMetal-Alpha-linux-amd64.deb
  ghostmetal-preview
  ```
- **AppImage:**
  ```bash
  chmod +x GhostMetal-Alpha-linux-x64.AppImage
  ./GhostMetal-Alpha-linux-x64.AppImage
  ```
  If FUSE is not installed on your system, pass `--appimage-extract-and-run`. Linux credential storage requires a running Secret Service daemon (e.g. `gnome-keyring` or `kwallet`).

## Sign In

1. Open GhostMetal and click **GhostMetal - Sign in** at the bottom of the left sidebar.
2. Click **Sign in with browser** to authorize with your [ghostmetal.io](https://ghostmetal.io) account, or paste a `gm1_...` API key directly.
3. Credentials are stored only in your OS encrypted vault (Windows DPAPI, macOS Keychain, or Linux Secret Service). No DeepSeek account is required and upstream telemetry is disabled.

## Verify SHA-256 Checksum

Download `SHA256SUMS.txt` from the same release and compare before running:

```bash
# macOS / Linux
sha256sum -c --ignore-missing SHA256SUMS.txt
```

```powershell
# Windows (PowerShell)
Get-FileHash .\GhostMetal-Alpha-win-x64-setup.exe -Algorithm SHA256
```
