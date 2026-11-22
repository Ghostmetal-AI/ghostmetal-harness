# DSH runtime baseline and compatibility overlay

The runtime is now pinned to DSH `0.2.2-rc.5` (commit `9c2670d3bce5275e0d1610272958121af87787bb`).

The three targeted upstream fixes previously backported onto `0.2.2-rc.1` are now
included natively in DSH `0.2.2-rc.5`:

| Previously backported upstream fix | Status in `0.2.2-rc.5` |
| --- | --- |
| [8706daa: prompt acceptance receipts](https://github.com/deepseek-ai/deepseek-harness/commit/8706daa6794dd67733b6ae8f1ed9097cc8b70231) | Native in `@deepseek-ai/dsh-api-session-controller@0.2.2-rc.5`. GhostMetal's overlay retains durable `sessions.flush` before every prompt acknowledgement; a flush failure still rejects. |
| [d27dc275: conversation recovery](https://github.com/deepseek-ai/deepseek-harness/commit/d27dc2753865bc7dce403f61b64fa1852c683c1d) | Native in `@deepseek-ai/dsh-client-ui-conversation@0.2.2-rc.5` (`ConversationUpdateError` and full-window rebuild recovery). GhostMetal's overlay retains draft writer persistence and product hero branding. |
| [d1711894: leading HTTP status](https://github.com/deepseek-ai/deepseek-harness/commit/d1711894c844128bbced3d3482ccdee761f71a0d) | Native in `@deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.5` (`LEADING_HTTP_STATUS`). GhostMetal's overlay retains structured transport diagnostics, `TRANSPORT_OUTCOME_UNKNOWN` non-replay safety, and wire-only image deduplication. |

All GhostMetal runtime overlays (`patches/runtime-overlay.json`) are re-pinned to
exact `0.2.2-rc.5` npm preimages and verified SHA-256 postimages, including:

- Pinned embedded `DOMPurify 3.4.17` security replacement in `@deepseek-ai/dsh-client-ui-sidebar-documentpreview@0.2.2-rc.5` (upstream still bundles `3.4.16`).
- Uncertain transport non-replay guard across `@earendil-works/pi-ai@1.3.0`, `@deepseek-ai/dsh-llm-pi-ai@0.2.2-rc.5`, and `@deepseek-ai/dsh-llm-retry@0.2.2-rc.5`.
- Interrupted turn input recovery (`uncommittedTurnInputs` / `preserveInterruptedInputs`), durable `sessions.flush`, failed-zero pressure sample guard, read-only `attachment:` handles, partial `assistant/attempt` text recovery, standalone `quality-status` answer rendering, and GhostMetal branding.

Component regressions in `tests/runtime/upstream-backports.test.mjs`,
`tests/runtime/transport-recovery.test.mjs`, and `tests/runtime/embedded-security.test.mjs`
verify exact npm preimages, patch hashes, and runtime invariants against the
installed `0.2.2-rc.5` packages.
