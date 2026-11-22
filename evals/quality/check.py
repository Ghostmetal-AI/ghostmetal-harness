"""One-shot current-harness check: snapshot, offline preflight, one cohort, report.

Default deployment: INSTALL/evals/quality/check.py. --plan performs no commands
and creates no directories. There is no automatic retry, reroll or scheduler.
"""
from __future__ import annotations
import argparse
from collections import Counter
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid
from runtime_support import default_records_root, process_environment, process_options, stop_process_tree

HERE = Path(__file__).resolve().parent
EVALUATOR_SHA256 = '7f00443e75e76e7a95b9c55170f2e307e050e1996ed611c191c4e0bb19f0f7e8'
ORACLE_SHA256 = 'd5652ca8d049f3797b90bf2efff71e278d813c969d02b4d77ecd9ce956440160'
TERMINAL = {'finished', 'timeout', 'execution_failed', 'runner_error', 'aborted'}
SNAPSHOT_CAPTURE = '''import importlib.util,sys
from pathlib import Path
spec=importlib.util.spec_from_file_location('check_snapshot_helper',sys.argv[1])
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
module.INSTALL=Path(sys.argv[2]);module.WORKSPACE=Path(sys.argv[3])
module.ROOTS={'install':module.INSTALL,'workspace':module.WORKSPACE}
module.create(Path(sys.argv[4]))
'''


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def unique_phase():
    return 'check-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + uuid.uuid4().hex[:10]


def default_runs_root():
    return default_records_root()


def native(path):
    path = Path(os.path.normpath(str(Path(path).absolute())))
    value = str(path)
    if os.name != 'nt' or value.startswith('\\\\?\\'):
        return path
    return Path('\\\\?\\UNC\\' + value[2:] if value.startswith('\\\\') else '\\\\?\\' + value)


def load(path, default=None):
    try:
        return json.loads(native(path).read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        return default


def sha(path):
    try:
        return hashlib.sha256(native(path).read_bytes()).hexdigest()
    except OSError:
        return None


def atomic_json(path, value):
    path = native(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, filename = tempfile.mkstemp(prefix='.check-', suffix='.tmp', dir=path.parent)
    temporary = Path(filename)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


def append_history(path, value):
    path = native(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')
        f.flush()
        os.fsync(f.fileno())


def discover_install_root(payload):
    for path in [payload, *payload.parents]:
        if (path / 'deployment.json').is_file() and (path / 'home-gm').is_dir():
            return path
    raise ValueError('Pass --install-root when check.py is outside an installed harness')


def build_plan(args):
    payload = Path(args.payload_root or HERE).resolve()
    install = Path(args.install_root).resolve() if args.install_root else discover_install_root(payload)
    phase = args.phase or unique_phase()
    if not phase or not all(c.isascii() and (c.isalnum() or c in '-_') for c in phase):
        raise ValueError('phase must be a safe ASCII directory name')
    runtime_file = Path(args.runtime or install / 'tools/quality-runtime/runtime-env.json').resolve()
    runtime = load(runtime_file, {})
    deployment = load(install / 'deployment.json', {})
    suite = Path(args.suite or payload / 'suite-v1.1').resolve()
    runs_root = Path(getattr(args, 'runs_root', None) or default_runs_root()).resolve()
    run = runs_root / phase
    python = runtime.get('python') or sys.executable
    workspace = Path(args.workspace_root or deployment.get('workspacePath') or install / 'workspace').resolve()
    preflight = Path(runtime.get('preflight') or runtime_file.parent / 'preflight.py')
    quality = Path(args.quality_module or install / 'plugins/ghostmetal-quality').resolve()
    snapshot_helper = Path(args.snapshot_helper or payload / 'snapshot.py').resolve()
    runner = Path(args.runner or payload / 'runner.py').resolve()
    isolated_profile = Path(args.isolated_profile).resolve() if getattr(args, 'isolated_profile', None) else None
    core = Path(args.report_core or payload / 'report_core.py').resolve()
    task_ids = [t['id'] for t in (load(suite / 'tasks.json', {}) or {}).get('tasks', [])]
    requested = getattr(args, 'only', None)
    if requested and (len(set(requested)) != len(requested) or any(t not in task_ids for t in requested)):
        raise ValueError('--only requires unique task IDs from the qualified suite')
    selected = [t for t in task_ids if requested is None or t in requested]
    skipped = [t for t in task_ids if t not in selected]
    commands = [
        {'stage': 'snapshot', 'argv': [python, '-X', 'utf8', '-c', SNAPSHOT_CAPTURE,
                                     str(snapshot_helper), str(install), str(workspace), str(run / 'snapshot')], 'timeout_seconds': 180},
        {'stage': 'preflight', 'argv': [python, '-X', 'utf8', str(preflight), '--repair'], 'timeout_seconds': 120},
        {'stage': 'runner', 'argv': [python, '-X', 'utf8', str(runner), '--phase', phase,
                                   '--snapshot', str(run / 'snapshot'), '--suite', str(suite),
                                   '--runtime', str(runtime_file), '--quality-module', str(quality),
                                   '--install-root', str(install), '--runs-root', str(runs_root),
                                   '--workers', str(args.workers), '--timeout', '120'],
         'timeout_seconds': len(selected) * 120 + 300},
    ]
    if requested is not None:
        commands[-1]['argv'].extend(['--only', *selected])
    if isolated_profile:
        commands[-1]['argv'].extend(['--isolated-profile', str(isolated_profile)])
    for name in ('budget_policy','budget_ledger'):
        if getattr(args,name,None):commands[-1]['argv'].extend(['--'+name.replace('_','-'),str(Path(getattr(args,name)).resolve())])
    if getattr(args,'task_workspaces_root',None):
        commands[-1]['argv'].extend(['--workspaces-root',str(Path(args.task_workspaces_root).resolve())])
    return {'schema_version': 1, 'phase': phase, 'created_at': now(), 'install_root': str(install),
            'payload_root': str(payload), 'runs_root': str(runs_root), 'run_directory': str(run), 'snapshot': str(run / 'snapshot'),
            'workspace_source_root': str(workspace), 'suite': str(suite), 'runtime': str(runtime_file),
            'report_core': str(core), 'quality_module': str(quality), 'workers': args.workers,
            'isolated_profile': str(isolated_profile) if isolated_profile else None,
            'budget_policy': str(Path(args.budget_policy).resolve()) if getattr(args,'budget_policy',None) else None,
            'budget_ledger': str(Path(args.budget_ledger).resolve()) if getattr(args,'budget_ledger',None) else None,
            'timeout_seconds_per_task': 120, 'commands': commands,
            'history_path': str(runs_root / 'check-history.jsonl'),
            'evaluator_sha256': sha(suite / 'evaluate.py'), 'oracle_sha256': sha(suite / 'private/oracles.json'),
            'snapshot_helper_sha256': sha(snapshot_helper), 'runner_sha256': sha(runner),
            'required_files': [str(p) for p in [runtime_file, snapshot_helper, runner, core, quality / 'index.js']],
            'selected_task_ids': selected, 'skipped_task_ids': skipped,
            'full_suite_task_count': len(task_ids), 'scope': 'selected subset' if requested is not None else 'full suite',
            'plan_only': bool(args.plan), 'automatic_retries': 0}


def execute_command(stage, run):
    started = time.monotonic()
    # Only the runner is a trusted broker. Snapshot/preflight do not need keys.
    role = 'broker' if stage['stage'] == 'runner' else 'preflight' if stage['stage'] == 'preflight' else 'controller'
    environment = process_environment(role, home=run / 'controller-home')
    with native(run / (stage['stage'] + '.stdout.log')).open('wb') as stdout, native(run / (stage['stage'] + '.stderr.log')).open('wb') as stderr:
        process = subprocess.Popen(stage['argv'], stdout=stdout, stderr=stderr, env=environment,
                                   **process_options())
        def stop_owned_tree():
            stop_process_tree(process)
        try:
            code = process.wait(timeout=stage['timeout_seconds'])
        except subprocess.TimeoutExpired:
            stop_owned_tree()
            code = 124
        except BaseException:
            stop_owned_tree()
            raise
    return {'returncode': code, 'elapsed_seconds': round(time.monotonic() - started, 3)}


def trace_function(path):
    spec = importlib.util.spec_from_file_location('check_report_core', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.trace_report


def public_contract_gate(task_directory, quality_enabled):
    """Read the last durable completion check; absence is never an implicit pass."""
    path = native(Path(task_directory) / 'quality/events.jsonl')
    result = {'enabled': quality_enabled is True, 'status': 'NOT_REQUIRED',
              'source': str(path), 'source_sha256': sha(path), 'last_completion_check': None}
    if quality_enabled is not True:
        return result
    result['status'] = 'UNKNOWN'
    try:
        content = path.read_bytes()
        result['source_sha256'] = hashlib.sha256(content).hexdigest()
        for line_number, line in enumerate(content.decode('utf-8').splitlines(), 1):
            if not line.strip():
                continue
            event = json.loads(line)
            if isinstance(event, dict) and event.get('type') == 'completion_check':
                result['last_completion_check'] = {'line': line_number, 'at': event.get('at'),
                                                   'repairs': event.get('repairs'), 'result': event.get('result')}
    except (OSError, ValueError, UnicodeError) as e:
        result['reason'] = type(e).__name__ + ': completion ledger unavailable or incomplete'
        return result
    last = result['last_completion_check']
    if last is None:
        result['reason'] = 'No completion_check event recorded'
        return result
    check = last['result'] if isinstance(last['result'], dict) else {}
    if check.get('passed') is True:
        result['status'] = 'PASSED'
    elif check.get('passed') is False:
        result['status'] = 'FAILED'
    else:
        result['reason'] = 'Last completion_check lacks an explicit boolean passed'
    return result


def make_report(plan, stages, controller_status, controller_error=None):
    run, suite = native(plan['run_directory']), native(plan['suite'])
    tasks = (load(suite / 'tasks.json', {}) or {}).get('tasks', [])
    selected = set(plan['selected_task_ids'])
    tasks = [t for t in tasks if t['id'] in selected]
    summary = load(run / 'summary.json', [])
    summary_by_id = {r['task']: r for r in summary if isinstance(r, dict) and 'task' in r} if isinstance(summary, list) else {}
    try:
        check_trace = trace_function(plan['report_core'])
        core_error = None
    except Exception as e:
        check_trace = None
        core_error = type(e).__name__ + ': report_core unavailable'
    rows = []
    for task in tasks:
        task_dir = run / task['id']
        meta = load(task_dir / 'meta.json', {})
        receipt = summary_by_id.get(task['id'], meta)
        status = receipt.get('status', 'not_started')
        evaluation = load(task_dir / 'evaluation.json', receipt.get('evaluation', {})) or {}
        manual = evaluation.get('manual_status', 'NOT_REVIEWED' if task.get('rubric', {}).get('manual_required') else 'NOT_REQUIRED')
        terminal = status in TERMINAL
        gate = public_contract_gate(task_dir, meta.get('quality_enabled', receipt.get('quality_enabled')))
        accepted = status == 'finished' and evaluation.get('status') in {'PASS', 'AUTOMATED_PASS_REVIEW_REQUIRED'} and gate['status'] in {'PASSED', 'NOT_REQUIRED'}
        try:
            trace = check_trace(task_dir / 'trace', terminal) if check_trace else {'health': 'NOT_VERIFIED', 'issues': [core_error]}
        except Exception as e:
            trace = {'health': 'NOT_VERIFIED', 'issues': [type(e).__name__ + ': trace inspection failed']}
        rows.append({'task_id': task['id'], 'process_status': status, 'exit_code': receipt.get('exit_code'),
                     'elapsed_seconds': receipt.get('elapsed_seconds'), 'terminal': terminal,
                     'evaluation_status': evaluation.get('status', 'NOT_RUN'),
                     'public_contract_status': gate['status'], 'public_contract': gate,
                     'automated_acceptance': accepted,
                     'failed_checks': [c for c in evaluation.get('checks', []) if c.get('passed') is not True],
                     'manual_status': manual, 'manual_required': task.get('rubric', {}).get('manual_required', []),
                     'trace': trace, 'meta_sha256': sha(task_dir / 'meta.json'),
                     'evaluation_sha256': sha(task_dir / 'evaluation.json'), 'workspace': meta.get('workspace')})
    process_counts = dict(sorted(Counter(r['process_status'] for r in rows).items()))
    evaluation_counts = dict(sorted(Counter(r['evaluation_status'] for r in rows).items()))
    automated_pass = sum(r['automated_acceptance'] for r in rows)
    failed = sum(r['process_status'] in {'timeout', 'execution_failed', 'runner_error', 'aborted'} or r['evaluation_status'] == 'FAIL' or r['public_contract_status'] == 'FAILED' for r in rows)
    unknown_gates = sum(r['public_contract_status'] == 'UNKNOWN' for r in rows)
    pending_manual = sum(bool(r['manual_required']) and r['manual_status'] not in {'PASS', 'PASSED', 'ACCEPTED'} for r in rows)
    complete = bool(rows) and all(r['terminal'] for r in rows)
    if controller_status == 'runner_finished':
        status = 'COMPLETED_WITH_FAILURES' if failed else 'COMPLETED_UNVERIFIED' if unknown_gates else 'COMPLETED_MANUAL_PENDING' if complete and pending_manual else 'COMPLETED' if complete else 'INCOMPLETE'
    else:
        status = controller_status.upper()
    return {'schema_version': 1, 'reporter_version': '1.1.0', 'generated_at': now(), 'phase': plan['phase'], 'status': status,
            'scope': plan['scope'], 'selected_task_ids': plan['selected_task_ids'], 'skipped_task_ids': plan['skipped_task_ids'],
            'full_suite_task_count': plan['full_suite_task_count'],
            'controller_status': controller_status, 'controller_error': controller_error,
            'run_directory': plan['run_directory'], 'snapshot_manifest_sha256': sha(run / 'snapshot/manifest.json'),
            'model_runner_invocations': sum(s['stage'] == 'runner' for s in stages),
            'automatic_retries': 0, 'stages': stages,
            'criteria': {'evaluator_sha256': plan['evaluator_sha256'], 'oracle_sha256': plan['oracle_sha256']},
            'summary': {'expected_tasks': len(rows), 'terminal_tasks': sum(r['terminal'] for r in rows),
                        'process_status': process_counts, 'evaluation_status': evaluation_counts,
                        'automated_pass': automated_pass, 'failed_or_timed_out': failed,
                        'public_contract_status': dict(sorted(Counter(r['public_contract_status'] for r in rows).items())),
                        'public_contract_unknown': unknown_gates,
                        'manual_pending': pending_manual,
                        'trace_health': dict(sorted(Counter(r['trace']['health'] for r in rows).items()))},
            'tasks': rows,
            'interpretation': 'One current-harness cohort, not a causal comparison or automatic human acceptance.'}


def run_pipeline(plan, command_runner=execute_command):
    if plan['plan_only']:
        return {'status': 'PLAN_ONLY', 'executed_commands': 0, 'plan': plan}
    # Fail before snapshotting user files or running any helper. Native compose
    # is performed per task again before the trusted broker is launched.
    if not plan.get('isolated_profile'):
        raise ValueError('A clean --isolated-profile is required; no live profile import is allowed')
    if not (Path(plan['install_root']) / 'staging-receipt.json').is_file():
        raise ValueError('Only an explicitly staged candidate install may run controlled evals')
    if not plan.get('budget_policy') or not plan.get('budget_ledger'):
        raise ValueError('Explicit --budget-policy and --budget-ledger are required before snapshot or execution')
    sys.path.insert(0,str(HERE.parent))
    from control.admission import read_policy
    read_policy(plan['budget_policy'])
    run = native(plan['run_directory'])
    run.mkdir(parents=True, exist_ok=False)  # Never reuse an earlier attempt.
    atomic_json(run / 'plan.json', plan)
    stages, state, error = [], 'configuration_failed', None
    try:
        tasks = (load(Path(plan['suite']) / 'tasks.json', {}) or {}).get('tasks', [])
        if len(tasks) != 18 or len({t['id'] for t in tasks}) != 18:
            raise ValueError('Qualified suite requires 18 unique tasks')
        if not plan['selected_task_ids'] or not set(plan['selected_task_ids']).issubset({t['id'] for t in tasks}):
            raise ValueError('Selected task set is empty or invalid')
        if plan['evaluator_sha256'] != EVALUATOR_SHA256 or plan['oracle_sha256'] != ORACLE_SHA256:
            raise ValueError('Qualified evaluator/oracle identity differs; no model run allowed')
        for required in plan['required_files']:
            if not native(required).is_file():
                raise ValueError('Required check component missing: ' + required)
        trace_function(plan['report_core'])
        for stage in plan['commands']:
            if stage['stage'] == 'runner' and (sha(Path(plan['suite']) / 'evaluate.py') != EVALUATOR_SHA256
                                             or sha(Path(plan['suite']) / 'private/oracles.json') != ORACLE_SHA256):
                raise ValueError('Criteria changed before model execution')
            state = stage['stage'] + '_running'
            entry = {'stage': stage['stage'], 'started_at': now(), 'status': 'running'}
            stages.append(entry)
            atomic_json(run / 'controller.json', {'status': state, 'stages': stages})
            try:
                entry.update(command_runner(stage, run))
            except subprocess.TimeoutExpired:
                entry.update(returncode=124, error='stage timeout')
            if entry.get('returncode') == 0 and stage['stage'] == 'snapshot' and not (run / 'snapshot/manifest.json').is_file():
                entry.update(returncode=1, error='Snapshot manifest missing after successful command')
            if entry.get('returncode') == 0 and stage['stage'] == 'preflight':
                receipt = load(run / 'preflight.stdout.log', {})
                if receipt.get('status') != 'passed' or receipt.get('network_used') is not False or receipt.get('global_installs') is not False:
                    entry.update(returncode=1, error='Offline preflight success receipt missing or invalid')
                else:
                    atomic_json(run / 'preflight-receipt.json', receipt)
            entry.update(finished_at=now(), status='finished' if entry.get('returncode') == 0 else 'failed')
            atomic_json(run / 'controller.json', {'status': state, 'stages': stages})
            if entry.get('returncode') != 0:
                state = stage['stage'] + '_failed'
                break
        else:
            state = 'runner_finished'
    except BaseException as e:
        error = type(e).__name__ + ': ' + str(e)
        state = 'interrupted' if isinstance(e, KeyboardInterrupt) else state.replace('_running', '_failed')
    finally:
        try:
            report = make_report(plan, stages, state, error)
        except Exception as e:
            # Preserve controller evidence even when an interrupted/corrupt
            # task receipt cannot be parsed into the normal report.
            report = {'schema_version': 1, 'generated_at': now(), 'phase': plan['phase'],
                      'status': 'REPORT_FAILED', 'controller_status': state, 'controller_error': error,
                      'report_error': type(e).__name__ + ': ' + str(e), 'stages': stages,
                      'model_runner_invocations': sum(s['stage'] == 'runner' for s in stages),
                      'summary': {'verification': 'NOT_VERIFIED'}, 'tasks': []}
        atomic_json(run / 'report.json', report)
        atomic_json(run / 'controller.json', {'status': state, 'stages': stages, 'error': error})
        append_history(plan['history_path'], {'at': now(), 'type': 'check_finished', 'phase': plan['phase'],
                                             'status': report['status'], 'report_path': str(Path(plan['run_directory']) / 'report.json'),
                                             'report_sha256': sha(run / 'report.json'), 'summary': report['summary'],
                                             'model_runner_invocations': report['model_runner_invocations']})
    return report


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--install-root', type=Path)
    p.add_argument('--phase')
    p.add_argument('--workers', type=int, choices=[1, 2], default=2)
    p.add_argument('--only', nargs='+', help='Diagnostic task subset; default runs all 18 tasks')
    p.add_argument('--plan', '--dry-run', dest='plan', action='store_true')
    p.add_argument('--runtime', type=Path)
    p.add_argument('--isolated-profile', type=Path, help='Prepared clean package.json, cordis.patch.json and AGENTS.md')
    p.add_argument('--budget-policy', type=Path, help='Explicit immutable budget limits and per-run reservations')
    p.add_argument('--budget-ledger', type=Path, help='Shared controller-owned ledger across evaluation phases')
    p.add_argument('--suite', type=Path)
    p.add_argument('--quality-module', type=Path)
    p.add_argument('--workspace-root', type=Path)
    p.add_argument('--task-workspaces-root', type=Path, help='Private materialized-task root, distinct from snapshot source')
    p.add_argument('--runs-root', type=Path, help='Neutral records root; default ~/.ghostmetal/evals/records')
    p.add_argument('--payload-root', type=Path)
    p.add_argument('--snapshot-helper', type=Path)
    p.add_argument('--runner', type=Path)
    p.add_argument('--report-core', type=Path)
    return p


def main(argv=None):
    args = parser().parse_args(argv)
    plan = build_plan(args)
    result = run_pipeline(plan)
    if args.plan:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    print(json.dumps({'phase': plan['phase'], 'status': result['status'],
                      'report': str(Path(plan['run_directory']) / 'report.json'), 'summary': result['summary']}, ensure_ascii=False))
    return 0 if result['status'] in {'COMPLETED', 'COMPLETED_MANUAL_PENDING'} else 1


if __name__ == '__main__':
    raise SystemExit(main())
