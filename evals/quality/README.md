# Controlled eval process support

The runner requires an explicitly prepared clean profile and uses **empty
memory** for each task. It never copies a live `cordis.patch.yml`, `AGENTS.md`,
headless package, hook configuration or credential-loader script.
The memory plugin creates its own schema. `snapshot.py` may still back up local
memory for recovery, but the runner never seeds evals from that backup. Memory
tasks must use explicit synthetic public fixtures.

`runtime_support.py` defines separate environments: only the trusted broker
receives the GM API key; preflight, controller and evaluator processes receive
an allowlist without provider keys. A trusted caller supplies the broker key
in the environment, never in arguments or a serialized launch plan. Child
HOME/USERPROFILE/APPDATA and TEMP/TMP/TMPDIR point to fresh task directories.

`--isolated-profile` must contain a clean `package.json` (explicit native
bundles), `cordis.patch.json` (a JSON patch list), and `AGENTS.md`. Paths can use
`${EVAL_RUN}`, `${EVAL_HOME}`, `${EVAL_WORKSPACE}`, `${EVAL_INSTALL}` placeholders.
Unknown interpolation, serialized credentials, unqualified executable config
and paths outside the explicit task/resource roots stop execution. Resolved
symlink/junction escapes are rejected. No existing profile is an implicit
fallback.

Before each model invocation the runner calls the staged native DSH composer
(`scripts/runtime/profile.mjs compose`) without a provider key. It inspects the
actual composed plugin configuration as well as the explicit patch, and stores
input/composed hashes. A staged-install receipt is required before the controller
snapshots anything. Unknown dynamic configuration expressions fail closed until
qualified; a synthetic test bypass is internal to Python tests and has no CLI
flag. Native composition is still required to qualify a real profile. This
admission check is configuration hygiene, not containment of arbitrary plugin
code. Receipt existence alone is never the path-safety check. The narrow dynamic
allowlist contains only the native headless CLI task/session/json data bindings
and the official shell plugins' platform comparisons. State roots, provider,
permissions, and telemetry settings must be explicit; general JavaScript and
environment expressions are not evaluated or admitted by the Python gate.
The native composer currently qualifies only directories in the source
checkout's `.build` tree; use explicit `--runs-root` and `--task-workspaces-root`
under that tree for `check.py` (`--workspaces-root` for `runner.py`).

`prepare_profile.py --output <new-directory> --provider <explicit-id> --model
<explicit-id>` creates a clean **native diagnostic** template. It turns off
foreign-provider services, model-generated titles, telemetry, config mutation
and compaction, and assigns explicit task state paths. It does not register a
GM provider or add the full GM plugin set. `PROFILE-SCOPE.json` records that
limit. A full GM eval profile must separately register and qualify those
components with the same isolation gate; the diagnostic fixture is not a full
harness score. Task workspaces use `.gm-eval-root` to bound ancestor instruction
discovery while retaining task-local instructions.

Actual model execution also requires `--budget-policy <json>` and
`--budget-ledger <sqlite>`. The policy has schema `1`, explicit `model` and
`settings`, `limits` (`max_rollouts`, `max_improvers`, `max_tokens`,
`max_credit_units`), and positive per-run `reservation` (`tokens`,
`credit_units`). These are operator-selected caps, not inferred provider bills.
The runner records a task/config/runtime/evaluator identity, reserves before
dispatch and refuses duplicate operations. Missing provider billing evidence
retains the whole reservation; a successful CLI exit never implies zero cost.
This process-level budget is not a provider-side hard token limit.

These helpers are **not an OS sandbox**. In particular, the trusted DSH broker
may spawn tools, shared dependency links are not security boundaries, and
hidden evaluator files require an independent OS access boundary. Windows
`taskkill /T` handles an owned live process tree; it is not a Job Object and
does not guarantee containment after a process detaches or its parent exits.

The lock/process/link adapters support Windows and POSIX APIs. Host tests do
not establish Linux or macOS release acceptance; run the same test matrix on
those systems. No compaction or history policy is changed here.

The frozen task suite and its evaluator/oracle hashes are unchanged. The
source extraction does not by itself include or qualify that private suite.
New tests construct synthetic model/evaluator processes and never invoke an
LLM or read real user memory. A passing synthetic runner is not a baseline
score or a long-chat test.

```sh
python -B -m unittest discover -s evals/quality/tests -p 'test_*.py' -v
```

For the optional actual native-composition test, set
`GM_NATIVE_PROFILE_CANDIDATE` to a staged `.build/runtime/<candidate>` directory.
It composes a synthetic profile through real DSH and applies the path gate; it
does not call a model, load user credentials, or execute the private suite.
