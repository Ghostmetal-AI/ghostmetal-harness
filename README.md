# GhostMetal Harness

**Private AI. On hardware we own.**

GhostMetal Harness is an open-source Desktop and agent runtime harness built on top of [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) (`0.2.2-rc.5`) and Electron `44.9.1`. It provides a privacy-first local workspace with OS-encrypted credentials, multi-model routing, lossless chat history, unified subagent/team delegation, curated skills and specialist roles, optional local advisory/knowledge modules, and reproducible qualification gates.

- **Latest release:** [`v0.2.2-rc.5`](https://github.com/dentalaart-bit/ghostmetal-harness/releases/tag/v0.2.2-rc.5) (Windows x64 portable ZIP, Linux x64 `AppImage` & `.deb`)
- **License:** [MIT](LICENSE) (with retained upstream notices)
- **Security & signature verification:** [SECURITY.md](SECURITY.md)

---

## Downloads & Platform Status (`v0.2.2-rc.5`)

| Platform | Package | Build & Smoke Status | Signing Status |
|---|---|---|---|
| **Windows x64** | `ghostmetal-preview-0.2.2-rc.5-win-x64-unpacked.zip` | All 26 build gates, 5 Electron `44.9.1` UI render suites, packaged `app.asar` smoke, external Python workers passed | `SHA256SUMS` & Git tag signed (Ed25519); no Windows Authenticode CA cert yet |
| **Linux x64** | `ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage` & `.deb` | All 25 build gates in isolated Secret Service/Xvfb session with Chromium sandbox enabled, packaged `app.asar` Office DOCX/XLSX/PPTX → PDF round-trip, external Python workers passed | `SHA256SUMS` & Git tag signed (Ed25519); `.deb` install & FUSE launch not yet verified |
| **macOS ARM / Intel** | Not published | Packaging pipeline implemented (`packaging/`), awaiting native macOS runner | Not signed / not notarized |

### Quick Start & Integrity Verification

1. Download the package for your platform together with `SHA256SUMS`, `SHA256SUMS.sig`, and `allowed_signers` from the [`v0.2.2-rc.5` release](https://github.com/dentalaart-bit/ghostmetal-harness/releases/tag/v0.2.2-rc.5).
2. Verify the Ed25519 release signature (`SHA256:K8kp3hOssRwG5b/Flrd5SGqU0YsHwEHBKQXnvqeUAiE`) and archive checksum:

```bash
# Linux / macOS
ssh-keygen -Y verify -f allowed_signers -I 278373753+dentalaart-bit@users.noreply.github.com -n file -s SHA256SUMS.sig < SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS
```

```powershell
# Windows (PowerShell)
cmd /c "ssh-keygen -Y verify -f allowed_signers -I 278373753+dentalaart-bit@users.noreply.github.com -n file -s SHA256SUMS.sig < SHA256SUMS"
Get-FileHash .\ghostmetal-preview-0.2.2-rc.5-win-x64-unpacked.zip -Algorithm SHA256
```

3. **Run:**
   - **Windows x64:** Extract the ZIP to a short path (e.g. `C:\GMPreview`) and launch `GhostMetal Preview\GhostMetal Preview.exe`. See [docs/windows-preview.md](docs/windows-preview.md) for details.
   - **Linux x64:** `chmod +x ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage && ./ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage --appimage-extract-and-run` (requires a running Secret Service and Chromium user namespaces).
4. Open the GhostMetal account control in the workspace and enter your GhostMetal API key. No DeepSeek account is required.

---

## Key Capabilities

- **Pinned Engine & Security Hardening:** Built on `deepseek-harness` `0.2.2-rc.5` (`9c2670d3`), Electron `44.9.1` with exact-fingerprint NARB qualification, `@deepseek-ai/libreoffice-kit@0.2.3` + `@deepseek-ai/dsh-office-kit@0.2.2-rc.5` strict Electron ASAR compatibility, embedded `DOMPurify 3.4.17`, and `0` production audit vulnerabilities.
- **Privacy & Lossless History by Default:** Upstream OpenTelemetry, Desktop product telemetry, and client product analytics are explicitly disabled. Chat messages, attachments, and compaction settings are preserved without early compaction or silent history/image truncation.
- **OS-Native Credential Storage:** API keys and connector secrets are stored via Windows DPAPI or native macOS/Linux OS keyrings with zero plaintext fallback.
- **Unified Model Catalog & Image Routing:** Automatic metadata refresh with cached startup and idle-deferred route updates. One shared image-model preference across chat and presentation generation (`Auto` by default; explicit manual selection is authoritative, and unknown billed outcomes are never auto-replayed).
- **Unified Team / Subagent Delegation & Specialist Roles:** Uses native `agent-team` and `ctx.subagents` (`subagent` / `subagent_fork`) with task-board `ownerId` enforcement, plus 33 hash-verified ECC specialist role briefs and curated skills in [`skills/PORTABLE-PACK.json`](skills/PORTABLE-PACK.json).
- **Owner-Only MCP & Optional Local Modules:** Explicit approval for local MCP stdio commands, optional opt-in Laya advisory routing ([`plugins/ghostmetal-laya/README.md`](plugins/ghostmetal-laya/README.md)), optional Terraphim local knowledge graph, and bundled Python document/PDF/HTTP workers. Nothing downloads or starts without user action.

---

## Repository Layout

- `plugins/` — GhostMetal plugins (account, assurance, brand, cache-affinity, connectors, images, image-replay, latency-telemetry, laya, memory, model-catalog, network-route, next-prompt, quality, request-policy, russian-language, specialists, startup-ready, workbench).
- `patches/` — Hash-pinned runtime compatibility overlays (`runtime-overlay.json`, `runtime-package.json`, `runtime-build.lock.json`) and backport notes (`UPSTREAM-BACKPORTS.md`).
- `scripts/` — Runtime staging/audit/smoke drivers (`scripts/runtime/`), native Desktop build & qualification drivers (`scripts/desktop/`), Python worker staging (`scripts/python-workers/`), and source-policy scanner (`scripts/audit-source.mjs`).
- `packaging/` — Locked build toolchains, source-security overrides, NARB & Office ASAR compatibility pins, and packaging tests (`packaging/README.md`).
- `skills/` & `agents/` — Curated portable skills and 33 specialist personas with SHA-256 provenance (`skills/PORTABLE-PACK.json`).
- `evals/` & `tests/` — Component, runtime, UI render, release-gate, and Python evaluation tests.

---

## Development & Verification

Requires **Node.js >= 24.9.0** (CI pins `24.21.0`) and **Python >= 3.11**. All source checks run offline against temporary synthetic profiles without touching any installed app or live user profile:

```bash
npm ci --ignore-scripts
npm test
npm run test:release
node --test packaging/*.test.mjs
npm run audit:source

python -B -m unittest discover -s evals/quality/tests -p "test_*.py"
python -B -m unittest discover -s plugins/ghostmetal-assurance/tests -p "test_*.py"
python -B -m unittest discover -s evals/control/tests -p "test_*.py"
python -B -m unittest discover -s packaging -p "test_*.py"
python -B -m unittest discover -s plugins/ghostmetal-laya/tests -p "test_*.py"
python -B -m unittest discover -s plugins/ghostmetal-workbench/tests -p "test_*.py"
```

To stage and smoke-test a full isolated native runtime candidate (no API key or paid calls required):

```bash
node scripts/runtime/stage.mjs local-dev
node scripts/runtime/audit.mjs local-dev
node scripts/runtime/security-smoke.mjs local-dev
node scripts/runtime/native-smoke.mjs local-dev --full-gm
```

For native Desktop packaging instructions and qualification evidence rules, see [`packaging/README.md`](packaging/README.md) and [`IMPLEMENTATION.md`](IMPLEMENTATION.md).

---

## Data Safety & Honest Scope

- This repository must never contain user chat history, attachments, memory databases, API keys, private signing keys, local logs, or machine-specific user paths (`npm run audit:source` enforces this on every file).
- Component tests, offline Electron UI render suites, and packaged `app.asar` Host/RPC smoke checks are distinct evidence levels and do not substitute for interactive live-key acceptance, `.deb`/FUSE installation tests, Windows installer/rollback tests, macOS builds, or CA code signing / notarization.
- See [`docs/release-audit-2026-11-12.md`](docs/release-audit-2026-11-12.md) and the per-release `preview-manifest.json` / `linux-preview-manifest.json` assets for exact verification scopes.

## License

GhostMetal Harness is released under the [MIT License](LICENSE). Upstream projects (`deepseek-ai/deepseek-harness`, ECC personas/skills, and third-party dependencies) retain their respective copyright notices and licenses.
