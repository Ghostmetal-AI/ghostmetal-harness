# GhostMetal release workspace

This is the source-only candidate. Never modify the installed Desktop or a user profile from tests.

- Preserve all chat messages and attachments. Do not enable early compaction or image/history truncation.
- Tests must use temporary synthetic profiles. Real long-chat tests require a separate verified local copy, never a committed fixture.
- Keep credentials, user memory, logs, local paths, attachments and machine-specific configuration out of Git and release bundles.
- A model/API response, passing unit tests, a produced package and a native end-to-end pass are distinct evidence levels.
- Use one shared product contract for Windows, Linux and macOS. Do not mark an untested platform supported.
- Manual image-model selection is authoritative. Explain incompatibility and offer alternatives; never silently replace it.
- Never automatically replay a paid operation whose outcome is unknown.
- Do not change frozen evaluation criteria or promote lessons without independent validation.
- Upstream source provenance and installed binary provenance may differ; preserve both identities and qualify compatibility.
- Never deploy while the active application is executing a user task. Use hash-checked backups and tested rollback.
