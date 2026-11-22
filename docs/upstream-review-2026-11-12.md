# Upstream review for the release candidate

Checked against the official repositories on 2026-11-11 UTC. This is a bounded review of changes relevant to message durability, transport, cache latency and packaging, not a claim that every upstream change was audited.

## DSH

The newer [0.2.2-rc.2 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.2) points to `ddac96760b6edf8fa0fe17cbdcf0b512f4c12b2c`. The reviewed master snapshot was `e8f7b93a344964de3dca1ace9e72b6e4d6de87cb`. The pinned rc.1 to rc.2 comparison contained 1,568 reachable commits. Team, session and prompt-context APIs changed, so replacing the runtime wholesale would require a separate migration qualification.

Three compatible fixes were adapted into our exact-hash runtime overlay:

- [Prompt receipt deduplication](https://github.com/deepseek-ai/deepseek-harness/commit/8706daa6794dd67733b6ae8f1ed9097cc8b70231): isolate inherited parent receipts, avoid repeated full-history scans, and acknowledge an already accepted request only after durable flushing succeeds.
- [Conversation recovery](https://github.com/deepseek-ai/deepseek-harness/commit/d27dc2753865bc7dce403f61b64fa1852c683c1d): rebuild a failed incremental view so a rendering failure does not permanently hide later answers.
- [Leading HTTP status](https://github.com/deepseek-ai/deepseek-harness/commit/d1711894c844128bbced3d3482ccdee761f71a0d): a gateway HTTP 500 quoting an upstream 401 must not be reported as an authentication failure.

Details and regression-test boundaries are in [UPSTREAM-BACKPORTS.md](../patches/UPSTREAM-BACKPORTS.md). Session format, complete history, attachments, compaction thresholds and automatic replay policy are unchanged. These fixes do not establish elimination of all connection resets.

A later native Linux package check exposed an additional Office compatibility defect, not a missing-file packaging problem. [Electron 44.9.1's ASAR wrapper](https://github.com/electron/electron/blob/v44.9.1/lib/node/asar-fs-wrapper.ts#L380) can return `null` for missing entries and invalid archives when `lstatSync` suppresses errors; LibreOfficeKit's optional-engine probe compares only against `undefined`. The [reviewed Kit source](https://github.com/deepseek-ai/dsh-libreoffice-kit/blob/b19bb73c74ed893b8a5d1716d32df32a113ed31b/packages/entry/src/engine.ts) and both compiled entrypoints in the [published 0.2.3 package](https://registry.npmjs.org/@deepseek-ai/libreoffice-kit/-/libreoffice-kit-0.2.3.tgz) retain that behavior. The tarball's full SHA-512 was checked against its registry metadata. DSH rc.2/master's Office upgrade therefore does not remove this specific cause. The GM adaptation uses strict `lstatSync`, treats only `ENOENT` as absence and keeps corruption/access failures visible; exact module hashes and actual Electron regression gates bind the change. This is a separate carrier adaptation, not a wholesale Office API migration.

## OpenCode

The latest reviewed stable version was [v2.2.7](https://github.com/anomalyco/opencode/releases/tag/v2.2.7), commit `fedc6f208aa2bd54c1019227214568083f6380ad`. The dev snapshot was `144438a9dac496d8720d8b2181d34e90d1c55ad9`.

Relevant methods for further qualification:

- [Persist a semantic first-token event](https://github.com/anomalyco/opencode/commit/99f2bea6dfd77bda4bdc8150cca71cb93ee32194), separating response headers and heartbeat activity from useful output.
- [Preserve partial output on error](https://github.com/anomalyco/opencode/commit/2d96b0f69fc1bdeedc55d500f2c41ae94db3a29c).
- [Expose attachment persistence failures](https://github.com/anomalyco/opencode/commit/4b60235a518a0157f282e6fc671b1561e3e04175).
- [Restore plugin operation after a failed update handoff](https://github.com/anomalyco/opencode/commit/4a6067d85c54dccb4568f9a8a15f95006ce86825).
- [Make platform assets available before promoting the release entry point](https://github.com/anomalyco/opencode/commit/8f0bf22d69a7f6f98ea1a7a9196b1d5a3e449c0c).

These are reviewed candidates, not newly imported OpenCode implementations. Its Bun/Effect/Solid runtime differs from this Node/Cordis/React application.

OpenCode's optional cache warming makes extra paid requests and depends on cache lifetime. GhostMetal's server-side cache lifetime and routing affinity have not been established. Automatic warming is therefore not enabled. No ready-made fix for GhostMetal cold-context delay was identified in either reviewed upstream.

## GVS5H

The reviewed HEAD is [`40ec3d29a809e0c0a64a4f360fae3085d8f2464f`](https://github.com/slee-persis/GVS5H/commit/40ec3d29a809e0c0a64a4f360fae3085d8f2464f), dated November 5. The repository has no published tags or releases. Its five latest commits modify README, branding assets and the paper, not runtime code. GM uses an adapted team-ledger protocol and does not vendor the upstream implementation; no historical GVS5H source pin is recorded, so an exact since-pin delta is unavailable.

The older [opt-in checkpoint implementation](https://github.com/slee-persis/GVS5H/commit/b185daf3aece7774bb9fb06e713a9c6b330fef4e) flushes and fsyncs per-problem results, but reuses them by question ID without binding model, harness or changed task content. Keep GM's stronger input/output identity rather than copying that cache contract. No critical new runtime backport was identified in the latest changes.

## Harness2

The reviewed HEAD is [`6868817518876de8fd170c6a8354daca273b6191`](https://github.com/google-research/harness2/commit/6868817518876de8fd170c6a8354daca273b6191), dated November 2: 21 reachable commits, no tags or releases. The earlier three-commit description is outdated. Relevant inspected fixes bind [rollout reuse to task inputs](https://github.com/google-research/harness2/commit/0a40ff88e5c107536695c12c7b52e7461df259c7), keep [incomplete grades unscored](https://github.com/google-research/harness2/commit/1f8e95e53c169032039e41b724570f65b4232db8), distinguish [new selections from cached grades](https://github.com/google-research/harness2/commit/14fefe7fd33a69c6db975a92f62eec91c6fcf36c), and [remove unrelated credentials from subprocess environments](https://github.com/google-research/harness2/commit/742d48f3cf7c7e0c6b393f2c15b866d4395f5605).

These principles are represented in GM's eval identity, explicit unknown/failed statuses and role-specific environment allowlists. GM rejects legacy receipts with missing identity; the upstream compatibility path still permits some such records. Keep the stricter GM contract. The upstream executor is not shipped, and this review neither enables autonomous self-training nor establishes improved model quality.

## ECC

The canonical repository is now `affaan-m/ECC`. Reviewed HEAD [`d2ef2680594f9a17526a6e1a2e18b3d242c5d17b`](https://github.com/affaan-m/ECC/commit/d2ef2680594f9a17526a6e1a2e18b3d242c5d17b) is 396 reachable commits ahead of GM's `b92f181b3b748d1abbc2afd94af6aa7d8c8fca29` pin. All four commit pages and both complete Git trees were compared. Of the 33 imported roles and five imported ECC skills, 37 source files are unchanged. The only changed role is TypeScript reviewer: a [reference paragraph now points to a new typescript-patterns skill](https://github.com/affaan-m/ECC/commit/f29e33271bc257df341bc168b6dbe9f4b76fe7be), which GM does not currently ship. This is an optional curated expansion, not an urgent correctness fix.

The latest published [v2.2.3 release](https://github.com/affaan-m/ECC/releases/tag/v2.2.3), commit `c05b2d6614f62f6db0047669aa4eefb223d478f9`, predates GM's source pin. Do not downgrade to it as an update. Recent ECC hook, installer and context changes concern code outside the imported roles/skills; GM's legacy hook templates remain inactive in the portable profile. No wholesale import or early compaction is enabled.

## Laya

The [0.4.31 release](https://github.com/NandhaKishorM/laya/releases/tag/v0.4.31), commit `3a38cbe83f6ef556f3125fb0065fdc5a55d05792`, is newer than the pinned 0.4.30. The [tag comparison](https://github.com/NandhaKishorM/laya/compare/v0.4.30...v0.4.31) contains 14 commits and 20 changed files. Changes concern Vega calibration/cached prediction hooks, LangChain policy and TypeScript diagnostics. Our worker calls the Python `Agent.predict` path with an explicitly verified checkpoint and eager backend; it does not use those integrations. These release notes do not establish a performance fix for our worker or the remote GLM service. Keep the qualified dependency pin until a separate worker migration is measured.

The model repository now reports revision `1720e3e3357cfe1e281542e223f8273b0890ca34`. Comparing its complete tree with the pinned `e4e9ddf21a7b1903b7acffd8814ad4307bf63a67` found an added root config file; all five assets used by this worker retain their blob/LFS identities, including the weights and tokenizer. This is not a new set of weights that needs downloading. Source: [model revision tree](https://huggingface.co/convaiinnovations/laya-multilingual/tree/1720e3e3357cfe1e281542e223f8273b0890ca34).

## Terraphim

The [clients 1.21.22 release](https://github.com/terraphim/terraphim-clients/releases/tag/v1.21.22), built from `88a09d8b11e4eab550c6f7410f86faee7cc41ecc`, adds an explicit agent data store and fixes single-file search and inherited transaction locks. Its 18 published assets contain Linux/macOS archives and checksums, but no Windows binary. The current upstream HEAD `82e7c5c47017018347de86827aaa85a2682e20f6` includes further MCP release-build fixes; a source commit is not evidence of a published, qualified binary.

The GM adapter remains pinned to 1.21.14. It searches an isolated projection directory with explicit local thesaurus, `--search-only`, stripped credentials and source-hash verification; it does not use the new shared agent/MCP writer store or pass an individual source file directly as the native haystack. Importing shared learning would introduce another write authority and needs its own migration and rollback checks. No personal session import or automatic lesson activation is enabled by this review. The compare API returned 73 commits but capped its changed-file listing at 300; this is a targeted integration review, not an exhaustive code audit of that release.

## Distribution boundaries

The release candidate uses an independent preview identity and profile. Upstream update feeds remain disabled; an upstream release must not overwrite the GM overlays silently. Build output is checked for generated Python bytecode carrying build-machine paths. Personal profiles, credentials, histories, attachments and learned personal notes are excluded from source and release assets.

Successful source tests, provider probes and Windows preview checks are separate evidence. They do not qualify macOS/Linux packages, signatures, an installer, or an untested upgrade path.
