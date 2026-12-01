# Code Signing Policy

This policy describes how official **GhostMetal Harness** release binaries are built, verified, and signed.

## Attribution

Once onboarding with the SignPath Foundation is active for Windows releases:

> Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

Until SignPath Foundation approval and configuration are complete, Windows Alpha installers remain unsigned and are verified via `SHA256SUMS.txt` and GitHub Build Provenance Attestations. macOS Alpha builds are currently ad-hoc signed (not Apple notarized), and Linux releases are verified via `SHA256SUMS.txt` and GitHub Build Provenance Attestations.

## Scope

- **Covered binaries:** Only official Windows desktop installers (`GhostMetal-Alpha-win-x64-setup.exe` / Windows `.exe` release payloads) built from tagged commits on the public repository `https://github.com/Ghostmetal-AI/ghostmetal-harness`.
- **Trusted build system:** All official releases are built exclusively on standard GitHub-hosted runners (`windows-2022`, `macos-15`, `macos-15-intel`, `ubuntu-24.04`) via [`.github/workflows/desktop-alpha-release.yml`](../.github/workflows/desktop-alpha-release.yml). Self-hosted runners are not used for signed builds.
- **License & composition:** GhostMetal Harness is licensed under the OSI-approved [MIT License](../LICENSE). All bundled components are open-source and pinned by lockfiles and SHA-256 receipts (`upstream.lock.json`, `patches/runtime-overlay.json`, `packaging/`). No proprietary closed-source components or third-party adware/malware are included.

## Team Roles & Security Controls

- **Committers & Reviewers:** Repository maintainers of `Ghostmetal-AI/ghostmetal-harness` who author, review, and test changes prior to release tags.
- **Signing Approvers:** Designated repository maintainers authorized to review and manually approve release signing requests in the SignPath console before a certificate signature is applied.
- **Authentication:** Multi-Factor Authentication (MFA) is required on both GitHub and SignPath accounts for all committers, reviewers, and signing approvers.
- **Automated gates:** Release workflows verify dependency lockfiles, build-safety tests, packaged `app.asar` smoke checks, external worker integrity, and SHA-256 artifact hashes before publishing. Every published installer is accompanied by `SHA256SUMS.txt`, `release-manifest.json`, and GitHub Sigstore Build Provenance Attestations.

## Privacy & Network Behavior

- **No telemetry:** Upstream OpenTelemetry, Desktop product telemetry, product analytics, and session-log reporting plugins are explicitly disabled.
- **Explicit network destinations:** The app connects only to user-initiated destinations - primarily `https://api.ghostmetal.io/v1` and `https://ghostmetal.io/link` during GhostMetal account sign-in and model requests, plus any MCP servers or web pages the user explicitly configures or requests.
- **Opt-in local modules:** Optional local AI modules (Laya and Terraphim) download zero models or binaries until the user explicitly opts in.
- **Local credential protection:** API keys and connector secrets are stored exclusively in OS-native encrypted vaults (Windows DPAPI, macOS Keychain, or Linux Secret Service) with no plaintext fallback.

## Verifying Releases

Every release publishes `SHA256SUMS.txt` and GitHub Sigstore build attestations:

```bash
# Verify GitHub build provenance (requires GitHub CLI)
gh attestation verify GhostMetal-Alpha-win-x64-setup.exe --repo Ghostmetal-AI/ghostmetal-harness

# Verify SHA-256 checksums (macOS / Linux)
sha256sum -c --ignore-missing SHA256SUMS.txt
```

```powershell
# Verify SHA-256 and Windows Authenticode signature (PowerShell)
Get-FileHash .\GhostMetal-Alpha-win-x64-setup.exe -Algorithm SHA256
Get-AuthenticodeSignature .\GhostMetal-Alpha-win-x64-setup.exe | Format-List Status, SignerCertificate, TimeStamperCertificate
```
