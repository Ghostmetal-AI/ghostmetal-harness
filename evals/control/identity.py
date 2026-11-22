"""Hash exact run inputs and outputs. No prompt or fixture text is retained."""
import hashlib
import json
from pathlib import Path


IDENTITY_FIELDS = {'schema', 'task_sha256', 'inputs_sha256', 'harness_sha256', 'model', 'settings', 'evaluator_sha256', 'rubric_sha256'}


def valid_sha(value):
    return isinstance(value, str) and len(value) == 64 and all(c in '0123456789abcdef' for c in value)


def valid_identity(identity):
    if not isinstance(identity, dict) or set(identity) != IDENTITY_FIELDS | {'fingerprint'}:
        return False
    if type(identity['schema']) is not int or identity['schema'] != 1:
        return False
    if any(not valid_sha(identity[key]) for key in IDENTITY_FIELDS if key.endswith('_sha256')):
        return False
    try:
        return valid_sha(identity['fingerprint']) and identity['fingerprint'] == digest(canonical({key: identity[key] for key in IDENTITY_FIELDS}))
    except (TypeError, ValueError):
        return False


def linked(path):
    return path.is_symlink() or bool(getattr(path.lstat(), 'st_file_attributes', 0) & 0x400)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode('utf-8')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def tree_identity(root):
    root = Path(root).absolute()
    if linked(root):
        raise ValueError('INPUT_SYMLINK_REFUSED')
    root = root.resolve()
    if not root.is_dir():
        raise ValueError('INPUT_DIRECTORY_REQUIRED')
    files = []
    entries = sorted(root.rglob('*'), key=lambda path: path.relative_to(root).as_posix())
    for path in entries:
        if linked(path):
            raise ValueError('INPUT_SYMLINK_REFUSED')
        if path.is_file():
            before = path.stat()
            content = path.read_bytes()
            after = path.stat()
            if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                raise ValueError('INPUT_CHANGED_DURING_HASH')
            files.append({'path': path.relative_to(root).as_posix(), 'sha256': digest(content), 'bytes': len(content)})
    if entries != sorted(root.rglob('*'), key=lambda path: path.relative_to(root).as_posix()):
        raise ValueError('INPUT_CHANGED_DURING_HASH')
    return {'sha256': digest(canonical(files)), 'files': files}


def run_identity(*, task_prompt, input_root, harness_sha256, model, settings, evaluator_sha256, rubric_sha256):
    for value in (harness_sha256, evaluator_sha256, rubric_sha256):
        if not valid_sha(value):
            raise ValueError('SHA256_REQUIRED')
    if not isinstance(model, str) or not model:
        raise ValueError('MODEL_REQUIRED')
    # Callers must supply non-secret model parameters only.
    allowed = {'temperature', 'top_p', 'max_tokens', 'reasoning_effort', 'seed', 'provider', 'executor_version'}
    if not isinstance(settings, dict) or set(settings) - allowed:
        raise ValueError('UNRECOGNIZED_IDENTITY_SETTING')
    value = {'schema': 1, 'task_sha256': digest(task_prompt.encode('utf-8')),
             'inputs_sha256': tree_identity(input_root)['sha256'], 'harness_sha256': harness_sha256,
             'model': model, 'settings': settings, 'evaluator_sha256': evaluator_sha256, 'rubric_sha256': rubric_sha256}
    return {'fingerprint': digest(canonical(value)), **value}


def acceptance_receipt(identity, output_root, *, status, run_id):
    if not valid_identity(identity):
        raise ValueError('INVALID_RUN_IDENTITY')
    if not isinstance(run_id, str) or not run_id.strip() or len(run_id) > 200:
        raise ValueError('INVALID_RUN_ID')
    if status not in ('passed', 'failed', 'unknown', 'not_checked', 'timeout'):
        raise ValueError('INVALID_ACCEPTANCE_STATUS')
    return {'schema': 1, 'run_id': run_id, 'fingerprint': identity['fingerprint'],
            'outputs': tree_identity(output_root), 'status': status}


def reusable(receipt, identity, output_root, *, expected_run_id=None):
    # Legacy/missing fields, unknown judgments and modified outputs never pass.
    # Receipts are trusted evaluator records, not cryptographic attestations.
    if not isinstance(receipt, dict) or not valid_identity(identity):
        return False
    return (type(receipt.get('schema')) is int and receipt.get('schema') == 1 and receipt.get('status') == 'passed'
            and isinstance(receipt.get('run_id'), str) and bool(receipt['run_id'].strip())
            and (expected_run_id is None or receipt['run_id'] == expected_run_id)
            and receipt.get('fingerprint') == identity['fingerprint']
            and receipt.get('outputs') == tree_identity(output_root))
