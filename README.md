# GhostMetal Harness

**Private AI. On hardware we own.**

[![Latest Release](https://img.shields.io/github/v/release/dentalaart-bit/ghostmetal-harness)](https://github.com/dentalaart-bit/ghostmetal-harness/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Engine: dsh 0.2.2-rc.5](https://img.shields.io/badge/Engine-dsh%200.2.2--rc.5-111111)](upstream.lock.json)
[![Electron 44.9.1](https://img.shields.io/badge/Electron-44.9.1-47848F)](packaging/office-asar-compat.json)

**GhostMetal Harness** is the official open-source Desktop client and agentic workstation built for **[GhostMetal](https://ghostmetal.io)** (`api.ghostmetal.io/v1`).

While it builds on top of the open-source [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness) `0.2.2-rc.5` core, **GhostMetal Harness is far more than a rebrand**: it adds **21 first-party plugins**, **37+ native agent tools**, **14 deep runtime reliability & security patches**, **33 verified specialist roles**, **12 curated engineering & orchestration skills** (including **GVS5H hard-task orchestration** and **Harness² 6-stage blind deliverable select**), **bundled isolated Python document/web workers**, and **native Linux x64 packaging** — turning stock DSH into a hardened, privacy-first local AI workstation.

---

## Built for [GhostMetal](https://ghostmetal.io) — Private AI on Owned Hardware

[GhostMetal](https://ghostmetal.io) runs frontier open-weight text and image models on owned bare-metal infrastructure (`https://api.ghostmetal.io/v1`) without third-party data brokering or ad-tech tracking. **GhostMetal Harness** unlocks that infrastructure natively:

- **One-key onboarding, zero DeepSeek account lock-in:** Enter your GhostMetal API key in the sidebar Account dialog (`ghostmetal-account`). No DeepSeek account is ever required or created; legacy DeepSeek login/account/telemetry modules are disabled.
- **Pre-wired GhostMetal flagship models + live catalog sync (`ghostmetal-model-catalog`):**
  - **`glm-5.3-long`** — **1M context window** (`1,048,576` tokens), 32K output, text + vision, `low` / `medium` / `high` / `max` reasoning
  - **`glm-5.3`** — **262K context window**, 16K output, text + vision, `low` / `medium` / `high` reasoning
  - **`qwen-3.8-next`** — **524K context window**, 32K output, text + vision, `low` / `medium` / `xhigh` reasoning
  - Automatically syncs new GhostMetal text and image models in the background, deferring text-route updates until your current turn finishes.
- **KV-cache affinity & direct-route engineering:** `ghostmetal-cache-affinity` keeps prompt prefixes and lossless image references stable across turns and app restarts, while `ghostmetal-network-route` monitors and prefers direct routing to `api.ghostmetal.io` — built to keep 1M-context sessions fast and economical.

---

## Stock DeepSeek Harness (`dsh`) vs. GhostMetal Harness

| Area | Stock `dsh 0.2.2-rc.5` | GhostMetal Harness |
|---|---|---|
| **Provider & Auth** | DeepSeek account welcome flow + DeepSeek official provider | Direct **[GhostMetal](https://ghostmetal.io)** API key login (`gmAccount` UI), DeepSeek account/welcome bypassed |
| **Telemetry & Analytics** | `otel`, `desktop-product-telemetry`, `product-analytics`, `session-log-deepseek` active on Desktop | **All upstream telemetry & analytics explicitly disabled** |
| **Credential Storage** | Managed credential file + env fallback | **OS-native encryption only** (Windows DPAPI / macOS Keychain / Linux Secret Service), no plaintext fallback |
| **Long Chat & Images** | Early output headroom reservation (65K on small models), `tool-result-pruner` & `image-offload` active | **Lossless history by default:** 80% late compaction, tool-result pruning & new image offload disabled, historical image replay (`ghostmetal-image-replay`) |
| **Billing & Retry Safety** | Can retry uncertain transport failures under retry policies | **Never auto-repeats an uncertain paid request** (`dsh-llm-retry` patch) + `recover_image` to recover already-billed completed images |
| **Crash / Drop Recovery** | Partial replies, drafts, or interrupted inputs can be lost | **14 runtime patches:** recovers interrupted inputs, retains drafts & quotes, renders partial streamed replies, preserves transport error causes, reads session attachments directly in `tool-fs` |
| **Image Generation & Editing** | Not included | **Built-in Image Studio (`ghostmetal-images`):** 5 tools (`generate_image`, `edit_image`, `image_models`, `image_quote`, `recover_image`) + shared Auto/Manual dock picker for chat & presentations |
| **Long-Term Memory** | Session history only | **Local SQLite Memory (`ghostmetal-memory`):** 5 tools (`memory_remember`, `memory_search`, `memory_list`, `memory_forget`, `memory_status`) with automatic extraction via `qwen-3.8-next` |
| **Document & Web Workbench** | Basic web fetch + Office render | **Integrated Workbench (`ghostmetal-workbench`):** 8 tools (`document_extract`, `document_audit`, `web_read_page`, `web_search_local`, `research_verify`, `workspace_index`, `workspace_search`, `workspace_status`) + bundled isolated Python PDF/DOCX/XLSX/PPTX/HTTP workers + sidebar panel |
| **Multi-Agent Specialists & Orchestration** | Generic `subagent` / `agent-team` | **33 SHA-256-verified ECC specialist roles** (`specialist_roles`, `spawn_specialist`) + **12 curated skills** including **`gvs5h-hard-task`** (fresh prose ideation + deterministic test ground truth) and **`deliverable-select`** (6-stage blind critic) |
| **Assurance & Quality Gates** | Basic tool approvals | **12 Assurance tools + 6 Quality tools + Native Shell Guard:** hash-chained secret-redacted traces, `ownerId`-enforced task artifact ledger (`artifact_bind` → `stage` → `publish` → `handoff`), operator-validated `INV`/`DOM` lessons store, presentation/artifact quality audits, anti-bypass `--no-verify` guard |
| **Next-Prompt Suggestions** | Not included | **Context-aware draft suggestions (`ghostmetal-next-prompt`):** one-click draft insertion via fast `qwen-3.8-next` (never auto-submits) |
| **MCP Management** | Manual config editing | **Owner-only MCP Connectors UI (`ghostmetal-connectors`):** curated presets (Context7, GitHub read-only, DeepSeek, custom HTTPS/stdio) with explicit local-command review & OS-vault secrets |
| **Optional Local AI Modules** | Not included | **Opt-in Laya** (`local_route_advice` System-1 classifier/router) & **opt-in Terraphim** local knowledge graph (`workspace_search_secondary`) — zero downloads until enabled |
| **Security & Linux Packaging** | Electron `44.7.0` (`GHSA-jr5w-w6x2-84p9`), bundled `DOMPurify 3.4.16`, Linux ASAR `libreoffice-kit` + `dsh-office-kit` `null`-probe crash, no Linux AppImage/deb driver | **Electron `44.9.1`** + exact-fingerprint NARB, **DOMPurify `3.4.17`**, **`0` prod audit vulns**, strict `ENOENT` ASAR fix for both `libreoffice-kit@0.2.3` & `dsh-office-kit@0.2.2-rc.5`, full **Linux x64 `AppImage` + `.deb`** pipeline, non-destructive Windows uninstaller, **Ed25519-signed** releases |
| **Localization & UX** | Default branding | Native light/dark theme verified at pixel level + full **English & Russian UI** (`ghostmetal-russian-language`) |

---

## Complete Feature Breakdown

### 1. Image Studio & Shared Visual Routing (`ghostmetal-images`)
- **5 native tools:** `generate_image`, `edit_image`, `image_models`, `image_quote`, `recover_image`.
- One persistent **Auto / Manual** image model picker in the composer dock and Settings shared across both chat and presentation generation (`presentation-skill`).
- Live capability checks distinguish generation vs. editing; manual selection is authoritative (explains incompatibility instead of silently substituting), and `recover_image` recovers an already-completed image without billing twice.

### 2. Multi-Agent Teams, 33 Verified Specialist Roles & 12 Curated Skills (`ghostmetal-specialists`, `skills/PORTABLE-PACK.json`)
- Runs natively on `dsh 0.2.2-rc.5` `agent-team` and unified `ctx.subagents` (`subagent` / `subagent_fork`) with strict Lead checks, reserved-name enforcement, and full native tool-guard propagation.
- **33 SHA-256-verified specialist personas** (`architect`, `planner`, `code-reviewer`, `security-reviewer`, `tdd-guide`, `build-error-resolver`, `rust-reviewer`, `rust-build-resolver`, `python-reviewer`, `typescript-reviewer`, `react-reviewer`, `go-reviewer`, `cpp-reviewer`, `database-reviewer`, `performance-optimizer`, `refactor-cleaner`, `e2e-runner`, `harness-optimizer`, and more).
- **12 curated skills:** `gvs5h-hard-task`, `deliverable-select`, `team-ledger`, `ecc-agents`, `tdd-workflow`, `security-review`, `systematic-debugging`, `verification-before-completion`, `change-impact`, `mcp-dependency-review`, `mcp-server-patterns`, and `presentation-skill`.
- **Three-tier execution ladder (GVS5H + Harness² discipline):**
  1. **Fast path:** simple localized requests execute directly in a single turn with zero subagent overhead.
  2. **Hard-task escalation (`gvs5h-hard-task`):** triggered on hard algorithmic/multi-constraint tasks or after 2+ consecutive test/build failures — runs fresh-context **prose-only ideation** before code edits, coordinates shared files through the native `agent-team` board + `ArtifactLedger`, and enforces **deterministic executable tests/audits** as ground truth (failing checks override `done` back to `continue`).
  3. **Blind 6-stage critic (`deliverable-select`) + operator-gated Experience Library:** spawns a fresh-context blind reviewer (without author reasoning) across `DELIVERY` -> `CONFORMANCE` -> `FIDELITY` -> `INTERNAL CONSISTENCY` -> `OPERATIONAL FITNESS` -> `FINISH` for single-deliverable gating or multi-candidate selection, followed by at most one evidence-backed `lessons_propose` (`kind: "INV"` or `"DOM"`) or `lessons_no_entry` per round. Promotion stays strictly operator-gated via `plugins/ghostmetal-assurance/operator.mjs` and verified receipts — never unvalidated auto-self-training.

### 3. Workbench, Document Engine & Persistent Project Memory (`ghostmetal-workbench`, `ghostmetal-memory`)
- **8 Workbench tools:** `document_extract`, `document_audit`, `web_read_page`, `web_search_local`, `research_verify`, `workspace_index`, `workspace_search`, `workspace_status`.
- Ships with an isolated, hash-verified Python worker layer (`runtime/gm-python-workers`) for PDF (`pypdfium2`), DOCX, XLSX, PPTX, and HTTP extraction without relying on system `PATH` Python.
- **5 Memory tools (`ghostmetal-memory`):** `memory_remember`, `memory_search`, `memory_list`, `memory_forget`, `memory_status` backed by a local SQLite database (`memory.sqlite`) stored outside the application payload and excluded from Git.

### 4. Engineering Assurance, Artifact Ledger & Quality Gates (`ghostmetal-assurance`, `ghostmetal-quality`)
- **12 Assurance tools:**
  - Multi-agent atomic file workflow: `artifact_bind`, `artifact_stage`, `artifact_publish`, `artifact_handoff`, `artifact_release`, `artifact_recover`, `artifact_status` — bound to the native `agent-team` task `ownerId` and revision so stale or conflicting edits are rejected before touching workspace files.
  - Independently validated `INV`/`DOM` lessons: `lessons_search` (with optional `kind` filter), `lessons_propose`, `lessons_no_entry`, plus read-only lesson counts in `assurance_status` (no unverified self-promotion).
  - Status & secondary knowledge-graph search: `assurance_status`, `workspace_search_secondary`.
- **Native Shell Guard (`native-guards.mjs`):** Final `ToolGuard` running after ordinary middleware to block unsafe bypasses (such as `git commit --no-verify`) before shell execution.
- **Hash-chained execution trace:** Append-only SHA-256 event chain with automatic secret redaction and private reasoning stripping.
- **6 Quality tools (`ghostmetal-quality`):** `quality_runtime`, `artifact_contract`, `artifact_check`, `presentation_audit`, `presentation_review`, `presentation_accept` — task-scoped checks for documents, decks, and deliverables.

### 5. MCP Connectors, Opt-In Local AI & Productivity (`ghostmetal-connectors`, `ghostmetal-laya`, `ghostmetal-next-prompt`)
- **MCP Connectors:** Curated presets (Context7, GitHub read-only, DeepSeek, custom HTTPS, custom local stdio) with explicit command review, owner-only RPC, and OS credential storage.
- **Opt-In Laya (`local_route_advice`):** Local non-autoregressive System-1 decision/routing engine with first-run card and Settings controls for cache directory and compute device ([`plugins/ghostmetal-laya/README.md`](plugins/ghostmetal-laya/README.md)). Zero weights downloaded until you click Install.
- **Opt-In Terraphim:** Local Rust knowledge-graph search integrated into Settings and `workspace_search_secondary`.
- **Next-Prompt (`ghostmetal-next-prompt`):** Contextual follow-up draft suggestions in the composer dock; inserts on click without auto-sending.

### 6. Core Runtime Reliability & Security Hardening (14 Pinned Overlays)
Every runtime patch in [`patches/runtime-overlay.json`](patches/runtime-overlay.json) is SHA-256 preimage/postimage pinned:
- **Zero silent data loss:** Retains accepted user messages across interrupted turns (`dsh-agent-loop`), preserves ingress request identity (`dsh-api-session-controller`), retains drafts & quoted text across UI transitions (`dsh-client-ui-conversation`), renders partial replies & status nodes (`dsh-client-ui-chat`), and resolves active-session attached files directly (`dsh-tool-fs`).
- **Zero silent billing or image drops:** Never auto-repeats uncertain paid transport outcomes (`dsh-llm-retry`), preserves transport failure causes (`@earendil-works/pi-ai`, `dsh-llm`), rejects over-budget requests instead of silently dropping images (`dsh-llm-pi-ai`), and preserves exact token/cache accounting (`dsh-token-meter`).
- **Hardened Electron & Office ASAR:** Electron `44.9.1` (resolving `GHSA-jr5w-w6x2-84p9`) with exact-fingerprint NARB rebuild, `DOMPurify 3.4.17` in document preview, and strict `ENOENT`-only ASAR probes for both `@deepseek-ai/libreoffice-kit@0.2.3` and `@deepseek-ai/dsh-office-kit@0.2.2-rc.5` so Linux WASM Office conversion works reliably inside packaged `app.asar`.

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
2. Verify the Ed25519 signature (`SHA256:K8kp3hOssRwG5b/Flrd5SGqU0YsHwEHBKQXnvqeUAiE`) and SHA-256 checksum:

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
4. Open the **GhostMetal Account** button in the sidebar and paste your [GhostMetal](https://ghostmetal.io) API key.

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
