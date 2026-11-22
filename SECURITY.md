# Security Policy

## Reporting a Vulnerability

Please do not open public issues for suspected security vulnerabilities, credential leaks, or sandbox bypasses.
Use GitHub Security Advisories (**Security → Advisories → Report a vulnerability**) on this repository so the issue can be investigated and fixed before disclosure.

## Release Integrity & Verification

Release tags and checksum manifests (`SHA256SUMS`) are signed with an Ed25519 SSH signing key:

- **Fingerprint:** `SHA256:K8kp3hOssRwG5b/Flrd5SGqU0YsHwEHBKQXnvqeUAiE`
- **Release assets:** `SHA256SUMS`, `SHA256SUMS.sig`, and `allowed_signers`

Verify downloaded release artifacts before running them:

```bash
ssh-keygen -Y verify -f allowed_signers -I 278373753+dentalaart-bit@users.noreply.github.com -n file -s SHA256SUMS.sig < SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS
```

> **Note on OS code signing:** Release checksums and Git tags are cryptographically signed with Ed25519, while platform CA code signing (Windows Authenticode) and Apple notarization are not yet enabled.

## Security & Privacy Architecture

- **No committed secrets or user state:** `npm run audit:source` and CI reject credential literals, private keys, user state directories, database/credential files, and machine-specific user paths.
- **OS credential storage only:** API keys and MCP connector secrets use Windows DPAPI or native macOS/Linux OS keyrings with no plaintext fallback.
- **Upstream telemetry disabled:** Upstream OpenTelemetry, Desktop product telemetry, and client product analytics plugins are explicitly disabled in the GhostMetal profile.
- **Pinned security overrides:** Runtime builds enforce audited dependency pins (including Electron `44.9.1`, `DOMPurify 3.4.17`, `undici 8.12.4`, `zod 4.6.7`, `node-forge 1.4.3`, `fflate 0.8.3`, and `@modelcontextprotocol/client 2.3.0`).
