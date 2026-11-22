# Assurance core API

Node ESM, built-in dependencies only. This directory is staging; installation and DSH tool wrappers belong to the deployment orchestrator.

## Team artifact ledger

`import { ArtifactLedger, AssuranceError, sha256 } from './lib/team-ledger.mjs'`

Constructor:

```js
new ArtifactLedger({
  stateDir,       // Private ledger state; separate from solver outputs.
  workspaceRoot, // Fixed root for relative artifact paths.
  getTask: async (teamId, taskId) => ({ owner, revision, status: 'in_progress' }),
  lockTimeoutMs: 3000,
})
```

`getTask` must read the existing DSH task board. Mutations fail if this callback is absent or the supplied owner/revision differs. The adapter must derive `owner` from the authenticated executing agent, not trust a model-supplied identity. Board state is never written by this library.

All mutation methods accept `task: {teamId, taskId, revision}` and `owner`:

| Method | Other arguments | Result / behavior |
|---|---|---|
| `bindArtifact` | `relativePath, expectedHash` | Claim an artifact; null hash only for an absent file. |
| `stageCandidate` | `artifactId, expectedBaseHash, content` | Store candidate bytes immutably by SHA-256. Does not alter the output. |
| `publishCandidate` | `artifactId, candidateHash, expectedBaseHash` | Compare accepted and current file hashes, publish atomically, record transaction. |
| `recoverPublication` | `artifactId` | Commit or abort from actual bytes after interruption; refuses unknown third version. |
| `setHandoff` | `artifactId, summary, evidenceRefs` | At most 8000 summary chars; prior summaries survive in events. |
| `releaseArtifact` | `artifactId` | Releases artifact ownership; task status does not change. |

`state()` returns artifacts and complete verified journal. `recoverDeadLock({minimumAgeMs:60000,reason})` requires an old same-host lock with a demonstrably dead PID. A live or unidentifiable lock is never stolen. The quarantined lock record is retained.

**Limits:** cooperating writers only; no protection against direct shell writes or a hostile writer changing a file in the narrow interval after validation. Board ownership checks do not form a distributed transaction with the filesystem. The adapter must coordinate task lease/ownership while publishing. Hash chains detect inconsistent edits but do not authenticate a malicious actor with write access to the entire state directory. No power-loss durability or adversarial security certification is claimed.

## Lessons

`import { LessonStore, AssuranceError, assertNoGraderLeak } from './lib/lessons.mjs'`

`new LessonStore({stateDir,evidenceRoot,validationRoot,lockTimeoutMs:3000})`

Keep `validationRoot` inaccessible to the solver/optimizer. It is trusted evaluator output. A JSON receipt written by the same unrestricted model is not independent verification.

- `propose({domain,roundId,kind,cue,lesson,component,evidence,confidence,expiresAt})`: one candidate per domain/round. Optional `kind` tags `'INV'` (repeatable execution/tooling invariant) or `'DOM'` (domain/methodology invariant).
- `noEntry({domain,roundId,reason})`: explicit alternative; that round cannot also propose a lesson.
- Evidence entries: `{runId,taskKey,role:'baseline'|'candidate'|'check',relativePath,sha256}` under `evidenceRoot`.
- `validate({id,expectedVersion,receiptPath,receiptHash})`: hashes all evidence, requires matched baseline/candidate task keys and different run IDs, and a trusted receipt covering every reference.
- `revise({id,expectedVersion,reason,...lessonFields})`: new candidate version; validation is removed; old state remains in events.
- `deprecate({id,expectedVersion,reason,supersededBy:null})`: removes it from retrieval. A replacement must already be validated in the same domain.
- `retrieve({domain,query,kind:null,limit:3,maxChars:6000,now:new Date()})`: same-domain validated, nonexpired, cue-matching lessons only (optionally filtered by `kind: 'INV' | 'DOM'`); current evidence and receipt hashes are rechecked. Missing/changed evidence is excluded. Bounds count serialized returned lessons. Confidence does not affect rank or acceptance.
- `summary()`: read-only metadata counts (`total`, `candidate`, `validated`, `deprecated`, `byDomain`, `byKind`) without mutating an uninitialized store or exposing candidate text.
- `state()` and `recoverDeadLock(...)` as above.

Validation receipt (all fields required):

```json
{
  "schemaVersion": 1,
  "lessonId": "candidate UUID",
  "lessonVersion": 1,
  "decision": "pass",
  "isolatedChange": true,
  "component": "document-validation",
  "domain": "documents",
  "evaluatorType": "mechanical",
  "evaluatorId": "independent-evaluator-v1",
  "checkedAt": "2026-10-31T00:00:00Z",
  "checks": [{"name": "heldout-no-regression", "status": "pass"}],
  "evidence": [{"runId": "base-run", "relativePath": "base/output.json", "sha256": "64 lowercase hex chars"}]
}
```

`evaluatorType` is `mechanical` or `human`. The example evidence list must be expanded to cover every candidate evidence reference, including baseline and changed runs. The library verifies receipt consistency, not scientific truth. Grader-value markers in transferable cue/lesson text are blocked by a lexical tripwire; this is not a complete data-loss-prevention system. Rubrics and scores belong in the separate evaluator store, not lesson prose.

State bindings are immutable. Moving state to a different workspace/evidence root needs an explicit migration; the constructor refuses silently reusing it with new roots. `INDEX.md` is generated from immutable events and is not authoritative.

## Operator CLI

`operator.mjs` is not registered as a model tool. It exposes the existing receipt gate and audit lifecycle:

```text
node operator.mjs --help
node operator.mjs --state-dir STATE --evidence-root EVIDENCE --validation-root VALIDATION status
node operator.mjs --state-dir STATE --evidence-root EVIDENCE --validation-root VALIDATION promote ID VERSION RECEIPT_PATH RECEIPT_SHA256
node operator.mjs --state-dir STATE --evidence-root EVIDENCE --validation-root VALIDATION revise ID VERSION --input-file EDIT.json --reason "reason"
node operator.mjs --state-dir STATE --evidence-root EVIDENCE --validation-root VALIDATION retire ID VERSION --reason "reason"
```

Revision JSON accepts only kind, cue, lesson, component, evidence, confidence, and expiresAt. A revision returns to candidate state and cannot reuse an old-version receipt. The CLI emits JSON on success; errors emit JSON to stderr and exit 1. Help requires no state directories. Calling this an operator interface does not establish OS permission separation: the deployment layer must protect this program, trusted receipts, and state from an unrestricted solver shell.

## Executed checks

Run `node --test tests/*.test.mjs` from this directory. Tests cover separate-process publication, stale external edits, recovery after replacement, conflicting recovery, journal corruption, traversal, task authority, evidence/receipt rejection, lifecycle and bounded retrieval. These are module tests, not DSH end-to-end validation.
