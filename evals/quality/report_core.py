"""Read-only reporting of the controlled Phase 0 baseline; never runs a model.

All expected tasks remain in the denominator, including absent/crashed runs.
Run from any directory: python -X utf8 work/phase0/report_runs.py
Only --output is written; original receipts, traces and artifacts are untouched.
"""
import argparse
from collections import Counter
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import statistics

HERE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = HERE.parent.parent / 'outputs' / 'phase0-results.json'
TERMINAL = {'finished', 'timeout', 'execution_failed', 'runner_error', 'aborted', 'cancelled'}
AUTO_PASS = {'PASS', 'AUTOMATED_PASS_REVIEW_REQUIRED'}
INVALID_PILOTS = {
    'baseline': 'Unqualified pilot: mutable/contaminated configuration and earlier observer/evaluator revisions.',
    'baseline-frozen': 'Unqualified pilot: parent reported runners lost under memory pressure; incomplete receipts.',
    'candidate': 'Unqualified pilot: parent reported runners lost under memory pressure; candidate startup hook import failure.',
    'baseline-s1': 'Unqualified pilot: superseded by controlled baseline-final; no admissible quality comparison.',
    'active-smoke': 'Unqualified pilot: startup smoke only; not the 18-task baseline.',
}


def longpath(path):
    """Use Windows extended-length I/O paths, preserving every path component.

    A nested request can exceed MAX_PATH even when its parent is enumerable.
    Normalization is lexical; it neither shortens names nor follows a new link.
    """
    path = Path(os.path.normpath(str(Path(path).absolute())))
    if os.name != 'nt' or str(path).startswith('\\\\?\\'):
        return path
    if str(path).startswith('\\\\'):
        return Path('\\\\?\\UNC\\' + str(path)[2:])
    return Path('\\\\?\\' + str(path))


def display_path(path):
    text = str(path)
    if text.startswith('\\\\?\\UNC\\'):
        return '\\\\' + text[8:]
    return text[4:] if text.startswith('\\\\?\\') else text


def sha(path):
    try:
        h = hashlib.sha256()
        with longpath(path).open('rb') as f:
            for block in iter(lambda: f.read(1024 * 1024), b''):
                h.update(block)
        return h.hexdigest()
    except OSError:
        return None


def read_json(path):
    try:
        return json.loads(longpath(path).read_text(encoding='utf-8-sig')), None
    except FileNotFoundError:
        return None, 'MISSING'
    except (OSError, UnicodeError, ValueError) as e:
        return None, type(e).__name__


def count_dict(values):
    return dict(sorted(Counter(values).items()))


def safe_relative_file(root, rel):
    root = longpath(root)
    candidate = root / rel
    try:
        candidate.resolve().relative_to(root.resolve())
    except (ValueError, OSError):
        return None
    return candidate


def artifact_record(root, rel):
    path = safe_relative_file(root, rel)
    if path is None:
        return {'path': str(rel), 'status': 'OUTSIDE_ROOT', 'sha256': None}
    if not path.is_file():
        return {'path': str(rel), 'status': 'MISSING', 'sha256': None}
    return {'path': str(rel), 'status': 'PRESENT', 'bytes': path.stat().st_size, 'sha256': sha(path)}


def trace_report(root, terminal):
    """Check on-disk event chains and all request receipts without reading secrets out."""
    root = longpath(root)
    issues, requests, usage, request_costs = [], [], {}, []
    event_types = Counter()
    instances = sorted(p for p in root.iterdir() if p.is_dir()) if root.is_dir() else []
    for instance in instances:
        event_file = instance / 'events.jsonl'
        starts, ends, previous, seq = set(), set(), None, 0
        instance_event_types = Counter()
        if not event_file.is_file():
            issues.append('MISSING_EVENT_LEDGER')
        else:
            with event_file.open(encoding='utf-8') as f:
                for line in f:
                    line = line.rstrip('\r\n')
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                    except ValueError:
                        issues.append('MALFORMED_EVENT_LINE')
                        continue
                    seq += 1
                    # The writer appends hash last. Hash the exact original bytes,
                    # avoiding Python/JS float/escaping reserialization differences.
                    match = re.search(r',"hash":"([0-9a-f]{64})"}$', line)
                    computed = hashlib.sha256((line[:match.start()] + '}').encode()).hexdigest() if match else None
                    if not match or computed != event.get('hash') or event.get('previousHash') != previous or event.get('seq') != seq:
                        issues.append('EVENT_CHAIN_MISMATCH')
                    previous = event.get('hash')
                    event_types[event.get('type', 'UNKNOWN')] += 1
                    instance_event_types[event.get('type', 'UNKNOWN')] += 1
                    payload = event.get('payload') or {}
                    if event.get('type') == 'llm_request':
                        if payload.get('id') in starts:
                            issues.append('DUPLICATE_REQUEST_EVENT')
                        starts.add(payload.get('id'))
                    elif event.get('type') == 'llm_response':
                        if payload.get('id') in ends:
                            issues.append('DUPLICATE_RESPONSE_EVENT')
                        ends.add(payload.get('id'))
                    if event.get('type') == 'trace_stopped' and payload.get('degraded'):
                        issues.append('RECORDER_DEGRADED')
            if terminal and not instance_event_types['trace_stopped']:
                issues.append('MISSING_TRACE_STOP')
        req_root = instance / 'requests'
        disk_ids = set()
        for req in sorted(req_root.iterdir()) if req_root.is_dir() else []:
            if not req.is_dir():
                continue
            disk_ids.add(req.name)
            meta, error = read_json(req / 'meta.json')
            if error or not isinstance(meta, dict):
                issues.append('MISSING_OR_INVALID_REQUEST_META')
                continue
            local_issues = []
            for filename, field in [('request.json', 'requestSha256'), ('response.txt', 'responseSha256'), ('response.json', 'responseJsonSha256')]:
                actual = sha(req / filename)
                if actual is None:
                    local_issues.append('MISSING_' + filename.upper().replace('.', '_'))
                elif not meta.get(field):
                    local_issues.append('UNRECORDED_' + field.upper())
                elif actual != meta[field]:
                    local_issues.append('HASH_MISMATCH_' + filename.upper().replace('.', '_'))
            for filename in ['mission.txt', 'system.txt']:
                if not (req / filename).is_file():
                    local_issues.append('MISSING_' + filename.upper().replace('.', '_'))
            if meta.get('status') in {None, 'running', 'incomplete'}:
                local_issues.append('REQUEST_NOT_FINALIZED')
            if meta.get('traceDegraded'):
                local_issues.append('RECORDER_DEGRADED')
            if meta.get('traceTruncated'):
                local_issues.append('TRACE_CONTENT_TRUNCATED')
            req_usage = meta.get('usage')
            if isinstance(req_usage, dict):
                for key, value in req_usage.items():
                    if isinstance(value, (int, float)) and not isinstance(value, bool):
                        usage.setdefault(key, []).append(value)
            else:
                req_usage = None
            # Only provider-recorded USD is eligible; no catalogue-price estimate.
            cost = meta.get('costUsd')
            if cost is None and isinstance(req_usage, dict):
                cost = req_usage.get('costUsd')
            request_costs.append(cost if isinstance(cost, (int, float)) and not isinstance(cost, bool) else None)
            requests.append({'id': req.name, 'instance': instance.name, 'status': meta.get('status', 'UNKNOWN'),
                             'provider': meta.get('provider'), 'model': meta.get('model'),
                             'usage': req_usage, 'finish_reason': meta.get('finishReason'),
                             'output_truncated': meta.get('outputTruncated'),
                             'trace_issues': sorted(set(local_issues))})
            issues.extend(local_issues)
        if starts != disk_ids:
            issues.append('REQUEST_EVENT_DIRECTORY_MISMATCH')
        if starts != ends:
            issues.append('REQUEST_RESPONSE_EVENT_MISMATCH')
    if not instances:
        issues.append('MISSING_TRACE')
    elif not requests:
        issues.append('NO_LLM_REQUEST_RECEIPTS')
    if terminal:
        health = 'HEALTHY' if not issues else 'INCOMPLETE_OR_DEGRADED'
    else:
        health = 'PENDING'  # In-progress omissions are never presented as a final trace defect.
    usage_totals = {k: {'observed_sum': sum(v), 'requests_reporting_field': len(v),
                        'complete_coverage': len(v) == len(requests)} for k, v in sorted(usage.items())}
    return {'health': health, 'issues': sorted(set(issues)), 'instance_count': len(instances),
            'request_count': len(requests), 'request_status_counts': count_dict(r['status'] for r in requests),
            'event_type_counts': dict(sorted(event_types.items())),
            'models': sorted({str(r['model']) for r in requests if r['model']}),
            'providers': sorted({str(r['provider']) for r in requests if r['provider']}),
            'usage': {'status': 'OBSERVED' if usage_totals else 'UNKNOWN', 'fields': usage_totals,
                      'scope': 'Provider-reported fields; cache/input/total semantics are not normalized or recomputed.'},
            'cost_usd': {'status': 'OBSERVED' if request_costs and all(v is not None for v in request_costs) else 'UNKNOWN',
                         'value': sum(request_costs) if request_costs and all(v is not None for v in request_costs) else None,
                         'observed_partial_sum': sum(v for v in request_costs if v is not None) if any(v is not None for v in request_costs) else None,
                         'scope': 'Only explicit costUsd receipts; no inferred prices or zero-cost assumption.'},
            'requests': requests}


def report_task(task, phase_root, summary_by_id, frozen):
    phase_root = longpath(phase_root)
    run = phase_root / task['id']
    meta, meta_error = read_json(run / 'meta.json')
    meta = meta if isinstance(meta, dict) else {}
    summary = summary_by_id.get(task['id'], {})
    status = summary.get('status', meta.get('status', 'MISSING'))
    terminal = status in TERMINAL
    issues = []
    if meta_error:
        issues.append('META_' + meta_error)
    if meta and meta.get('task') != task['id']:
        issues.append('TASK_ID_MISMATCH')
    evaluation, eval_error = read_json(run / 'evaluation.json')
    embedded = meta.get('evaluation')
    if not isinstance(evaluation, dict):
        evaluation = embedded if isinstance(embedded, dict) else {}
        eval_source = 'meta.json:embedded' if evaluation else None
    else:
        eval_source = 'evaluation.json'
        if isinstance(embedded, dict) and embedded != evaluation:
            issues.append('EMBEDDED_EVALUATION_MISMATCH')
    if evaluation and evaluation.get('task_id') != task['id']:
        issues.append('EVALUATION_TASK_ID_MISMATCH')
    failures = [c for c in evaluation.get('checks', []) if c.get('passed') is not True]
    manual_required = evaluation.get('manual_required', task.get('rubric', {}).get('manual_required', []))
    manual_status = evaluation.get('manual_status', 'NOT_REVIEWED' if manual_required else 'NOT_APPLICABLE')
    eval_status = evaluation.get('status', 'MISSING')
    trace = trace_report(run / 'trace', terminal)
    stderr = (run / 'stderr.log').read_text(encoding='utf-8', errors='replace') if (run / 'stderr.log').is_file() else ''
    hook_import_failed = 'gm-hooks-claude-code (@deepseek-ai): failed to import' in stderr
    # A stale prepared receipt plus output is observable evidence, not proof that
    # its process is still alive, has timed out, or was killed by OOM.
    observed_files = any((run / filename).is_file() for filename in ['stdout.jsonl', 'stderr.log'])
    if status == 'prepared' and observed_files:
        issues.append('PREPARED_RECEIPT_WITH_EXECUTION_EVIDENCE_LIVENESS_UNKNOWN')
    elapsed = meta.get('elapsed_seconds', summary.get('elapsed_seconds'))
    if not isinstance(elapsed, (int, float)) or isinstance(elapsed, bool):
        elapsed = None
    outcome = ('PROCESS_' + status.upper()) if status != 'finished' else eval_status
    if not terminal:
        outcome = 'PENDING_OR_UNRECORDED'
    config_checks = []
    for rel, recorded in meta.get('configuration_hashes', {}).items():
        record = artifact_record(run, rel.replace('\\', '/'))
        config_checks.append({'path': rel, 'recorded_sha256': recorded, 'current_sha256': record['sha256'],
                              'matches': record['sha256'] == recorded})
    if any(c['matches'] is not True for c in config_checks):
        issues.append('CONFIG_RECEIPT_HASH_MISMATCH')
    declared_auto_pass = eval_status in AUTO_PASS
    return {'task_id': task['id'], 'domain': task['domain'], 'synthetic': True,
            'holdout': task.get('holdout', False), 'run_directory': display_path(run),
            'process_status': status, 'terminal': terminal, 'exit_code': meta.get('exit_code', summary.get('exit_code')),
            'started_at': meta.get('started_at'), 'elapsed_seconds': elapsed,
            'elapsed_scope': 'Whole child-process launch/startup plus task; production eager Laya cold start is not measured.',
            'outcome': outcome, 'evaluation_status': eval_status,
            'declared_automated_pass': declared_auto_pass,
            'qualified_automated_pass': status == 'finished' and declared_auto_pass and not issues,
            'automated_passed': evaluation.get('automated_passed'), 'automated_total': evaluation.get('automated_total'),
            'failed_checks': failures, 'evaluator_version': evaluation.get('evaluator_version'),
            'evaluator_invocation_sha256': evaluation.get('evaluator_sha256'),
            'evaluator_frozen_manifest_sha256': frozen.get('evaluator_sha256'),
            'evaluation_source': eval_source, 'evaluation_receipt_sha256': sha(run / 'evaluation.json'),
            'manual_required': manual_required, 'manual_status': manual_status,
            'manual_pending': bool(manual_required) and manual_status not in {'PASS', 'PASSED', 'ACCEPTED'},
            'configuration_source': meta.get('configuration_source'), 'configuration_hashes': config_checks,
            'runner_error_recorded': meta.get('runner_error', summary.get('error')),
            'hook_import_failed': hook_import_failed,
            'observations': sorted(set(issues)), 'trace': trace,
            'outputs': [artifact_record(run / 'workspace' / 'outputs', rel) for rel in task.get('expected_outputs', [])]}


def pilot_report(runs_root):
    runs_root = longpath(runs_root)
    rows = []
    for phase, reason in INVALID_PILOTS.items():
        root = runs_root / phase
        statuses = []
        if root.is_dir():
            for run in root.iterdir():
                if not run.is_dir():
                    continue
                meta, error = read_json(run / 'meta.json')
                if isinstance(meta, dict):
                    statuses.append(meta.get('status', 'UNKNOWN'))
                elif error != 'MISSING':
                    statuses.append('INVALID_META')
        rows.append({'phase': phase, 'present': root.is_dir(), 'qualification': 'INVALID_PILOT',
                     'included_in_baseline': False, 'reason': reason,
                     'reason_source': 'Orchestrator run classification; OOM cause is not inferred from missing files.',
                     'task_receipts': len(statuses), 'process_status_counts': count_dict(statuses)})
    return rows


def build_report(phase_root, suite, frozen_path):
    phase_root, suite, frozen_path = map(longpath, (phase_root, suite, frozen_path))
    inventory, error = read_json(suite / 'tasks.json')
    if error or not isinstance(inventory, dict) or not isinstance(inventory.get('tasks'), list):
        raise ValueError('Missing or invalid suite/tasks.json')
    tasks = inventory['tasks']
    if len({t['id'] for t in tasks}) != len(tasks):
        raise ValueError('Duplicate task IDs in the suite')
    frozen_manifest, manifest_error = read_json(frozen_path)
    frozen_manifest = frozen_manifest or {}
    frozen_hashes = {row['path']: row['sha256'] for row in frozen_manifest.get('files', [])}
    frozen = {'manifest_path': display_path(frozen_path), 'manifest_sha256': sha(frozen_path),
              'manifest_status': manifest_error or 'PRESENT', 'evaluator_sha256': frozen_hashes.get('evaluate.py'),
              'evaluator_current_sha256': sha(suite / 'evaluate.py'),
              'tasks_frozen_sha256': frozen_hashes.get('tasks.json'), 'tasks_current_sha256': sha(suite / 'tasks.json')}
    frozen['current_evaluator_matches_frozen'] = bool(frozen['evaluator_sha256']) and frozen['evaluator_sha256'] == frozen['evaluator_current_sha256']
    frozen['current_tasks_match_frozen'] = bool(frozen['tasks_frozen_sha256']) and frozen['tasks_frozen_sha256'] == frozen['tasks_current_sha256']
    summary, _ = read_json(phase_root / 'summary.json')
    summary_by_id = {x['task']: x for x in summary if isinstance(x, dict) and 'task' in x} if isinstance(summary, list) else {}
    rows = [report_task(t, phase_root, summary_by_id, frozen) for t in tasks]
    known_ids = {t['id'] for t in tasks}
    unexpected = sorted(p.name for p in phase_root.iterdir() if p.is_dir() and p.name not in known_ids) if phase_root.is_dir() else []
    terminal = sum(r['terminal'] for r in rows)
    elapsed = [r['elapsed_seconds'] for r in rows if r['elapsed_seconds'] is not None]
    complete = terminal == len(rows)
    return {'schema_version': 1, 'reporter_version': '1.0.1', 'generated_at': dt.datetime.now(dt.timezone.utc).isoformat(),
            'reporter_sha256': sha(Path(__file__)), 'phase': phase_root.name, 'phase_directory': display_path(phase_root),
            'status': 'COMPLETE' if complete else 'PARTIAL', 'synthetic': True,
            'qualification': 'CONTROLLED_BASELINE_WITH_LIMITATIONS' if complete else 'INCOMPLETE_CONTROLLED_BASELINE',
            'frozen_suite': frozen, 'summary_receipt_sha256': sha(phase_root / 'summary.json'),
            'totals': {'expected_tasks': len(rows), 'present_meta_receipts': sum((phase_root / r['task_id'] / 'meta.json').is_file() for r in rows),
                       'terminal_tasks': terminal, 'missing_or_nonterminal_tasks': len(rows) - terminal,
                       'process_status': count_dict(r['process_status'] for r in rows),
                       'evaluation_status': count_dict(r['evaluation_status'] for r in rows),
                       'qualified_automated_pass': sum(r['qualified_automated_pass'] for r in rows),
                       'failed_evaluations': sum(r['evaluation_status'] == 'FAIL' for r in rows),
                       'manual_pending': sum(r['manual_pending'] for r in rows),
                       'trace_health': count_dict(r['trace']['health'] for r in rows),
                       'hook_import_failed': sum(r['hook_import_failed'] for r in rows),
                       'observed_elapsed_seconds_sum': round(sum(elapsed), 3) if elapsed else None,
                       'observed_elapsed_seconds_median': statistics.median(elapsed) if elapsed else None,
                       'elapsed_reporting_tasks': len(elapsed),
                       'elapsed_sum_is_wall_clock': False},
            'failures': [{'task_id': r['task_id'], 'outcome': r['outcome'], 'failed_checks': r['failed_checks']} for r in rows if r['terminal'] and (r['process_status'] != 'finished' or r['evaluation_status'] not in AUTO_PASS)],
            'pending_tasks': [r['task_id'] for r in rows if not r['terminal']],
            'unexpected_task_directories': unexpected, 'tasks': rows,
            'excluded_pilots': pilot_report(phase_root.parent),
            'comparison': {'status': 'NOT_PERFORMED', 'quality_gain_claim_allowed': False,
                           'reason': 'No matched admissible candidate 18-task run; active acceptance subsets cannot estimate quality gain.'},
            'limitations': [
                'One realization per synthetic task is not a statistical quality estimate or a replay of private user jobs.',
                'Changes are bundled. Even a matched single candidate run would not identify the causal contribution of ledger, lessons or search.',
                'Visual and scientific human acceptance remains separate; solver claims of visual review are not independent acceptance.',
                'Holdout is a label and input separation only; no OS filesystem isolation or secrecy guarantee is established.',
                'The controlled resource contract uses lazy Laya and two CPU threads; production cold-start latency is outside scope.',
                'Provider token fields are retained as reported; costs remain UNKNOWN unless explicit costUsd is present.',
                'Historical evaluator invocation hashes were not recorded; the pinned manifest and current hash are separate evidence.',
                'A prepared receipt with execution evidence may represent running or abandoned work; liveness and OOM are not inferred.',
                'Reporter reads files without locking an active run. PARTIAL is a point-in-time view; regenerate after all tasks terminate.'
            ]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--phase', default='baseline-final')
    parser.add_argument('--runs-root', type=Path, default=HERE / 'runs')
    parser.add_argument('--suite', type=Path, default=HERE / 'suite')
    parser.add_argument('--frozen-manifest', type=Path, default=HERE / 'frozen-suite.json')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]*', args.phase):
        parser.error('phase must be one safe directory name')
    runs_root, suite = longpath(args.runs_root), longpath(args.suite)
    report = build_report(runs_root / args.phase, suite, longpath(args.frozen_manifest))
    output = longpath(args.output)
    # Reporting must never overwrite evidence within the observed run tree.
    if output.resolve().is_relative_to(runs_root.resolve()) or output.resolve().is_relative_to(suite.resolve()):
        parser.error('output must be outside run and suite evidence directories')
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + '.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(output)
    print(json.dumps({'output': display_path(output), 'status': report['status'], 'totals': report['totals']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
