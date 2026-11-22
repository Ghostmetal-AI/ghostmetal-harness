# Optional local Laya advisory router

This module is **off until the user installs and starts it in Settings**. Merely
opening Desktop registers one advisory tool and reads its own settings. It does
not download models, start Python, warm a model, read conversations/attachments,
or rewrite context. Choosing **Later** persists an opt-out, not a failed setup.
First-run setup offers a non-modal card through the native `settings.onboarding`
slot after ordinary onboarding. **Install** opens the Settings path/device form;
it does not itself download anything or block the main chat.

Settings exposes the cache parent, optional explicit Python executable, Auto/CPU
and only devices actually reported by the installed Torch runtime. The actual
loaded device is shown separately. A private `.ghostmetal-laya-v1` child is owned
by this module; an existing nonempty directory without its owner marker is never
adopted. A custom executable must be an absolute path, not a shell command.
The selected root is canonicalized once, including macOS `/var` aliases;
symlinks below the owned cache remain prohibited. Windows cache paths that make
the loader directory exceed 220 characters are refused before any download with
a request to choose a shorter folder. This reserves room for tokenizer filenames
in the pinned loader; Linux and macOS do not receive that restriction.
Bundled Desktop Python is discovered before PATH; explicit settings or
`DSH_PYTHON` remain authoritative. No system `pip install` is used.

## Source-owned pins and install

- Laya Python **0.4.30**, Apache-2.0; upstream main can advance independently.
- Checkpoint `convaiinnovations/laya-multilingual`, revision
  `e4e9ddf21a7b1903b7acffd8814ad4307bf63a67`, five files, **678,201,614 bytes**.
- `pins.json` records exact URL, bytes and SHA256 for the checkpoint and every
  binary runtime wheel. Default Torch is 2.9.1 CPU (MPS is available with the Mac
  wheel when supported). Windows x64 CPython 3.12/3.14, Linux x64 CPython 3.12,
  and macOS arm64 CPython 3.12 have target-specific dependency closures.
- CUDA/XPU builds, Linux arm64 and Intel macOS are not qualified by these pins.
  They are not advertised as working GPU/platform paths. Unmatched Python/target
  fails visibly; the main GM chat remains available.
- Install is an explicit UI action. Exact bytes are streamed to `.part`, resumed
  with validated Content-Range, checked for size and SHA256, then atomically
  published. Cancellation retains partial downloads. Incorrect hashes fail
  closed; they are never supplied to a model loader.
- The private venv installs only the already verified binary wheels with
  `--no-index --no-deps --no-compile`. No remote resolver or source build runs on
  the user's machine. Windows extended paths support deep cache directories
  without altering system long-path policy.
- Before model code loads, installed package bytes are compared with the pinned
  wheels. Interpreter hashes and all checkpoint hashes are checked. This detects
  runtime modification; it is not an OS sandbox or protection against a hostile
  administrator. Downloaded originals stay immutable: Laya's tokenizer config
  normalization happens in a separate owned loader view.

The maintainer-only `scripts/laya/refresh-pins.py` resolves explicit target wheels
and verifies dependency markers against the target, not the machine resolving
them. Its output requires review and native qualification. It is never run by
Desktop or by an agent tool. No weights or personal caches are shipped in source.

## Runtime and authority

Start is an explicit settings action. A persistent worker holds at most one
request, is terminated on deadline or after five idle minutes, and has a minimal
environment without provider keys, proxy credentials, or user Python imports.
Isolated Python explicitly uses UTF-8, so a Windows console code page cannot
reinterpret Russian messages in the JSONL pipe.
HF/Transformers offline mode is mandatory. Compile/JIT acceleration is disabled
for predictable cold startup. The worker has no network-facing server.

`local_route_advice` receives only one explicitly supplied current-message string
(at most 4,000 characters; over 512 model tokens abstains). It returns a category
or `unavailable`; it never clips chat history or attachments. A warm request has
a 1.5-second budget; busy/not-running/failure immediately falls back to the normal
workflow. It is not automatically called on every user message.

Every result says `advisoryOnly: true, authorizesActions: false`. No tool can
install a runtime, change permissions, write an artifact, grant an exception to
"do not create files", or authorize a paid provider. Categories are hypotheses,
not a quality/permission verdict. The host's explicit user constraints and
execution gates remain authoritative. Probabilities are not treated as calibrated
for GM tasks; this is not training or a substitute for evals.

## UI/RPC contract

`gmLayaSettings`: `status`, `configure(args)`, `install`, `cancel`, `probe`,
`start`, `stop`. Only `configure` accepts arguments:
`{cachePath, python, device, deferred}`. Start/install return observable status;
UI polls at most one request at a time. No install/start occurs on a status poll.
The native settings slot is `settings.general.item`, id `gm-laya`.
All settings RPCs require the local owner, including status; a permissive global
remote policy does not grant access to cache paths, installation or execution.

## Verification

```text
node --test plugins/ghostmetal-laya/laya.test.mjs
node --test plugins/ghostmetal-laya/client.test.mjs
python -B -m unittest discover -s plugins/ghostmetal-laya/tests -p test_worker.py -v
node plugins/ghostmetal-laya/tests/native-smoke.mjs .build/runtime/<candidate>
```

These tests use synthetic bytes/children, no model weights or user data. The
explicit native test downloads pinned assets only into a candidate `.build`:

```text
node scripts/laya/smoke.mjs --download --root .build/laya-cpu-smoke-001
```

Its receipt distinguishes actual inference, device, cold load, warm timing and
worker restart from offline tests. A native CPU smoke is not GPU qualification,
a routing benchmark, actual Desktop visual acceptance, or a long-chat model test.

Primary references:

- [Pinned Laya source and API](https://github.com/NandhaKishorM/laya/tree/v0.4.30)
- [PyPI wheel provenance](https://pypi.org/pypi/laya/0.4.30/json)
- [Checkpoint revision](https://huggingface.co/convaiinnovations/laya-multilingual/tree/e4e9ddf21a7b1903b7acffd8814ad4307bf63a67)
- [Upstream opt-in revision and SHA checks](https://github.com/NandhaKishorM/laya/blob/v0.4.30/laya/revisions.py)
