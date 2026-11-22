---
name: team-ledger
description: Coordinate shared artifact changes in GhostMetal Agent Teams with native task ownership, hash-checked publication and bounded handoffs.
---

# Team ledger

Use when two or more agents may edit the same deliverable. The native Agent Teams
task board is the authority for assignment, status and revision. This skill adds
artifact coordination; it does not create another scheduler.

1. Read the task and obtain ownership through the native board. Call
   `assurance_status` for the actual Team ID. If no Team is available, report that
   limitation; do not invent an ID or write a replacement `tasks.json`.
2. Read the artifact and compute its SHA-256 (or use null only for a nonexistent
   file). Bind its workspace-relative path with `artifact_bind` and the current
   task revision. Inputs and final output paths must stay inside the workspace.
3. Prepare a bounded candidate with `artifact_stage`, retaining the base hash.
   Use UTF-8 for text and base64 for binary content. For a large Office artifact,
   coordinate ownership and handoff explicitly; the tool has a 1 MiB limit and
   must not be bypassed with a blind overwrite.
4. Execute task-appropriate checks. Publish using `artifact_publish` with the
   candidate hash, expected base hash and unchanged task revision. A conflict
   means reread the task and actual bytes, then decide whether to revise or yield.
5. Use `artifact_handoff` for a concise summary, exact paths/hashes, checks and
   unresolved issues. Release the artifact separately from completing the task
   on the native board. A handoff does not prove visual or scientific correctness.

`artifact_status` inspects state; `artifact_recover` handles an interrupted
publication only when actual bytes match an expected state. Never steal a live
lock, suppress a conflict or retry an unchanged failed action indefinitely.

Before domain work, query `lessons_search` narrowly. After a completed round,
record at most one evidence-backed `lessons_propose` or `lessons_no_entry`.
Candidates are fallible data. Promotion needs a separate trusted validation
receipt and operator; confidence and model agreement are insufficient.

The tools coordinate cooperating agents. They do not prevent direct shell writes
or provide an operating-system security boundary.
