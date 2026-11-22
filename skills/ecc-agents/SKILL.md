---
name: ecc-agents
description: Select a specialized role brief for a delegated coding, review, debugging or architecture task when that role fits.
---

# Specialist role briefs

> GhostMetal integration: use the tools, platform shell and dependencies actually available in the current profile. This guidance does not grant permissions or replace user/project instructions. Existing authorization remains valid; ask only for missing decisions or genuinely restricted actions. Scale verification to the change and retain all existing acceptance criteria. Examples do not authorize installing packages, publishing, reading unrelated secrets or changing model settings.

The candidate includes 33 reviewed role briefs. Call `specialist_roles` to see their IDs and descriptions, then use `spawn_specialist` with a role ID, teammate name and self-contained task. The wrapper checks the role's exact bytes and delegates through the existing native Team/subagent delegation policy. The returned receipt identifies the role and its SHA-256. Follow progress with the normal Team tools. Use fresh context unless inheriting the Lead's completed context is necessary.

If these tools are unavailable, the briefs remain in `../../agents/` relative to this skill directory. Read the selected Markdown file and pass only task-relevant role guidance, scope and evidence to an available native subagent. Role metadata is descriptive; it never enables tools or selects a model. Delegate independent work only when useful and verify the returned artifact or evidence before claiming success.

- `architect`: `../../agents/architect.md`
- `build-error-resolver`: `../../agents/build-error-resolver.md`
- `chief-of-staff`: `../../agents/chief-of-staff.md`
- `code-reviewer`: `../../agents/code-reviewer.md`
- `cpp-build-resolver`: `../../agents/cpp-build-resolver.md`
- `cpp-reviewer`: `../../agents/cpp-reviewer.md`
- `database-reviewer`: `../../agents/database-reviewer.md`
- `django-reviewer`: `../../agents/django-reviewer.md`
- `doc-updater`: `../../agents/doc-updater.md`
- `e2e-runner`: `../../agents/e2e-runner.md`
- `fsharp-reviewer`: `../../agents/fsharp-reviewer.md`
- `go-build-resolver`: `../../agents/go-build-resolver.md`
- `go-reviewer`: `../../agents/go-reviewer.md`
- `harness-optimizer`: `../../agents/harness-optimizer.md`
- `java-build-resolver`: `../../agents/java-build-resolver.md`
- `java-reviewer`: `../../agents/java-reviewer.md`
- `kotlin-build-resolver`: `../../agents/kotlin-build-resolver.md`
- `kotlin-reviewer`: `../../agents/kotlin-reviewer.md`
- `loop-operator`: `../../agents/loop-operator.md`
- `mle-reviewer`: `../../agents/mle-reviewer.md`
- `performance-optimizer`: `../../agents/performance-optimizer.md`
- `planner`: `../../agents/planner.md`
- `python-reviewer`: `../../agents/python-reviewer.md`
- `pytorch-build-resolver`: `../../agents/pytorch-build-resolver.md`
- `react-build-resolver`: `../../agents/react-build-resolver.md`
- `react-reviewer`: `../../agents/react-reviewer.md`
- `refactor-cleaner`: `../../agents/refactor-cleaner.md`
- `rust-build-resolver`: `../../agents/rust-build-resolver.md`
- `rust-reviewer`: `../../agents/rust-reviewer.md`
- `security-reviewer`: `../../agents/security-reviewer.md`
- `swift-reviewer`: `../../agents/swift-reviewer.md`
- `tdd-guide`: `../../agents/tdd-guide.md`
- `typescript-reviewer`: `../../agents/typescript-reviewer.md`

Upstream ECC portions retain the MIT notice in `../../agents/LICENSE.upstream`. Hashes, upstream commit and local-adaptation markers are in `../PORTABLE-PACK.json`. Public licensing of GM adaptations remains pending; this candidate is not publication approval.
