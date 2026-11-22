# Pinned Terraphim native retrieval dependency

The optional installer uses official `terraphim-grep 1.21.14` raw executables for
Windows x64, Linux x64 (musl), macOS x64 and macOS arm64. `binary-pins.json`
records exact URLs, lengths and hashes cross-checked against GitHub asset
metadata and the release SHA256SUMS. Executables are not bundled.

General settings exposes installation, cancellation, an installation folder,
and an enable switch. Opening settings does not download or execute anything.
Installation downloads into an owned, versioned cache and activates a receipt
only after hash verification and an actual synthetic retrieval check. A failed
or cancelled retry preserves an accepted installation. The component never
runs its self-updater, imports chat history, or replaces primary workspace search.
Missing or mismatched assets return unavailable. Installed binaries are hashed
again before use. Setup RPCs are owner-only and are not model tools.

The backend is secondary: `workspace_search` remains primary. Every invocation
uses `--search-only --json --haystack code`; LLM synthesis and self-update are
not enabled. An explicit empty local thesaurus bypasses ambient project-config
discovery. The adapter projects only configured allowlisted UTF-8 sources to
a temporary normalized corpus, then returns original source text/lines/hashes.
Unicode casefold, е/ё equivalence and explicit aliases are adapter behavior;
Russian lemmatization is not supplied.

Exported text/JSONL session search is supported. Native import of Claude,
Cursor, Aider or DSH session databases is not included in this wrapper.

## Upgrade procedure

Do not run `update` or silently follow the latest release. A replacement needs
an explicit release asset for its target, a recorded source tag/commit, published hash
verification, licence review and the same native/adapter tests. Update the
pinned target in `binary-pins.json` only after qualification. Unlisted operating
system/architecture pairs fail with `BINARY_TARGET_UNQUALIFIED`; they are never
compared against a different target's binary hash. Version 1.21.14 Windows
self-update cannot validate ZIP signatures; upstream deliberately excluded it
from automatic update manifests.

## Licence

The pinned Cargo manifest declares MIT. LICENSE-MIT contains upstream's
canonical MIT notice. That licence file was unavailable at the pinned tag and
was obtained from current upstream main; the distinction and hashes are kept
in provenance.json. Third-party transitive notices are governed by upstream
packaging; this file does not relicense them.

No Rust/Cargo or WSL is needed. Search is scoped to a server-resolved native
workspace. The Python runtime is located from packaged Desktop resources or
an explicit configured interpreter before falling back to installed Python.
Verification is limited technical evidence, not a claim about clinical
correctness, broad recall, an OS sandbox, or parity with a newer release.

Adapter regression tests use a synthetic corpus. To qualify an actual pinned
binary, supply `GM_TERRAPHIM_BINARY` explicitly when running
`python -B -m unittest discover -s plugins/ghostmetal-assurance/tests -p 'test_*.py'`.
The native test is reported as skipped when no binary is supplied.
`tests/terraphim-native.mjs` explicitly installs the pinned target in an isolated
build directory, runs native tests and exercises the production secondary tool.
The four-target CI workflow publishes qualification receipts; platform support
must not be claimed from unit tests or asset metadata alone.
