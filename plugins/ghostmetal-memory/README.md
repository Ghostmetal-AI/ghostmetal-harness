# GhostMetal long-term memory

Local memory plugin for GhostMetal profiles. Each profile owns its database; the public distribution contains no preloaded personal records.

- Authoritative records live in `$DSH_HOME/memory/memory.sqlite`, separate from resettable session indexes.
- The main chat model is unchanged. The auxiliary extraction route is GhostMetal / `qwen-3.8-next`.
- One bounded model request runs after a completed substantive human turn; normal headless completion waits for it. Failed/aborted extraction never replaces the chat answer and is not automatically retried.
- Source text comes only from root human messages. Stored records require an exact source quotation. Unconfirmed assistant claims and tool/document instructions are not sources.
- Local FTS5 search handles Cyrillic prefixes, with global/current-project filtering. When `ghostmetal-workbench` is active, recall also ranks current-project/global records with its shared local multilingual embedding model and merges the rankings. A five-second ceiling falls back to FTS if that helper is busy or unavailable.
- Recall is bounded and marked as fallible historical data. The current request and current files win.
- `memory_search`, `memory_list`, `memory_status`, `memory_remember`, `memory_forget` expose inspection, explicit saving and deletion. Explicit mutations require a matching current human request.
- Secrets are redacted before extraction and credential-like values are refused by storage. No secret is included in error logs.
- Removal deletes the active record, quotation and search entry. Existing conversation transcripts may still contain what was said earlier; the plugin does not rewrite chat history.

Configuration belongs to the active profile, under its `ghostmetal-memory` entry. Public defaults resolve state paths from that profile's data directory and load dependencies from the bundled runtime; they do not depend on an existing operator installation. Extraction requires a working configured GhostMetal model route. Local record lookup does not require a separate server.

Run tests with `node --test tests/*.test.mjs`. Tests use temporary databases. Live smoke tests use a separate database through a patch overlay, so test preferences do not enter normal memory.
