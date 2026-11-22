# Hook source and shell projections

These source templates are **not an active portable profile**. The release
builder must resolve and check every referenced file, configure `pluginRoot`
to this package's `hooks/legacy` directory, and qualify the DSH hook bridge on
the target OS before enabling them. Missing dependencies must fail the release
gate, never silently disable a guard. Existing live hook configuration is not
replaced by copying these source templates.

`legacy/` contains the four unchanged generic PreToolUse/Stop helper sources
from the local deployment. They have a CommonJS package boundary. The current
redacting command logger lives at `hooks/gm-post-bash-command-log.cjs`.
`provenance.json` preserves historical source hashes and records historical
checks separately from new portable qualification; historical receipts are
not shipped in this source package. Release licensing review is still required.

Use `claude-code.windows.json` for a PowerShell shell bridge and
`claude-code.posix.json` for a POSIX shell bridge. They expose the same guard
functions; only command exit handling differs.

Each existing Node command retains its arguments and adds `; exit $LASTEXITCODE`. Without it, the Windows DSH shell normalized the guard's exit 2 into exit 1, so the bridge recorded `pass` despite `BLOCKED` stderr. The explicit exit preserves 2, and the real tool call is denied before dispatch. Do not use this projection under Bash.

The actual canvas Stop wrapper uses exit 0 with structured `decision: block`, not exit 2. Its stdout is preserved. The probe creates isolated pending canvas feedback and checks the real Stop listener drains it and steers it back to the Agent without an LLM request.

`git status --no-verify` is an invalid git option and is not an appropriate hook-bypass test. Qualified tests use `git commit --dry-run --no-verify` and `git -c core.hooksPath=disabled commit --dry-run`; neither makes a commit.
