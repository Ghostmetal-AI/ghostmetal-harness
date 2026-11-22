# GhostMetal Harness

**Private AI. On hardware we own.**

[![Latest Release](https://img.shields.io/github/v/release/dentalaart-bit/ghostmetal-harness)](https://github.com/dentalaart-bit/ghostmetal-harness/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Engine: dsh 0.2.2-rc.5](https://img.shields.io/badge/Engine-dsh%200.2.2--rc.5-111111)](upstream.lock.json)
[![Electron 44.9.1](https://img.shields.io/badge/Electron-44.9.1-47848F)](packaging/office-asar-compat.json)

**GhostMetal Harness** is the open-source Desktop application and agentic workspace built for **[GhostMetal](https://ghostmetal.io)** (`api.ghostmetal.io/v1`). Built on top of [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) `0.2.2-rc.5` and extended with **21 first-party plugins**, it turns raw LLM inference into a full local engineering, research, document, and image-creation workbench — with **zero upstream telemetry**, **OS-encrypted secrets**, and **lossless long-context history**.

---

## How GhostMetal Harness Connects to [GhostMetal](https://ghostmetal.io)

[GhostMetal](https://ghostmetal.io) provides private, high-context AI inference running on owned bare-metal hardware — without ad-tech tracking or third-party data brokering. **GhostMetal Harness** is the native client engineered specifically to unlock that stack out of the box:

- **One-key onboarding, no DeepSeek account required:** Paste your GhostMetal API key in the built-in Account panel (`ghostmetal-account`). Keys are stored exclusively in your OS credential vault (Windows DPAPI / macOS Keychain / Linux Secret Service) — never in plaintext.
- **First-class GhostMetal model lineup:** Pre-wired for `https://api.ghostmetal.io/v1` with live automatic catalog sync (`ghostmetal-model-catalog`):
  - **`glm-5.3-long`** — 1,048,576-token context window, 32K output, text + vision, `low` / `medium` / `high` / `max` reasoning
  - **`glm-5.3`** — 262,144-token context window, 16K output, text + vision, `low` / `medium` / `high` reasoning
  - **`qwen-3.8-next`** — 524,288-token context window, 32K output, text + vision, `low` / `medium` / `xhigh` reasoning
  - Plus automatic discovery of newly published GhostMetal text and image models without restarting or losing your active turn.
- **Cache-affinity & direct-route optimization:** `ghostmetal-cache-affinity` and `ghostmetal-network-route` preserve conversation prefix stability across turns and restarts and keep direct low-latency routing to `api.ghostmetal.io`, maximizing KV-cache reuse on long sessions.

---

## Why Use GhostMetal Harness?

Most AI clients force a trade-off between a basic web chat, opaque closed-source desktop wrappers, or fragile CLI scripts that truncate your history and leak telemetry. GhostMetal Harness gives you the full power of an autonomous agent workspace while keeping you in complete control:

| Capability | Typical Web Chat / Stock Wrapper | GhostMetal Harness |
|---|---|---|
| **Telemetry & Analytics** | Product analytics / OTel enabled by default | **Explicitly disabled** (`otel`, `desktop-product-telemetry`, `product-analytics`, `session-log-deepseek`) |
| **Long-Chat History & Images** | Early compaction, silent tool-output & image pruning | **Lossless by default** — late 80% compaction threshold, tool-result pruning & new image offload disabled, lossless replay |
| **API Keys & MCP Secrets** | Plaintext `.env` / JSON config files | **OS-native encryption only** (Windows DPAPI / macOS Keychain / Linux Secret Service) |
| **Multi-Agent Delegation** | Single-threaded chat or ad-hoc prompts | Native `AgentTeam` / `subagents` (`subagent` & `subagent_fork`) + **33 hash-verified specialist roles** |
| **Image Generation & Editing** | Separate apps or silent model fallback | **Unified Auto/Manual picker** shared by chat & presentations; manual choice is authoritative, zero blind paid retries |
| **Documents, Memory & Research** | Manual copy-paste | Built-in **Workbench** (DOCX/XLSX/PPTX/PDF + web reader), local SQLite **Memory**, and isolated Python workers |
| **Extensibility & Local AI** | Hardcoded tools | Owner-only **MCP Connectors** + opt-in **Laya** local System-1 router & **Terraphim** knowledge graph |
| **Supply-Chain & Integrity** | Unverified auto-updates | Pinned Electron `44.9.1`, `DOMPurify 3.4.17`, `0` prod audit vulns, **Ed25519-signed** releases & `SHA256SUMS` |

### Built-In Features (21 First-Party Plugins)

1. **Lossless Long-Context Engine (`ghostmetal-cache-affinity`, `ghostmetal-image-replay`, `ghostmetal-request-policy`, `ghostmetal-latency-telemetry`):**
   - Preserves every user message, attachment, and historical image across restarts.
   - Prevents accidental silent reasoning-effort escalation and distinguishes real cancellations/network drops from clean SSE completion.
2. **Multi-Agent Teams & 33 Verified Specialist Roles (`ghostmetal-specialists`, `skills/PORTABLE-PACK.json`):**
   - Built on `dsh 0.2.2-rc.5` unified `agent-team` and `ctx.subagents` (`subagent` / `subagent_fork`).
   - Ships with **33 SHA-256-verified ECC specialist briefs** (`architect`, `planner`, `code-reviewer`, `security-reviewer`, `tdd-guide`, `build-error-resolver`, `rust-reviewer`, `python-reviewer`, `typescript-reviewer`, `database-reviewer`, `performance-optimizer`, `e2e-runner`, `harness-optimizer`, etc.) and curated engineering skills (`tdd-workflow`, `security-review`, `systematic-debugging`, `verification-before-completion`, `change-impact`, `team-ledger`).
3. **Engineering Assurance & Safe Task Artifacts (`ghostmetal-assurance`, `ghostmetal-quality`):**
   - Native shell/tool guards prevent unsafe bypasses before execution.
   - Hash-chained execution tracing (with automatic secret redaction), task-owned artifact ledger (`artifact_bind` / `stage` / `publish` / `handoff` tied to authoritative `ownerId`), and independently validated lesson memory.
   - Task-scoped quality checks for coding, documents, and presentations.
4. **Integrated Workbench & Persistent Project Memory (`ghostmetal-workbench`, `ghostmetal-memory`):**
   - Sidebar **Workbench** for indexing project documents, extracting PDF/DOCX/XLSX/PPTX text via bundled isolated Python workers (zero system-Python conflicts), and structured web research.
   - Local SQLite **Memory** (`memory.sqlite` in your user profile, never committed to Git) for cross-session project recall.
5. **Unified Image Studio & Next-Prompt Assistance (`ghostmetal-images`, `ghostmetal-next-prompt`):**
   - One image-model selector shared between main chat and presentation generation (`Auto` checks live generation vs. editing capabilities; manual picks are never silently overridden; unknown billed outcomes are never auto-replayed).
   - Fast, non-intrusive next-prompt suggestions powered by `qwen-3.8-next` — inserts into your draft on click without ever auto-submitting.
6. **Owner-Only MCP Connectors & Opt-In Local AI (`ghostmetal-connectors`, `ghostmetal-laya`, Terraphim):**
   - Curated MCP presets (Context7, GitHub read-only, DeepSeek, custom HTTPS & local stdio servers) with explicit command review before launch and OS-encrypted secret storage.
   - **Opt-in Laya** local System-1 advisory classifier/router and **opt-in Terraphim** local knowledge graph — nothing downloads or runs until you explicitly enable it in Settings.
7. **Polished Native UX (`ghostmetal-brand`, `ghostmetal-russian-language`, `ghostmetal-startup-ready`):**
   - Full light/dark native theme parity verified by pixel-level Electron rendering tests, plus complete **English & Russian UI** support.

---

## Downloads & Platform Status (`v0.2.2-rc.5`)

- **Latest release:** [`v0.2.2-rc.5`](https://github.com/dentalaart-bit/ghostmetal-harness/releases/tag/v0.2.2-rc.5)
- **Security policy:** [SECURITY.md](SECURITY.md)

| Platform | Package | Verified Automated Gates | Signing Status |
|---|---|---|---|
| **Windows x64** | `ghostmetal-preview-0.2.2-rc.5-win-x64-unpacked.zip` | All 26 build gates, 5 Electron `44.9.1` UI render suites (2,254 checks), packaged `app.asar` smoke, external Python workers, zero `debug.log`/host-path leaks | `SHA256SUMS` & Git tag signed (Ed25519); no Windows Authenticode CA cert yet |
| **Linux x64** | `ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage` & `.deb` | All 25 build gates in isolated Secret Service/Xvfb session with Chromium sandbox enabled, packaged `app.asar` Office DOCX/XLSX/PPTX → PDF round-trip, external Python workers | `SHA256SUMS` & Git tag signed (Ed25519); `.deb` install & FUSE launch not yet verified |
| **macOS ARM / Intel** | Not published | Build & packaging driver implemented (`packaging/`), awaiting native macOS runner | Not signed / not notarized |

### Quick Start & Signature Verification

1. Download your platform archive together with `SHA256SUMS`, `SHA256SUMS.sig`, and `allowed_signers` from [`v0.2.2-rc.5`](https://github.com/dentalaart-bit/ghostmetal-harness/releases/tag/v0.2.2-rc.5).
2. Verify the Ed25519 signature (`SHA256:K8kp3hOssRwG5b/Flrd5SGqU0YsHwEHBKQXnvqeUAiE`) and SHA-256 hash:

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

3. **Launch:**
   - **Windows x64:** Extract the ZIP into a short directory (e.g. `C:\GMPreview`) and run `GhostMetal Preview\GhostMetal Preview.exe`. See [docs/windows-preview.md](docs/windows-preview.md).
   - **Linux x64:** `chmod +x ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage && ./ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage --appimage-extract-and-run` (requires a running Secret Service and Chromium user namespaces).
4. Open the **GhostMetal Account** button in the sidebar and enter your [GhostMetal](https://ghostmetal.io) API key.

---

## Repository Structure

```text
plugins/     21 GhostMetal plugins (account, assurance, brand, cache-affinity, connectors,
             images, image-replay, latency-telemetry, laya, memory, model-catalog,
             network-route, next-prompt, quality, request-policy, russian-language,
             specialists, startup-ready, workbench, batch-guidance, semantic-process)
patches/     Hash-pinned runtime compatibility overlays & dependency lock for dsh 0.2.2-rc.5
scripts/     Runtime staging/audit/smoke (scripts/runtime/), native Desktop build & UI render
             drivers (scripts/desktop/), Python worker staging, source-policy audit
packaging/   Locked toolchains, source-security overrides, NARB & Office ASAR compatibility pins
skills/      Curated portable skills + SHA-256 manifest (skills/PORTABLE-PACK.json)
agents/      33 hash-verified ECC specialist personas with upstream MIT license
evals/       Controlled Python quality & budget evaluation suites
tests/       Component, runtime, UI render, release-gate, and source-policy test suites
```

---

## Building & Testing From Source

Requires **Node.js >= 24.9.0** (CI pins `24.21.0`) and **Python >= 3.11**. Every test runs offline against isolated temporary profiles and never modifies an installed Desktop app or live user profile:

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

To stage and smoke-test a complete isolated native runtime candidate (zero API keys or paid calls required):

```bash
node scripts/runtime/stage.mjs local-dev
node scripts/runtime/audit.mjs local-dev
node scripts/runtime/security-smoke.mjs local-dev
node scripts/runtime/native-smoke.mjs local-dev --full-gm
```

For full native Desktop packaging instructions (Windows portable ZIP / installer, Linux `AppImage` / `.deb`, macOS `.dmg`) and qualification rules, see [`packaging/README.md`](packaging/README.md) and [`IMPLEMENTATION.md`](IMPLEMENTATION.md).

---

## Privacy, Security & Honest Boundaries

- **Zero user data in Git or releases:** `npm run audit:source` blocks credential literals, private keys, user-state directories, databases, and machine-specific user paths across the entire repository.
- **No silent downgrades or hidden telemetry:** All upstream telemetry plugins stay disabled; optional local AI runtimes (Laya, Terraphim) and MCP servers are strictly opt-in.
- **Honest verification boundaries:** Automated component tests, offline Electron UI render suites, and packaged `app.asar` Host/RPC/Office smoke checks do not substitute for interactive live-key acceptance, `.deb`/FUSE installation tests, Windows installer/rollback tests, macOS native builds, or OS CA code signing / notarization. Exact per-build verification receipts live in each release's `preview-manifest.json` and `linux-preview-manifest.json`.

## License

GhostMetal Harness is open-sourced under the [MIT License](LICENSE). Upstream projects ([`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness), ECC specialist personas/skills, and third-party dependencies) retain their respective copyright notices and licenses.
