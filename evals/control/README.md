# Evaluation admission

`quality/runner.py` requires an explicit `--budget-policy` and a shared `--budget-ledger` before invoking the broker. Use the same ledger across baseline and candidate phases. The policy has this shape; select actual caps and the exact configured model rather than treating these example values as measured prices:

```json
{"schema":1,"model":"configured-model-id","settings":{},"limits":{"max_rollouts":20,"max_improvers":0,"max_tokens":2000000,"max_credit_units":20000},"reservation":{"tokens":100000,"credit_units":1000}}
```

Reservations are serialized by SQLite. A label cannot be silently replayed with either the same or different inputs. Dispatch is durably marked before process launch; crashes, timeout and missing provider accounting retain the reservation. Only a proven cancellation before dispatch releases it. The CLI's generated text is never used as a billing authority. The ledger is conservative admission control, not an upstream billing or token-enforcement mechanism. Credit units must use one consistent operator-defined unit.

Each run binds the task, input bytes, prepared/composed harness configuration, staged runtime receipt, materializer, active default model/provider/reasoning selection, evaluator, private rubric hash and output bytes. Disabled helper models cannot satisfy model admission. Caller-supplied settings must match that active selection; parameters not verifiable there are refused. Actual per-call model behavior still needs trace evidence. `acceptance-receipt.json` records actual PASS/FAIL or unknown/timeout; missing results cannot become PASS. Receipts are trusted controller records, not signatures or an OS sandbox. The runner does not automatically reuse an earlier result or promote a lesson.

Run: `python -B -m unittest discover -s evals/control/tests -p 'test_*.py' -v`.
