"""Portable eval process hygiene. These helpers are NOT an OS sandbox.

The broker is trusted to call the provider. Evaluators and preflight processes
do not need provider credentials. DSH tool isolation is a separate boundary.
"""
from contextlib import contextmanager
import os
from pathlib import Path
import shutil
import signal
import subprocess

BASE_ENV = {
    'PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP',
    'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'HOME', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
    'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE',
}
BROKER_ENV = {'GHOSTMETAL_API_KEY', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY',
              'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'}


def process_environment(role, source=None, *, home=None, python_libs=None):
    if role not in {'broker', 'evaluator', 'controller', 'preflight'}:
        raise ValueError('Unknown eval process role')
    source = os.environ if source is None else source
    allowed = BASE_ENV | (BROKER_ENV if role == 'broker' else set())
    result = {key: value for key, value in source.items() if key.upper() in allowed}
    result.update(PYTHONUTF8='1', PYTHONIOENCODING='utf-8', PYTHONDONTWRITEBYTECODE='1')
    if python_libs:
        result['PYTHONPATH'] = str(python_libs)
    if home is not None:
        home = Path(home).resolve()
        for name in ('HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'):
            result[name] = str(home)
        # OS temporary files must not fall back to a shared user temp tree.
        temporary = home / 'tmp'
        temporary.mkdir(parents=True, exist_ok=True)
        for name in ('TEMP', 'TMP', 'TMPDIR'):
            result[name] = str(temporary)
    if role == 'preflight':
        result.update(PIP_NO_INDEX='1', PIP_DISABLE_PIP_VERSION_CHECK='1')
    return result


def default_records_root():
    return Path.home() / '.ghostmetal' / 'evals' / 'records'


@contextmanager
def file_lock(filename):
    filename = Path(filename)
    filename.parent.mkdir(parents=True, exist_ok=True)
    with filename.open('a+b') as lock:
        if os.fstat(lock.fileno()).st_size == 0:
            lock.write(b'0')
            lock.flush()
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            acquire = lambda: msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            release = lambda: msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            acquire = lambda: fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            release = lambda: fcntl.flock(lock.fileno(), fcntl.LOCK_UN)
        try:
            acquire()
        except OSError as error:
            raise RuntimeError('Another controlled eval is running; no duplicate jobs were launched') from error
        try:
            yield
        finally:
            lock.seek(0)
            release()


def process_options():
    return ({'creationflags': subprocess.CREATE_NO_WINDOW} if os.name == 'nt'
            else {'start_new_session': True})


def stop_process_tree(process):
    """Force-stop an owned session/group, drain its pipes, and reap its leader.

    This is timeout/abort cleanup, not a graceful shutdown. Avoid signal-zero
    polling: on macOS that probe can fail after TERM before wait() reaps the
    leader. An EPERM from actual termination remains a reported failure.
    """
    termination_error = None
    try:
        if os.name == 'nt':
            if process.poll() is None:
                result = subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                                        capture_output=True, env=process_environment('controller'),
                                        creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
                if result.returncode and process.poll() is None:
                    raise RuntimeError('Owned process tree termination failed')
        else:
            # start_new_session=True makes this PID the owned group ID. Send
            # KILL before reaping its leader; no TERM/probe/reuse window.
            os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass  # Already exited is safe, but we still must drain and reap below.
    except Exception as error:
        termination_error = error
        try:
            if process.poll() is None:
                process.kill()
        except OSError:
            pass  # Preserve the original tree error, then attempt reaping.
    try:
        output = process.communicate(timeout=15)
    except BaseException:
        # A detached process can retain a pipe despite tree termination. Reap
        # the direct child and report the drain failure, never report success.
        try:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=5)
        finally:
            raise
    finally:
        for stream in (process.stdin, process.stdout, process.stderr):
            if stream is not None and not stream.closed:
                try:
                    stream.close()
                except BrokenPipeError:
                    pass
    if termination_error is not None:
        raise RuntimeError('Owned process tree termination failed; direct child cleanup attempted') from termination_error
    return output


def run_owned(argv, *, timeout, input=None, **kwargs):
    """Bound an owned process tree, including timeout and caller interruption."""
    process = subprocess.Popen(argv, stdin=subprocess.PIPE if input is not None else None,
                               **process_options(), **kwargs)
    try:
        stdout, stderr = process.communicate(input=input, timeout=timeout)
        return subprocess.CompletedProcess(argv, process.returncode, stdout, stderr)
    except BaseException as error:
        stdout, stderr = stop_process_tree(process)
        if isinstance(error, subprocess.TimeoutExpired):
            # communicate() retries return the complete captured stream. Keep
            # the evidence on the original timeout, matching subprocess API.
            def as_bytes(value):
                return value.encode(process.encoding or 'utf-8', errors=process.errors or 'strict') if isinstance(value,str) else value
            if stdout is not None:
                error.output = as_bytes(stdout)
            if stderr is not None:
                error.stderr = as_bytes(stderr)
        raise


def link_directory(target, link):
    target, link = Path(target).resolve(strict=True), Path(link)
    if os.name == 'nt':
        powershell = shutil.which('pwsh') or shutil.which('powershell')
        if not powershell:
            raise RuntimeError('PowerShell is needed to create the local dependency junction')
        quote = lambda value: "'" + str(value).replace("'", "''") + "'"
        result = run_owned([powershell, '-NoProfile', '-NonInteractive', '-Command',
                            f'New-Item -ItemType Junction -Path {quote(link)} -Target {quote(target)} | Out-Null'],
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15,
                           env=process_environment('controller'))
        result.check_returncode()
    else:
        link.symlink_to(target, target_is_directory=True)


def prepare_empty_memory(home):
    """No production/snapshot argument exists: the plugin initializes its own DB."""
    directory = Path(home) / 'memory'
    directory.mkdir(exist_ok=False)
    return {'kind': 'empty', 'production_memory_copied': False,
            'database': str(directory / 'memory.sqlite')}


def runtime_modules(install):
    install = Path(install)
    # Fresh portable candidates use one root. Legacy layout is retained only
    # for the synthetic/diagnostic helper; runner admission requires staging.
    return install / ('node_modules' if (install / 'staging-receipt.json').is_file() else 'runtime/node_modules')


def broker_launch(install, deployment, run, workspace, source=None):
    install, run, workspace = Path(install), Path(run), Path(workspace)
    environment = process_environment('broker', source, home=run / 'home')
    environment['DSH_HOME'] = str(run / 'home')
    # The caller supplies the key only to the broker. Never source an installed
    # user credential-loader script: it can also import live settings/state.
    if not environment.get('GHOSTMETAL_API_KEY'):
        raise RuntimeError('A trusted launcher must supply GHOSTMETAL_API_KEY for eval broker execution')
    node = deployment.get('nodePath') or shutil.which('node')
    if not node:
        raise RuntimeError('Node runtime was not found')
    cli = runtime_modules(install) / '@deepseek-ai/dsh/lib/bin.js'
    if not cli.is_file():
        raise RuntimeError('Installed DSH CLI is missing')
    return {'argv': [str(node), str(cli), '--profile', 'headless', '--patch', str(run / 'overlay.json'), '--json', '-'],
            'env': environment, 'input': (workspace / 'TASK.txt').read_bytes()}
