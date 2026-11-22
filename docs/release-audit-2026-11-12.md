# Preview release audit — 2026-11-12

Windows 033 runtime source: `03e24b731ec16f7d6dd86c23be78ac55f39bbe81`. The subsequent Linux carrier and qualification fixes are tracked through `07cfac94c0746c541cab104b9b350e927dcda815`; their evidence is separate from the Windows artifact.

The Windows 033 unpacked preview and Linux 034 AppImage/deb packages have passed the bounded checks recorded below. They are **not a qualified public release**. Linux includes an actual sandboxed AppImage launch; macOS remains blocked by the lack of an available native build runner. A successful source test, a working provider request, a rendered UI fixture and a verified packaged application are separate results.

## Preview changes

- Account, workbench, connector, Laya and Terraphim controls use the native light/dark theme tokens and consistent control sizing. Responsive checks cover narrow windows as well as desktop layouts.
- The image-model picker uses a top-layer popup with viewport-aware placement. It remains reachable from the bottom composer inside clipped or transformed ancestors. Auto and manual selection, repeated launcher clicks, Escape, outside dismissal, resize and delayed settings responses have executable regressions. An explicit manual selection is not silently replaced.
- Next-message suggestions can be accepted into the draft or dismissed. Accepting a suggestion does not send the message automatically. The combined composer controls were checked at narrow available widths.
- Compatible DSH fixes improve durable prompt acknowledgement, isolate inherited request receipts and recover a failed incremental conversation view. These changes retain the session format and do not remove historical messages or attachments.
- An unsigned preview without a mandatory-update policy can answer the preload's status query. The existing main-window and main-frame authorization remains in force; this does not enable an update action or an upstream update feed.
- Latency diagnostics now record transport and semantic outcomes separately. A fully consumed, successfully finished model stream may legitimately be followed by SDK cleanup reported as `AbortError`. The raw transport status and code are retained. Genuine cancellation, `ECONNRESET`, incomplete streams and unsuccessful retry attempts are not relabelled as successful answers.

The source pin and reviewed adaptations are documented in [the upstream review](upstream-review-2026-11-12.md) and [the backport notes](../patches/UPSTREAM-BACKPORTS.md). The review covers DSH, OpenCode, GVS5H, Harness2, ECC, Laya and Terraphim. It does not import every upstream change or enable automatic self-training.

## Executed evidence at the source freeze

| Check | Observed result | Boundary |
|---|---|---|
| Source test suite | 393 passed; zero failed or skipped | Executed against the reviewed source on Windows; not native qualification of every platform. |
| Source distribution audit | 473 files checked; zero reported issues | A bounded source policy scan, not proof that every possible sensitive string or dependency defect is absent. |
| Account/workbench renderer | 18 phases; 369 DOM/style assertions and 54 raster assertions passed | Actual React clients, native theme CSS and Electron; synthetic RPC only. Light → dark → light at 480, 800 and 1280 pixels. |
| Image picker renderer | 33 phases; 495 assertions passed | Actual client and native renderer; mocked settings/catalog responses. Includes hostile layout ancestors and delayed-response stress; no paid image operation in this fixture. |
| Next-message renderer | 9 phases; 135 assertions passed | Draft insertion, dismissal, toggle and geometry checks; synthetic suggestion data. |
| Combined composer renderer | 9 phases; 189 assertions passed | Actual image/next-message controls with representative native statistics labels, including 480/680-pixel available composer widths. |
| Laya/Terraphim/MCP settings renderer | 24 phases; 1,066 DOM/style assertions and 48 raster assertions passed | Actual clients and native CSS at 480/960 pixels; synthetic statuses, no model download or external MCP connection. |
| Stream-outcome regression subset | 14 tests passed, including a real loopback Undici/OpenAI SSE exchange | Included in the 393-test suite, not an additional 14. Validates cleanup classification, cancellation, reset, EOF, retry isolation and observer transparency. |

Renderer assertions include visibility, hit targets, bounded geometry and absence of observed browser errors. They do not establish accessibility conformance, image quality, scientific accuracy, or usability on an untested operating system. All five renderer gates above were subsequently repeated successfully using clients and native CSS extracted from the actual Windows 033 package, with the same assertion totals. The packaged native Host/HTTP and external-worker gates also passed.

An external DeepSeek review of the image-picker code supplied hypotheses that were checked with executable regressions and direct inspection. It was a bounded code review, not a complete independent release certification. A subsequent GLM MCP review request returned HTTP 500 and produced no verdict; it was not automatically retried or counted as a successful review.

### Linux qualification tooling correction

After the runtime source freeze, Linux qualification exposed a build-helper environment defect: it preserved the display references but dropped `DBUS_SESSION_BUS_ADDRESS` and `XDG_RUNTIME_DIR`, preventing a caller-owned Secret Service session from reaching the verification Host. [Commit 30ff8ad](https://github.com/dentalaart-bit/ghostmetal-harness/commit/30ff8ad5a87855efbe28cc9218b58eecf76a403a) adds only those Linux session references to the existing allowlist. An actual spawned-child regression verifies that they arrive while model/signing credentials and unrelated configuration variables remain excluded; all nine scoped build-helper tests passed. This corrects qualification reproducibility. The shipped application's environment forwarding is a separate implementation and already preserves those references; the correction does not change the frozen 033 runtime payload or prove native Linux Desktop acceptance by itself.

[Commit 577fa13](https://github.com/dentalaart-bit/ghostmetal-harness/commit/577fa13acb254dbde042e46b6e787e163880b05e) makes the Linux workflow start its own temporary HOME, Xvfb, D-Bus and real Secret Service. Native tests of success, command failure and cancellation all passed, preserving exit codes 0/23/143, the caller's home, and cleanup of the owned processes and temporary state. This does not unlock a developer's keyring or disable Chromium's sandbox. The container used for the check had no added capabilities, no privileged mode and no user-home or Docker-socket mount. Its reviewed seccomp adjustment only permits the user/PID/network namespaces required by the sandbox. The actual Electron theme renderer passed 369 assertions with its sandbox enabled. These are qualification-environment results; provider login and complete platform-release acceptance remain separate checks.

### Additional Linux package findings

The first actual Linux packaged Office gate failed despite successful prepared-runtime conversion. The cause was LibreOfficeKit's interpretation of Electron ASAR filesystem results, not missing Office files. An initial `null`/`undefined` comparison fix was rejected after a bounded DeepSeek review suggested a corruption-masking risk and the primary Electron source confirmed it. [Commit fdc3841](https://github.com/dentalaart-bit/ghostmetal-harness/commit/fdc38416d917b1edfbc3b769c202b48cfe12d4d5) instead applies an exact-hash adaptation to both Kit entrypoints: only a strict `ENOENT` permits fallback. Four unit checks and actual Electron fixtures passed: 14 checks on Linux, including real non-root `EACCES`, and 11 on Windows, where POSIX permission-mode checks are explicitly inapplicable. Existing invalid/incomplete packages, missing WASM and corrupt archives still fail. The Windows fixture used the existing 033 executable without altering its EXE or ASAR; it does not relabel that older artifact as carrying the new adaptation. A new Linux descriptor and successful packaged conversion are required before distribution.

The Linux native-addon preflight also found temporary container build-source paths in compiled assertion strings. They were public source paths, not personal histories or credentials. The initial GNU Make flag adaptation passed its scoped regression, but the full native build correctly failed its binary-prefix check: the addon builder invokes C++ directly and ignores `CXXFLAGS`. [Commit 07cfac9](https://github.com/dentalaart-bit/ghostmetal-harness/commit/07cfac94c0746c541cab104b9b350e927dcda815) supplies the compiler's [file-prefix mapping](https://gcc.gnu.org/onlinedocs/gcc/Overall-Options.html) both to that exact-hash-pinned direct argument list and to the Make-based profile self-test. It replaces only the source prefix with a stable public source location and does not edit compiled binary bytes. Four native regression checks passed, including actual Make and direct C++ compilation with spaces, quotes and literal command-substitution characters in the path. A retained source prefix rejects the binary. Fresh native Node/Electron qualification and updated binary hashes remain mandatory for the release carrier.

The subsequent clean NARB rebuild passed the full Node/Electron fingerprint and native-product qualification, and both addon outputs passed the retained-prefix guard. Separately, a bounded preflight identified credential-pattern false positives in unchanged vendor binaries: two Skia shader names in Electron and 54 BoringSSL/OpenSSL function/type names in the curl Python binding. The binaries matched the exact published Electron ZIP and pinned PyPI wheel members; reviewed exceptions bind the relative file, full binary SHA-256 and every matched string hash. No exception was granted for the NARB source path. The complete scan after final composition also passed, within the scope stated below.

### Linux 034 verification

The final composition uses commit `07cfac94c0746c541cab104b9b350e927dcda815` with the unchanged compiled shell from the Windows source freeze. All **19 build gates passed**, including actual packaged Host/Office DOCX/XLSX/PPTX-to-PDF conversions, bundled external Python workers, five packaged UI gates and the final privacy scan. The UI gates passed 369 theme, 495 image-picker, 135 suggestion, 189 composer and 1,062 module-settings assertions. They use actual packaged clients with synthetic RPC data, not live provider acceptance. The Office and native-addon findings above were corrected before this final package was produced.

The exact stock AppImage was also launched with `--appimage-extract-and-run`, under a non-root user with an isolated real Secret Service and a virtual display. The GhostMetal sign-in and welcome UI became visible. The owned renderer retained seccomp mode 2 and `NoNewPrivs: 1`; the sandbox was not disabled. The application exited and its owned process group stopped. Its 13.741-second startup observation is **not** a GLM response-time measurement. No real API key was entered and no model task was initiated by this probe; network traffic was not measured. FUSE launch, installing the deb, Linux real long-chat continuation and installer/update rollback remain unverified.

Independent extraction of both final packages matched every applicable runtime byte and both contained symlinks: **9,746 files in AppImage and 9,747 in deb**. The sole target-specific reference file is `resources/apparmor-profile` (269 bytes, SHA-256 `2fd749b4b84950a377de91a84d3c331172fc0c962f56a21c5a35c817b4aa6b14`). Pinned electron-builder 26.17.0 creates it during deb packaging, after AppImage creation; its exact template substitution was verified. It was retained in deb. Eleven AppImage and three deb packaging-wrapper files were separately enumerated and checked. No package was edited to force equality.

The final Linux privacy scan covered **9,747 payload files, 35,083 ASAR entries and two contained symlinks**, with zero remaining findings after the exact vendor-symbol exceptions described above. The published relative-path inventory represents the unpacked payload after deb packaging; `linux-preview-manifest.json` explicitly records the AppImage exclusion. Raw build logs, test profiles and screenshots are not release assets.

## Real long-chat continuation evidence

The Windows 031 unpacked preview completed a real long-chat continuation after a restart using the same isolated profile. The answer was persisted and visible in the Desktop UI. No tools were called and no new compaction or image-offload events occurred. The original source history was unchanged, its complete serialized event sequence remained an exact prefix, and the full attachment inventory remained byte-identical.

This continuation took approximately **8 minutes 11 seconds** and reported only partial server cache reuse. The existing request prefix and non-message request fields were stable across this same-profile restart. There was an approximately ten-minute gap after the preceding answer, so the observation cannot isolate a restart effect from an unknown server cache lifetime or routing policy. It demonstrates preservation and eventual completion, not acceptable latency or reliable warm-cache retention.

A subsequent continuation, submitted about one minute after that answer, completed in approximately **46 seconds** with substantially greater reported cache reuse. Its first text arrived after approximately 40 seconds; the answer was persisted, with no tool calls or new compaction. Scoped execution checks for the generated code passed, but an accompanying explanatory claim was inaccurate. This is evidence of a faster cached continuation and bounded functional behavior, not a cold-latency fix, a general model-quality guarantee, or a controlled performance benchmark.

This is evidence for preview 031 only. It must not be silently reassigned to the newer 033 artifact.

### Windows 033 verification

A separate real task in the long chat after starting the 033 preview completed in **22.941 seconds**, with first text after **20.311 seconds**. The answer was persisted and visible in the actual Desktop UI. Eleven scoped execution checks on its generated code passed; there were no model tool calls, new compaction or image-offload events. This was a warm-cache continuation while ZIP packaging I/O was also active, not an isolated benchmark or proof of improved cold-start latency.

The same isolated profile was then opened in the older 027 portable executable and restored to 033. In both versions, the latest answer remained visible; the complete pre-rollback serialized transcript, including the new answers, and the full attachment inventory remained identical. The original source copy was unchanged. This verifies the tested **033 → 027 → 033 portable-executable rollback**, not an installer upgrade/downgrade, every historical version, or a live user-profile migration.

A further 033 task exercised **a read tool call followed by a final answer** in the same long chat and completed in **45.140 seconds**. The observed tool activity was limited to reading: no shell command or write occurred, and the synthetic input file retained its original hash. Scoped execution checks on the returned code passed. After another confirmed restart, the answer remained visible and its persisted content matched exactly; the complete prior transcript and attachment inventory were preserved, with no new compaction or image offload. This request reported strong cache reuse despite an approximately nineteen-minute gap since the preceding answer. Taken together with the slower earlier continuation, this does not establish a deterministic ten-minute cache expiry or any guaranteed retention period.

## Artifact status

| Target | Status at this audit | What is still required |
|---|---|---|
| Windows x64 | 033 unsigned unpacked preview produced; archive integrity, native Host/HTTP, external workers, five packaged UI gates, real continuation and scoped rollback checks passed. | Installer, signature and public-distribution qualification remain separate requirements. The exact archive identity is recorded below. |
| Linux x64 | 034 unsigned AppImage and deb produced; all 19 build gates, extracted payload comparisons and an actual sandboxed AppImage GUI launch passed. | FUSE launch, deb installation, real GM-key login/tasks, Linux long-chat restart, install/update/rollback and distribution signing remain unverified. |
| macOS arm64 / x64 | Blocked; no available native host. Hosted Actions availability is blocked by billing, rather than a completed build failure. | Restore a native runner and execute the existing target-native build and smoke workflow. A job that executes zero steps proves no compatibility. |
| Windows installer | Unavailable in this build route: the upstream installer requires a functional UI/helper DLL compiled with C++ Build Tools and Windows SDK, which are not installed. | Build the required helper and run installation/launch/update checks. No trusted prebuilt helper or audited reuse path was available. A ZIP containing an executable is an unpacked preview, not a tested installer. |
| Signing/notarization | Not qualified. | Obtain and verify the required distribution signatures; macOS also needs notarization. |

Do not replace a pending status with “passed” merely because a build started or a file appeared. The [release qualifier](../packaging/qualification.mjs) requires artifact-bound evidence. The current Windows target expects an installer artifact, so an unpacked ZIP does not satisfy that full qualification contract. Preserve `releaseQualified: false` for that preview.

### Release asset boundary

The Windows 033 asset is `ghostmetal-preview-0.2.0-rc.1-win-x64-unpacked.zip`, **565,831,574 bytes**, SHA-256:

```text
6edc6cb2a4377687bd665ecb98f64eedb8dd8cc44f8f4d793bd9c3a105165db0
```

Its archive writer checks every member against a relative-path, size and SHA-256 inventory and refuses links/reparse points. The final bounded distribution privacy scan covered **8,721 payload files and 35,887 ASAR entries**, with zero reported findings. Earlier inspected archive inventory and shipped GM provenance also contained no absolute local-machine path values or user-state directories. These are the recorded scan scopes, not a claim that arbitrary third-party binaries can never contain sensitive data. The build receipt remains `UNSIGNED_UNPACKED_PREVIEW`, with `signed: false` and `releaseQualified: false`.

The Linux 034 assets are:

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `ghostmetal-preview-0.2.2-rc.1-linux-x86_64-unsigned.AppImage` | 461,345,457 | `834faaefaec45a2fb54245b3a26be8018106ae4ee8b0b8185bdebb8246552f92` |
| `ghostmetal-preview-0.2.2-rc.1-linux-amd64-unsigned.deb` | 392,241,096 | `5a40553e34aea2043be586b85486c6ff8d2fc786d76ca8b56f47188bd96415d0` |

Linux filenames retain the pinned engine version `0.2.2-rc.1`; the harness release label is separately `0.2.0-rc.1`. Linux remains `UNSIGNED_PREVIEW_PACKAGED` and `releaseQualified: false`. Platform manifests retain the actual runtime source identity even when the release tag points at later qualification/documentation changes.

Release attachments should be limited to the exact verified platform archive, its final SHA-256, a sanitized relative-path inventory, retained licence notices and these release notes. Bind each archive to its source commit and candidate receipt; a reused filename is not artifact identity. Do not publish an entire build directory: raw build receipts, logs, screenshots, private test profiles and verification traces can contain local paths or user data. GitHub's source archive and an executable application package must be labelled separately.

## Known limitations

1. **Long-context GLM cold latency remains unresolved.** Requests with a cold server cache can still take several minutes. A faster cached response does not prove that a client patch removed cold latency or that cache retention is guaranteed. Server queue, routing and cache-lifetime evidence remain unavailable. The telemetry correction above is not a transport repair or a latency optimization.
2. **Restart and profile relocation are different cache experiments.** Native attachment handles include the current read-only attachment path. Relocating a copied profile can therefore change the rendered request prefix while preserving the original history and attachment bytes. Within a fixed profile, measured prefix stability must still be distinguished from actual server cache hits and time elapsed between requests. No path-rewriting workaround is enabled.
3. **Connection reset and timeout elimination is not established.** Existing protections and regressions cover specific failure modes. They do not guarantee uninterrupted provider service, and uncertain paid operations must not be automatically replayed.
4. **Deep Windows paths remain a known compatibility limit.** On systems without long-path support, a deeply nested extraction directory can prevent a Python native dependency from loading. A byte-identical short-path copy passed the scoped check; this is not a general long-path fix. Keep preview extraction paths short until a separate fix is qualified.
5. **Cross-platform and optional components need their own evidence.** The bounded Linux results above do not qualify macOS or untested Linux distributions and workflows. Optional Laya/Terraphim installation, MCP connections and provider-dependent model capabilities must retain explicit availability/error states. Native PowerPoint automation is unavailable on non-Windows targets.
6. **Public licensing is not yet cleared.** The [portable pack manifest](../skills/PORTABLE-PACK.json) retains upstream notices and explicitly marks public distribution and the licence for GM adaptations as pending. This audit does not grant that clearance.

## Preservation and privacy boundary

No early compaction or history/image truncation is introduced by this release delta. Preservation tests use isolated copies and check original history and attachment identities; the tested 033 continuation and portable rollback are described above. These tests do not authorize changing a live profile during an active task.

The reviewed Git tree does not contain the private verification directories. The final source-distribution policy audit checked 482 files and reported zero issues. Source and payload policies exclude personal profiles, histories, attachments, credentials, learned personal notes and test helpers from the shipped runtime. This document intentionally contains no private chat content, user names, local machine paths, credentials or attachment inventory counts. Raw private verification records are not release assets.

**Verdict:** the exact Windows and Linux packages above are ready for controlled unsigned preview use within the recorded scopes. Retain the explicit limitations. Do not advertise a qualified public, signed, installed or fully cross-platform release until the corresponding artifact, licensing and platform gates have actually passed.
