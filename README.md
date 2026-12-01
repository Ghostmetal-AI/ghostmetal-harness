<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.png">
  <img alt="GhostMetal Desktop Harness - Private AI on our own hardware." src="docs/assets/readme-banner-dark.png" width="100%">
</picture>

<p align="center">
  <a href="https://github.com/Ghostmetal-AI/ghostmetal-harness/releases"><img alt="Alpha Releases" src="https://img.shields.io/github/v/release/Ghostmetal-AI/ghostmetal-harness?include_prereleases&label=Alpha&style=flat-square&color=29ADEF&labelColor=151515"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-ECEAE4?style=flat-square&labelColor=151515"></a>
  <a href="upstream.lock.json"><img alt="Engine: dsh 0.2.2-rc.5" src="https://img.shields.io/badge/Engine-dsh%200.2.2--rc.5-A3A3A3?style=flat-square&labelColor=151515"></a>
  <a href="packaging/office-asar-compat.json"><img alt="Electron 44.9.1" src="https://img.shields.io/badge/Electron-44.9.1-A3A3A3?style=flat-square&labelColor=151515"></a>
  <a href="https://ghostmetal.io"><img alt="ghostmetal.io" src="https://img.shields.io/badge/ghostmetal.io-29ADEF?style=flat-square&labelColor=151515"></a>
</p>

**GhostMetal Harness** is the open-source Desktop client and local agent workspace for **[GhostMetal](https://ghostmetal.io)** (`api.ghostmetal.io/v1`). Built on [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) `0.2.2-rc.5` and Electron `44.9.1`, it strips upstream telemetry and DeepSeek account lock-in and adds 21 first-party GhostMetal plugins, 14 SHA-256-pinned runtime reliability patches, bundled isolated document workers, and native installers for Windows, macOS, and Linux.

---

## Download (Alpha)

Installers, `SHA256SUMS.txt`, and `release-manifest.json` are published on [GitHub Releases](https://github.com/Ghostmetal-AI/ghostmetal-harness/releases). See [docs/alpha-install.md](docs/alpha-install.md) for checksum verification and first-launch steps (Windows SmartScreen and macOS Gatekeeper).

| Platform | Installer | Signing |
|---|---|---|
| **Windows x64** | `GhostMetal-Alpha-win-x64-setup.exe` (per-user NSIS) | Unsigned Alpha (`SHA256SUMS.txt`) |
| **macOS Apple Silicon** | `GhostMetal-Alpha-mac-arm64.dmg` | Ad-hoc signed Alpha (not notarized) |
| **macOS Intel** | `GhostMetal-Alpha-mac-x64.dmg` | Ad-hoc signed Alpha (not notarized) |
| **Linux x64** | `GhostMetal-Alpha-linux-x64.AppImage` & `GhostMetal-Alpha-linux-amd64.deb` | Unsigned Alpha (`SHA256SUMS.txt`) |

### First launch

1. Download the installer for your OS and verify its SHA-256 hash against `SHA256SUMS.txt`.
2. Install and open **GhostMetal** (follow [docs/alpha-install.md](docs/alpha-install.md) for unsigned-build prompts).
3. Click **GhostMetal - Sign in** in the sidebar and choose **Sign in with browser** (`ghostmetal.io/link`) or paste a `gm1_...` [GhostMetal](https://ghostmetal.io) API key.

---

## Models

Pre-configured for `https://api.ghostmetal.io/v1` with automatic background catalog sync (`ghostmetal-model-catalog`) as new text and image models go live:

| Model | Context | Max Output | Input | Reasoning |
|---|---|---|---|---|
| `glm-5.3-long` | 1M (`1,048,576`) | 32K | Text, Image | `low` / `medium` / `high` / `max` |
| `glm-5.3` | 262K (`262,144`) | 16K | Text, Image | `low` / `medium` / `high` |
| `qwen-3.8-next` | 524K (`524,288`) | 32K | Text, Image | `low` / `medium` / `xhigh` |

---

## What GhostMetal adds on top of `dsh`

- **Private auth & zero telemetry:** Browser sign-in or `gm1_...` API key stored exclusively in OS-native vaults (Windows DPAPI, macOS Keychain, Linux Secret Service - no plaintext fallback). Upstream DeepSeek account flows and telemetry modules are disabled.
- **Image Studio (`ghostmetal-images`):** Generate, edit, quote, and recover images directly in chat, with a single-click composer tray picker (`Auto` or explicit image model).
- **Documents, Web & Workspace (`ghostmetal-workbench`):** PDF, DOCX, XLSX, and PPTX extraction via a bundled isolated Python worker layer, local workspace indexing/search, and web page reading.
- **Memory & Follow-ups (`ghostmetal-memory`, `ghostmetal-next-prompt`):** Local SQLite project memory stored outside the app bundle, plus optional one-click follow-up draft suggestions (never auto-sent).
- **MCP Connectors (`ghostmetal-connectors`):** Remote HTTPS and local stdio MCP servers with explicit local-command review and OS-vault secret storage.
- **Reliability & Billing Safety ([`patches/runtime-overlay.json`](patches/runtime-overlay.json)):** 14 SHA-256-pinned runtime overlays - late 80% compaction with lossless image replay, no automatic retries on uncertain paid transport errors, crash/drop recovery for drafts and partial streams, `DOMPurify 3.4.17`, and Linux `app.asar` Office compatibility.
- **Specialist Roles & Opt-In Local Modules (`ghostmetal-specialists`, `ghostmetal-assurance`, `ghostmetal-laya`):** 33 SHA-256-verified specialist roles, task artifact ledger and shell guards, plus strictly opt-in local modules (Laya routing and Terraphim knowledge-graph search - nothing downloads until enabled).
- **Theme & Languages (`ghostmetal-brand`, `ghostmetal-russian-language`):** Obsidian Matte (dark) and Bone Matte (light) themes with English and Russian UI.

---

## Development & Local Checks

Requires **Node.js >= 24.9.0** (CI pins `24.21.0`) and **Python >= 3.11**. All tests run offline against isolated temp directories and never touch an installed Desktop app or live user profile.

```bash
npm ci --ignore-scripts
npm run check:ci
```

`npm run check:ci` runs the full pre-push verification locally: lockfile `npm ci --dry-run` checks across root and packaging toolchains, `npm test`, `npm run test:release`, `packaging/*.test.mjs`, all Python unit test suites, and `npm run audit:source`.

For native runtime staging, installer packaging, and security details:

- [docs/alpha-install.md](docs/alpha-install.md) - installation, SHA-256 verification, and OS first-launch notes
- [docs/code-signing-policy.md](docs/code-signing-policy.md) - code signing policy, SignPath Foundation readiness, and build provenance
- [packaging/README.md](packaging/README.md) - native Windows, macOS, and Linux packaging pipeline
- [SECURITY.md](SECURITY.md) - threat model, signing status, and vulnerability reporting

## License

MIT - see [LICENSE](LICENSE). Upstream projects ([`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness) and third-party dependencies) retain their original licenses.
