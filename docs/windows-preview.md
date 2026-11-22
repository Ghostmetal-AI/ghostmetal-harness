# Windows preview

The Windows x64 preview is distributed as a ZIP containing the actual Desktop EXE and its complete runtime. Keep the extracted directory intact; copying only the EXE does not produce a working installation.

1. Download the Windows ZIP, `SHA256SUMS`, `SHA256SUMS.sig`, and `allowed_signers` from the same GitHub release.
2. Verify the Ed25519 signature (`cmd /c "ssh-keygen -Y verify -f allowed_signers -I 278373753+dentalaart-bit@users.noreply.github.com -n file -s SHA256SUMS.sig < SHA256SUMS"`) and compare the archive hash with `Get-FileHash <archive.zip> -Algorithm SHA256`.
3. Extract into a new, short directory such as `C:\GMPreview`, separate from an existing GhostMetal or DSH installation.
4. Run `GhostMetal Preview.exe` inside the extracted `GhostMetal Preview` directory.
5. Open the GhostMetal account control and enter a GhostMetal API key. A DeepSeek account is not required. API calls use the key's provider account and are billed by the provider.

The preview creates its own profile and does not import an existing operator profile. Chats, attachments and the OS-encrypted key are stored outside the application payload. Do not copy another person's profile or credentials into a distribution.

Image selection defaults to Auto. A saved manual selection takes priority; unsupported editing or an unavailable model produces an explanation rather than a silent substitution. Laya, Terraphim and MCP connections are optional and configured separately. Model-catalog refresh does not download local model weights.

This is an unsigned release candidate. Consult its release notes for the exact checked artifact and remaining limitations. In particular, a successful Windows run does not qualify Linux or macOS, and a warm GLM response does not guarantee the same latency for a cold large context.

On Windows with long-path support disabled, deeply nested extraction directories can prevent Python document libraries from loading. The same package must pass its checks from a short directory; changing the system long-path setting is not part of installation. Full long-path compatibility remains unqualified.

For testing a later preview, close the preview through **Application → Exit**, retain the previous application directory, and extract the new archive into another directory. Do not replace or delete profile directories as part of an application update. An application rollback and its data-compatibility check are distinct from merely retaining the old EXE; see the exact release's verification status.
