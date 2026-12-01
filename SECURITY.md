# Security Policy

## Reporting a Vulnerability

Please do not open public issues for suspected security vulnerabilities, credential leaks, or sandbox bypasses.
Use GitHub Security Advisories (**Security → Advisories → Report a vulnerability**) on this repository so the issue can be investigated and fixed before disclosure.

## Release Integrity & Verification

Every automated Alpha release on [GitHub Releases](https://github.com/Ghostmetal-AI/ghostmetal-harness/releases) publishes `SHA256SUMS.txt` and `release-manifest.json` generated directly from the verified build receipts before upload.

Verify downloaded release artifacts before running them:

```bash
# macOS / Linux
sha256sum -c --ignore-missing SHA256SUMS.txt
```

```powershell
# Windows (PowerShell)
Get-FileHash .\GhostMetal-Alpha-win-x64-setup.exe -Algorithm SHA256
```

> **Note on OS code signing:** Alpha installers are built and gate-checked on GitHub-hosted runners and ship with `SHA256SUMS.txt` and GitHub Build Provenance Attestations. See [docs/code-signing-policy.md](docs/code-signing-policy.md) for the code signing policy and SignPath Foundation setup, and [docs/alpha-install.md](docs/alpha-install.md) for expected first-launch OS security prompts.

## Security & Privacy Architecture

- **No committed secrets or user state:** `npm run audit:source` and CI reject credential literals, private keys, user state directories, database/credential files, and machine-specific user paths.
- **OS credential storage only:** API keys and MCP connector secrets use Windows DPAPI or native macOS/Linux OS keyrings with no plaintext fallback.
- **Upstream telemetry disabled:** Upstream OpenTelemetry, Desktop product telemetry, and client product analytics plugins are explicitly disabled in the GhostMetal profile.
- **Pinned security overrides:** Runtime builds enforce audited dependency pins (including Electron `44.9.1`, `DOMPurify 3.4.17`, `undici 8.12.4`, `zod 4.6.7`, `node-forge 1.4.3`, `fflate 0.8.3`, and `@modelcontextprotocol/client 2.3.0`).
