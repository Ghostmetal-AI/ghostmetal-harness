# GhostMetal release foundation

This directory does not contain a completed installer or a successful desktop qualification receipt. Component CI tests source modules; it does not prove a desktop build, native credential storage, document rendering, image calls, installed upgrades, or preservation of a real long chat.

## Source identity

`upstream.lock.json` pins the public DSH 0.2.2-rc.5 source commit, full source archive byte count and SHA-256. Run `node scripts/upstream/fetch.mjs` to obtain and verify it, or add `--verify-only` for an offline recheck. Downloading never installs dependencies, extracts files, executes upstream code, or writes a user profile. The archive stays under ignored `.build/upstream`.

The existing customized Desktop reports a different upstream commit that was not available from the public GitHub repository when checked. Preserve that discrepancy. A public-source rebuild requires compatibility qualification against the installed baseline. The inherited upstream `dshBuildDirty: false` value does not describe our modified ASAR. New GM builds need their own source and patch identity.

## Native preview build

The build uses Node 24.21.0 in CI, pnpm 11.28.5, the verified source archive, guarded source-file patches, `source-security` replacement locks and the upstream primary-runtime lock. Upstream requires Node >=24.9.0. It builds the real Electron shell and its private DesktopHost, then replaces the public runtime with the exact npm closure and reviewed overlays used by GM qualification. `gm/provenance.json` records both identities. Do not call this source parity with the older installed Desktop.

Run on the matching native operating system and architecture:

```
npm --prefix packaging/toolchain ci --ignore-scripts --no-audit --no-fund
npm --prefix packaging/narb-toolchain ci --ignore-scripts --no-audit --no-fund
npm --prefix packaging/electron-candidate ci --no-audit --no-fund
node --test packaging/desktop.test.mjs
node scripts/desktop/build.mjs win-x64 unique-build-id
# Alternatives: linux-x64, mac-arm64, mac-x64. --compile-only stops before packaging.
```

The private `desktop-preview.yml` workflow dispatches the same driver across four native runners. Source extraction and compilation use a fresh short temporary directory; receipts, logs and completed artifacts go to `.build/desktop/<id>`. It does not publish or sign. Preview identity, protocol and profile are independent of installed DSH/GM; never point `GM_PREVIEW_HOME` at a user's existing home for a clean-profile test.

### Windows: Electron and integrity labels

The Windows NARB qualification stages the pinned Electron distribution into the build's fresh temporary tree by creating new files and checking every file's SHA-256 against its source. This avoids inheriting a low integrity label from the checkout while leaving Chromium's sandbox and all native checks enabled. The temporary directory must itself permit a normal medium-integrity executable; the build fails if the real Electron tests cannot run. Do not replace this staging with a symlink, hardlink, or a copy operation that retains the source security label.

On a Windows 11 26H2 machine with a low-integrity checkout, Electron 44.9.1 exited immediately with `0x80000003`, including for `--version`. A debugger and the matching official Electron symbols identified `sandbox::policy::Sandbox::Initialize`: `CreateAlternateDesktop` returned `SBOX_ERROR_CANNOT_CREATE_WINSTATION` (12), after `CreateWindowStationW` returned `ERROR_ACCESS_DENIED` (5). The Electron process had low integrity. A byte-identical distribution created as new files under the normal temporary directory started with the sandbox enabled, and both real Electron NARB product tests subsequently passed. The failure occurred before application JavaScript; it does not establish that every similar breakpoint has this cause. Merely moving a build or changing filesystem ACLs is not an equivalent diagnosis, and `--no-sandbox` is not a build or product fix.

The GM driver patches the pinned source target declarations and platform handling and supplies its own Linux packaging dispatch. Linux targets AppImage and deb; Windows targets an exe installer; macOS targets dmg. These are implemented paths awaiting successful per-target receipts, not proof that all packages install or run.

Before compilation, all four generated configurations are checked against the installed electron-builder schema and real ASAR file matchers. The Debian package identity is set with `deb.packageName`; `linux.packageName` is invalid and is retained only as a rejection fixture.

For a Windows directory preview, append `--unpacked-only`. This uses `electron-builder --dir`, omits only the unused NSIS resource compiler, and retains the compiled-client, native payload, ASAR, authenticated settings and external-worker gates. After those pass, it creates a ZIP with a verified per-file inventory. The result is an unpacked application, not an installer. An explicit `--reuse-narb <absolute-directory>` may reuse only the exact Windows CI qualification pinned in `narb-preview-reuse.json`; every pinned receipt/log and both native binaries are verified, and Node plus real Electron tests run again locally. The original compiler/profile rejection tests remain identified as prior CI evidence. Installer builds always rebuild NARB normally.

`targets.json` distinguishes implementation from `releaseQualified`. Native architecture is asserted before work starts. All four targets remain unqualified. No artifact may be described as successful from a matrix entry or a compile-only result.

The shell enters the existing workspace without a DeepSeek login. The existing GM account UI owns key login; native credential metadata remains truthful. Fresh-profile tests exercise GM account, Laya, Terraphim and MCP settings over authenticated HTTP RPC, absent credentials, disabled legacy providers and the real frontend in both prepared runtime and packaged ASAR. Laya and Terraphim must remain uninstalled and MCP connections empty in a fresh profile. Upstream payload, CLI, Office and Host smoke remain separate. Neither smoke substitutes for interactive GUI, paid model calls, native secure-store acceptance or update/rollback testing.

The Desktop composition retains two exact upstream `node-pty` adaptations: Windows ConPTY worker disposal after silent process exit, and the packaged Unix spawn-helper resolver. `desktop-carrier-patches.json` pins the source patch and both npm/source file hashes; all preimages are checked before copying and the patch provenance is shipped. These carrier-specific files deliberately differ from the standalone npm candidate. The unchanged native payload smoke must drain its event loop naturally; forcing exit is not acceptance.

The offline theme renderer uses the staged account/workbench clients, the real native CSS and the target Electron to check light → dark → light restoration. Its synthetic RPC fixture makes no network requests and does not replace real account/login testing. Linux builds preserve the workflow's Xvfb display references for this renderer. Electron's lazy binary installation has a separate five-minute deadline and uses the verified build cache before native compatibility tests begin.

The same integration gate checks the real image-picker component with physical Chromium clicks, native styles, multiple viewport sizes, light/dark themes, clipped ancestors, repeated trigger clicks, Escape/outside dismissal and manual/Auto selection. Its catalog and settings responses are synthetic; this verifies layout and interaction, not a paid image-generation request. Failure blocks packaging.

Next-message suggestions and the Laya, Terraphim and MCP settings controls have separate offline render gates using their actual staged clients and native design tokens. Suggestions must insert a draft without submitting it. Settings checks cover unavailable/ready states, responsive layout and both themes; they do not download optional models or connect external MCP services.

An unsigned preview has no mandatory-update policy. The shell still answers the Windows preload's initial status request with `undefined`, after validating the owned main frame. It does not invent an update decision or expose mandatory update actions. When a packaged build has no `app-update.yml`, the shell also skips ordinary background checks and hides their menu action; a missing feed is not a failed update. Configured feeds and mandatory policies retain their own update behavior. Source-level regressions exercise the authorization and absent-feed paths.

Before packaging, generated Python bytecode is removed only when its corresponding regular source file exists. Source-less bytecode and unsafe links fail the build. Original source bytes remain intact, and a second check after packaged smoke rejects regenerated bytecode. The build and controlled Python workers disable bytecode writes so build-machine paths cannot leak through Python cache metadata.

Public plugin workers and their assets are unpacked beside ASAR because an external Python interpreter cannot read Electron's virtual filesystem. A separately pinned `runtime/gm-python-workers` layer supplies PDF and HTTP reader dependencies without modifying the upstream primary runtime. The packaged external-worker gate executes the bundled interpreter, exercises JavaScript-to-Python DOCX and PDF text extraction plus a local HTTP fixture, preserves Russian text without PATH-based Python discovery, and checks Laya/Terraphim entry points. Optional model or browser installation is not implied by those carrier checks.

The Desktop composition also carries a hash-pinned Office ASAR compatibility adaptation for both `@deepseek-ai/libreoffice-kit@0.2.3` (`lib/index.js`, `lib/cli.js`) and `@deepseek-ai/dsh-office-kit@0.2.2-rc.5` (`lib/index.js`). Electron 44.9.1 can return `null` for both absent ASAR entries and invalid archives when `lstatSync` suppresses errors. The adaptation uses strict `lstatSync` and treats only `ENOENT` as absence; permission failures, invalid archives and present but incomplete engines remain errors. A real Electron ASAR fixture gate verifies this behavior before packaging, and the packaged Office conversion gate remains mandatory. The npm dependency version and lock stay unchanged; the altered bytes and compatibility evidence are included in the Desktop provenance and descriptor. Older artifacts retain their original identities and are not relabeled as carrying this adaptation.

Security overrides cover zod, undici 8, MCP client 2, fflate, fast-uri, DOMPurify, node-forge and Electron 44.9.1. A clean root npm audit does not certify compiled JavaScript or the upstream development closure. Full-source audit still reports excluded development/experimental dependencies. Electron 44.7.0 was affected by GHSA-jr5w-w6x2-84p9. The native build now rebuilds NARB from `narb-source.json` with one exact new Node/V8 fingerprint, tests rejection of nearby unknown fingerprints, and runs both Node and real Electron main-process tests. Only a passed per-target receipt and matching binary hashes permit replacement in the GM runtime. The unchanged full Desktop smoke runs after this replacement. Pending native or packaged tests still block release; do not disable fingerprint checks. Preview update feeds are disabled so upstream updates cannot silently replace GM integration.

Linux NARB compilation sets its own `-ffile-prefix-map` flags so compiled `__FILE__` references use `/usr/src/ghostmetal-narb` instead of a temporary build directory. The hash-pinned direct C++ builder receives the flag in its argument array; the Make-based profile self-test receives correctly quoted compiler flags. Caller `CFLAGS`/`CXXFLAGS` are not inherited. A native regression exercises both compiler paths with spaces, quotes and dollar expressions without executing them. The final addon is rejected if its exact private build-source prefix remains. Compiler mapping changes binary identity, so previous native receipts cannot be reassigned to the rebuilt output.

## Qualified artifacts

`node packaging/qualification.mjs <native-receipt.json>` verifies a receipt produced by a trusted native test runner. The receipt must bind a real nonempty artifact, every evidence file and every test run to exact hashes, target, build identity and upstream source. Missing, failed, stale or duplicate evidence fails. Preservation checks must explicitly record preserved history and attachments, zero new compactions, and early compaction disabled. Public release additionally needs distribution-signature evidence, and notarization evidence on macOS. Unsigned previews are labelled as such.

This verifier checks evidence consistency and integrity, not the truth or authorship of manually written receipts. It does not run or invent any recorded test. Native test producers and package builders are still required; unit-test fixtures are synthetic and cannot be used as release receipts. The CI workflows do not publish, sign, create placeholder installers, use account/model secrets, or modify installed GM data.

Required native checks: component tests; package integrity; fresh-profile launch; real OS credential storage; GM-key login; coding task; image generation and editing; cancellation and retry; real long-chat restart preservation; update/rollback preservation. Exercise loss of network, partial streamed output, duplicate submissions, locked files and interrupted updates. Capture cold and warm latency separately without truncating history or enabling early compaction.

## Primary sources

- Source: https://github.com/deepseek-ai/deepseek-harness/tree/9c2670d3bce5275e0d1610272958121af87787bb
- Packaging: https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/apps/desktop/packaging/README.md
- Source license: https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/LICENSE
- Third-party inventory: https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/THIRD_PARTY_NOTICES.md
- Hosted runner platform labels: https://github.com/actions/runner-images

Upstream is MIT; retain its copyright and license notices. Bundled dependencies keep their individual licenses. The direct dependency notices do not replace an inventory of the actual transitive shipped closure. Review embedded native binaries, Office renderers and optional third-party CLI payloads separately. Do not include proprietary optional payloads merely because the surrounding harness is MIT.
