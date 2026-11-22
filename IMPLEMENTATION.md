# Implementation and acceptance sequence

1. Capture source-only baseline and hashes; exclude user data and credentials. Run existing tests before changes.
2. Build a clean release workspace with one shared feature set and explicit OS adapters. Pin provenance and dependencies; record mismatches rather than hiding them.
3. Isolate evaluation memory, environments, temporary files and stateful plugin configuration. Reject unqualified profiles before a model call. Frozen task/rubric checks remain authoritative.
4. Share image routing and settings across chat and presentations. Manual selection must not silently change; repeated paid requests after an unknown outcome are forbidden.
5. Verify replay/restart attachment lookup, project boundaries, search redaction, and independent lesson/ledger validation.
6. Bind evaluation receipts to task inputs, model/settings, harness/config, evaluator and outputs; reserve budgets before runs. Do not treat an unknown operation as failed-and-safe-to-repeat.
7. Qualify candidate runtime and then native Desktop: real long chat, files, cancellation, network failure, restart, upgrade and rollback. Check complete original message/attachment preservation and unchanged compaction behavior.
8. Deploy reviewed code using exact pre/post hashes only while the installed application is idle. Verify the installed state independently; preserve newer user data during rollback.
9. Produce and test each native installer. Publish only after actual build, native qualification, signing and final audit evidence exists.

Current test receipts describe bounded evidence, not automatic completion of these gates. No source-only change authorizes overwriting a live profile.

## Current execution boundary

Implemented in the isolated candidate: shared image preference and routing, replay-safe source lookup, conservative eval budget/identity admission, clean-profile composition checks, portable state defaults, dependency security updates, guarded runtime reproduction, curated general skills/personas, and a GM profile with explicit missing-runtime diagnostics.

Earlier candidates have passed component CI on Windows/Linux/macOS ARM and native runtime CI on Windows/Linux/macOS ARM/Intel. Those results belong to their recorded commits; later source and security-overlay changes require fresh runs. A separately held local long-chat copy is used for preservation/replay checks; no personal fixture is committed.

The real copied chat restored through the native session service before and after a process restart, with the historical event prefix and all attachments preserved. A subsequent pair of explicit trials used the same isolated profile, with a process restart between them. Both requests received HTTP 200 and heartbeat bytes, but neither produced text, reasoning or final usage before its 420-second deadline. Headers arrived in 40.0 and 11.9 seconds; request uploads completed in 0.203 and 0.527 seconds. The second request preserved the first request's message prefix and cache affinity. Neither request was automatically retried, and no compaction or attachment pruning occurred. The result remains `SAME_PROFILE_PAIR_NOT_QUALIFIED`: faster headers are not a faster answer, and identical client prefixes do not prove a server cache hit. Local changes preserve cache affinity across restarts and no longer silently raise medium reasoning to high; server-side cache retention remains unknown.

The isolated diagnostic Desktop also displayed the copied long chat through its actual UI: earlier and latest turns were accessible, and a historical attachment served from the local application matched its original hash. Opening the chat added a native end-seed event while preserving the complete original event prefix and attachment inventory. These checks qualify that diagnostic copy, not a new packaged Desktop or successful model response. Account and workbench styles now follow the native light/dark theme. Real Electron rendering checks both computed styles and painted pixels during light/dark/light switching; missing required native theme tokens fail the check.

The public profile now uses generic task defaults, owner-only account/catalog/connector/Laya RPC, optional verified Laya provisioning, and explicit MCP connection review. Document-specific scans activate for document work rather than every coding task. New-model output reservations keep automatic compaction at the late threshold; tool-result pruning and new image offload decisions are disabled. A public owned bundle supplies defaults without importing operator memory or changing user patch layers.

Catalog synchronization refreshes provider metadata, retains the last valid cache on failure and defers native text-route changes while a turn is active. It preserves manual selections and reports unavailable or unknown capabilities rather than silently choosing a replacement. It does not download new local models. MCP local-command approval is bound to the displayed command; enabled connections may restore after restart, while registration alone remains distinct from a successful service call.

Laya's opt-in first-run card opens the same directory/device controls as Settings and can be deferred without blocking the main chat. A real isolated Windows x64 / Python 3.14 CPU run has verified pinned installation, English/Russian advice, restart, oversized-input abstention, cancellation and timeout recovery. No chat history or attachments enter that test. Laya remains advisory-only; Linux CPU and macOS MPS inference, other GPUs, setup UI acceptance and routing quality require separate evidence. Unsupported Windows loader paths fail before download rather than being silently shortened.

Still required before deployment/public release: complete real-task and Desktop UI checks; qualify native installers and installed update/rollback; resolve signing and distribution licensing. Optional document assets need their own qualification before they can be advertised. The installed harness remains the baseline until these gates pass.
