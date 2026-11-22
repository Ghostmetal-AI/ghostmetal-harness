---
name: deliverable-select
description: Run a 6-stage blind deliverable verification and candidate-selection audit (DELIVERY, CONFORMANCE, FIDELITY, INTERNAL CONSISTENCY, OPERATIONAL FITNESS, FINISH) in a fresh-context critic subagent before final delivery.
---

# Blind Deliverable Select (6-Stage Harness² Gate)

> GhostMetal integration: use the tools, platform shell and dependencies actually available in the current profile. This guidance does not grant permissions, change models, or replace user/project constraints. A passing audit reflects only the checks actually executed; never claim unrun manual, visual, or platform qualification.

## When to Use

- Before delivering complex code, multi-file refactors, structured data/tables, reports, or Office/presentation deliverables.
- When choosing between 2+ competing candidate outputs (`Candidate A`, `Candidate B`, ...) produced during a hard task.
- Whenever the author agent has accumulated a long debugging context and needs an unbiased verification pass.

## Blind Critic Isolation

Spawn a **fresh-context** critic (`context: "fresh"`) via `spawn_specialist` (`code-reviewer`, `security-reviewer`, `harness-optimizer`, or a language-specific reviewer) or native `subagent`:

- **Give the critic ONLY:**
  1. The user's exact requirements, acceptance criteria, and any `artifact_contract`.
  2. Exact workspace-relative file paths, SHA-256 hashes (`artifact_status` / `artifact_handoff`), and (for multi-candidate selection) anonymized labels (`Candidate A`, `Candidate B`).
  3. Fresh, verbatim verification command outputs, test logs, or `artifact_check` / `document_audit` / `presentation_audit` results.
- **Do NOT give the critic:** the author's internal reasoning, excuses, draft commentary, or persuasion about why a shortcut was acceptable.
- **Read-only audit scope:** instruct the critic to inspect files and run read-only verification checks only — never modify deliverables during evaluation.

## Six Mandatory Audit Stages

Evaluate every deliverable (or each candidate independently) through Stages 1–6 in strict order. **Any blocking failure in Stages 1–5 fails the candidate.**

| Stage | Gate | Concrete Checks |
|---|---|---|
| **1. DELIVERY** | Completeness & presence | Exact requested files/formats exist inside the workspace, are non-empty, have recorded SHA-256 digests, and contain computed values — zero `TODO`, `TBD`, `...`, stub functions, or unresolved placeholders. |
| **2. CONFORMANCE** | Exact shape & scope | Filenames, headers, column/row order, units, sign conventions, JSON/API schemas, and CLI flags match the request exactly; zero unrequested drift, extra columns, or decorative wrappers. |
| **3. FIDELITY** | Evidence boundary | Every reported number, metric, hash, file path, and test count matches observed files and fresh command outputs; zero fabricated results or unrun checks presented as verified. |
| **4. INTERNAL CONSISTENCY** | Cross-artifact agreement | Cross-file totals, manifest hashes (`PORTABLE-PACK.json`, lockfiles), documentation vs. implementation, and config vs. runtime match without contradiction. |
| **5. OPERATIONAL FITNESS** | Executable & security fitness | Builds, runs, or renders cleanly in the target environment; deterministic tests and quality checks (`artifact_check`, `document_audit`, `presentation_audit`, source/security audits) pass with zero leaked secrets, PII, or silent error swallowing. |
| **6. FINISH** | Handoff hygiene | Clean workspace/VCS diff with no stray temporary files; final summary clearly separates verified facts from unverified boundaries. |

## Output Contract

### Single-Deliverable Gate
Return a compact structured verdict:
- `verdict`: `PASS` or `FAIL`
- `stages`: per-stage `PASS` / `FAIL` / `N/A` with observed command or file evidence
- `blockers`: list of exact `file:line` or hash findings that must be fixed before delivery (empty on `PASS`)
- `unverified`: explicit list of checks not executed in this environment

### Multi-Candidate Blind Selection
- Score each anonymized candidate independently against Stages 1–6.
- Disqualify any candidate with a blocking failure in Stages 1–5.
- If one or more candidates pass Stages 1–5, select the single candidate with the cleanest conformance, consistency, and operational fitness, citing exact observed differences.
- If **no** candidate passes Stages 1–5, return `REJECT_ALL` with exact blocking defects so the Lead can repair or escalate rather than shipping a broken artifact.
