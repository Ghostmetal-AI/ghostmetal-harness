# Runtime compatibility overlay

## Embedded dependency security

The published document-preview client contains a bundled DOMPurify copy that
does not appear in npm's installed dependency graph. A separate, hash-guarded
security overlay replaces only that module with the complete official
DOMPurify 3.4.17 ESM distribution. The wrapper isolates its bindings; only the
default export and unavailable source-map directive are adapted. The manifest
records npm SRI, archive/source hashes, advisory identifiers and licenses. A
full `LICENSE.DOMPurify` is also added to the runtime package. This update is
independent of the original local compatibility guard.

The three upstream advisory regressions reproduce against the removed 3.4.16
module and pass against the replacement in jsdom. This is sanitizer behavior
evidence, not a claim that every advisory is exploitable through the app's
default preview configuration. `scripts/runtime/audit.mjs` now checks the exact
embedded output hashes and queries npm's bulk advisory endpoint for the
explicit vendor inventory. Missing, malformed or unavailable audit results
fail the check. Its scope remains explicit: this does not discover every
dependency embedded in every published bundle.

The inspected node-forge dependency belongs to the upstream webserver's
`tests/tls-fixture.ts` through selfsigned; no node-forge runtime module or
embedded implementation was found in candidate-013. Source-workspace security
overrides are maintained separately in `packaging/source-security`.

This directory preserves the exact guarded runtime changes from the previously tested local GhostMetal installation. It is a transition layer for a clean candidate build, not proof that the public upstream TypeScript source is equivalent to the shipped Desktop binary.

## Contents

- `runtime-overlay.json`: exact npm package versions, public tarball URLs, SHA-512 SRI and SHA-256, source-license provenance, guarded file coverage, preimage/postimage hashes, reasons and review status.
- `runtime/**/*.patch.json`: reviewable UTF-8 source edits. Each contains the removed and inserted text, exact UTF-16 offsets and complete before/after SHA-256. There is no fuzzy application. A verified added file has a null preimage and cannot overwrite an existing file.
- `runtime/**/LICENSE*`: upstream license notices. When npm omitted a notice (for example pi-ai), the manifest identifies the separately pinned source-license URL instead of claiming it came from the npm tarball.
- `runtime-package.json`, `runtime-package-lock.json`: an isolated npm runtime project and complete frozen dependency resolution, including platform optional packages.
- `runtime-build.lock.json`: hashes binding that project, full dependency lock and overlay, with the actual tool versions that resolved it.

The captured baseline contains 12 packages and all 16 files listed under `runtime/node_modules/` in the local guard: 14 files differ from their exact npm tarball, and two OpenAI SDK files already match upstream. Coverage is checked exactly. No personal configuration, history, credential or attachment is an overlay input. Captured changes retain the status `CAPTURED_FOR_COMPATIBILITY_REVIEW`: some bundled UI differences reflect the published-package versus Desktop-build discrepancy and still require integration review.

## Commands

For a maintainer deliberately refreshing the baseline, `node scripts/runtime/capture.mjs <installed-root>` reads only the installed guard and named package source files, downloads and verifies their exact npm preimages, checks the guard hashes, applies source-distribution checks, and writes this overlay. A fresh dependency lock must then be explicitly generated with `node scripts/runtime/prepare-lock.mjs`; this performs network dependency resolution in ignored storage with an empty npm user configuration and a bounded environment. It does not change root dependencies or the installed application.

For a fresh candidate:

```
node scripts/runtime/stage.mjs candidate-new
```

The stage must not already exist. It is created only under `.build/runtime/`. The command verifies the committed lock identity and npm SRI, refuses nested unpatched copies, installs with `npm ci --ignore-scripts`, validates all source preimages before editing any, verifies the resulting hashes, and copies only the selected source plugin files. The shared source policy scans the actual selected files. A second complete source inventory detects concurrent edits, additions or deletions; copied bytes are checked again. Symlinks, user-state artifacts, unknown resource types and machine-specific paths are rejected. Root-level test files and test directories are not selected as production plugin resources; they remain covered by the repository source audit.

`--runtime-only` explicitly stages the guarded runtime without plugins and returns `RUNTIME_BASELINE_STAGED`, never a full product receipt. It is useful for diagnosing package bootstrap independently of source-plugin portability failures.

No developer credential, existing `DSH_HOME`, personal npm settings, user profile or plugin database is inherited by npm/CLI subprocesses. Normal OS paths and proxy variables are retained so dependency installation can work. npm lifecycle scripts are disabled. A package needing installation scripts or native rebuilds must receive a separately reviewed build step; the stage does not silently enable them.

The final CLI probe is only `dsh --help` in an empty profile. Its successful receipt explicitly keeps `profileConfigured`, `llmTested`, `desktopPackaged` and `releaseQualified` false. Generate an isolated profile and perform real native plugin/RPC and task tests next. Never point a candidate at an installed profile to make a probe pass. Never publish ignored build storage or an operator's profile.

## Verification performed

On the current Windows x64 host, a fresh registry installation with the frozen 737-entry dependency lock successfully reproduced all 16 guarded file hashes, copied 136 selected plugin source files and ran the DSH CLI help probe. This is runtime staging evidence only. Linux/macOS execution, full plugin mounting, model calls, Desktop packaging and existing-long-chat preservation are separate gates. The source-plugin set may change; each new candidate records its actual inventory rather than relying on these historical counts.

The tests cover Unicode/CRLF/no-final-newline patch fidelity, preimage/postimage tampering, complete guard coverage, refusal to partially patch when another preimage mismatches, absent-file creation, nested unpatched packages, subprocess environment and source copy rejection. Successful tests do not establish semantic equivalence to upstream or qualify new packaging targets.

## Native candidate checks

Run these against a newly staged candidate; none reads an installed profile:

```
node scripts/runtime/audit.mjs candidate-new
node scripts/runtime/security-smoke.mjs candidate-new
node scripts/runtime/native-smoke.mjs candidate-new
```

The dependency audit records the complete npm report plus its SHA-256 and refuses unavailable or nonzero findings. `prepare-lock.mjs` carries the root project's reviewed, exact, range-scoped security overrides into the separate runtime resolution. The captured upstream source preimages and their exact versions remain unchanged. The security smoke uses the actual MCP transport and the ZIP library resolved by the Office dependency: only loopback servers and synthetic ZIP data are involved.

The native smoke starts a real DSH host with explicit base/web bundles and the staged image plugin, calls Typert settings RPC, verifies tools and required services, and checks saved preferences across a host restart. Its test-only fetch boundary replaces the models catalog with a local fixture; it performs no image generation or personal-key request. The profile has fresh HOME, DSH_HOME, temporary and OS application-data directories. It cannot prove Desktop menu rendering, real image quality, account login or real long-chat behavior. Receipts retain those exclusions and never qualify a release.

`scripts/runtime/profile.mjs compose --install-root <candidate> --home <prepared-home> --profile headless --output <composed.json> [--patch <overlay>]` runs the native composition path. The candidate, prepared home, overlay and output must remain inside this repository's ignored `.build` tree without symlink/junction escapes. It verifies runtime source, lock and exact plugin inventory against staging, preserves an input digest list, and emits JSON plus original YAML. Native `!!js` values remain explicit `$expression` objects for a caller's fail-closed policy; this command does not evaluate arbitrary expressions or certify a prepared profile as safe.

The manual `native-runtime.yml` workflow repeats these checks on native Windows, Linux and both macOS architectures. Its results are runtime qualification only; package production, installer behavior, signing and full user-workflow gates remain separate.

The subsequent Windows candidate with the 679-entry security-updated lock passed the native RPC and restart checks above, preserved all 16 guarded runtime hashes, and staged 137 plugin files. Its npm production audit reported zero known vulnerabilities. The ZIP64/MCP regression probes passed. The native run caught and led to fixes for the image plugin's Cordis injection declaration and invalid default parameters in its Typert remote methods. This evidence does not extend to Desktop UI or other operating systems until their native jobs run.

## Full profile and historical replay

`node scripts/runtime/native-smoke.mjs candidate-new --full-gm` constructs an explicit source-owned GM profile, including the curated skills/personas, teams, account, workbench, memory, quality registrations and other GM plugins. It never imports an installed profile. The separate `gm-profile.mjs` receipt lists missing prerequisites: a mounted quality tool is not a provisioned or qualified Office renderer. Native Python/Office tools, Terraphim binaries, portable hook configuration and live provider login remain separate gates. The duplicate semantic-process wrapper is disabled in this candidate because Workbench already owns that process; this is not a claim of full production parity.

The profile preserves the inspected compaction policy values and leaves the automatic image-offload executor disabled. `ghostmetal-image-replay` registers only the official interpreter for already recorded `image/offload` events. It installs no request-error handler and cannot initiate a new offload. The full-profile smoke exercises this through the actual native SessionStore before and after host restart, rather than supplying an interpreter directly to a standalone Session.

An optional `--replay <copied-session.v4.jsonl.zstd>` argument reads only a fixture inside ignored `.private` or `.build` storage whose SHA-256 is bound by its sibling `fixture-manifest.json`. It copies the frozen input again, drains every zstd frame, restores it through the host SessionStore without announcing or resuming the session, and requires exact historical event-prefix and file-hash preservation. The receipt explicitly says this is read-only replay, not a model turn. Attachment-byte preservation needs a separate inventory comparison; this probe does not load the referenced attachments.

On Windows, candidate-007 passed this native replay and restart check with 3,667 stored events in 1,969 physical frames, including 44 historic image-offload decisions. Its synthetic full-profile smoke also passed. These results do not qualify Desktop rendering, latency, actual model execution, account login or release packages. The CI full-profile step uses synthetic history only and must pass independently on every target.
