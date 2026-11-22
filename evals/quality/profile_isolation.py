"""Fail-closed eval profile admission, not an OS sandbox.

Only an explicitly prepared clean profile is accepted. Native composition is
checked again before the broker starts; active user configuration is never
copied. Unknown absolute paths and dynamic expressions need qualification.
"""
import hashlib
import json
import ntpath
import os
from pathlib import Path
import re

MUTABLE_KEYS = frozenset(key.lower() for key in (
    'stateDir', 'dataDir', 'traceDir', 'evidenceRoot', 'validationRoot',
    'databasePath', 'memoryPath', 'statusPath', 'outputPath', 'imageCacheRoot',
    'cacheDir', 'cacheRoot', 'outputDir', 'logDir', 'logPath', 'configPath',
    'stateDirectory', 'dataDirectory', 'historyPath', 'sessionRoot',
    'sessionsDir', 'attachmentsDir', 'contractFile', 'cwd', 'workingDirectory',
    'projectPath', 'allowedRoots', 'defaultPaths', 'roots',
    'root', 'path', 'workspaceRoot', 'additionalWritableRoots',
))
RESOURCE_KEYS = frozenset(key.lower() for key in (
    'python', 'pythonLibs', 'nodeModules', 'preflight', 'nodePath', 'harnessBin',
    'pluginRoot', 'skillDirs', 'customSkillDirs', 'name',
))
COMMAND_KEYS = {'command', 'shellcommand', 'shellprefix', 'startupscript'}
SECRET_KEYS = {'apikey', 'api_key', 'accesstoken', 'authorization', 'password'}
PROFILE_FILES = ('package.json', 'cordis.patch.json', 'AGENTS.md')


def _known_data_expression(value, key, plugin):
    """Native bindings with no user-path lookup or arbitrary JavaScript eval."""
    if set(value) != {'$expression'} or not isinstance(value['$expression'], str):
        return False
    expression = value['$expression']
    if plugin == ('headless-runner', '@deepseek-ai/dsh-headless') and key in {'task', 'sessionId', 'json'}:
        # The broker's fixed argv supplies these values (stdin task, fresh
        # session, --json). This is a data binding, never a config path.
        return expression == 'ctx.headlessStartup.' + key
    shell_plugins = {
        ('bash-sandbox', '@deepseek-ai/dsh-bash-sandbox'),
        ('pwsh-sandbox', '@deepseek-ai/dsh-pwsh-sandbox'),
        ('tool-bash', '@deepseek-ai/dsh-tool-bash'),
        ('tool-pwsh', '@deepseek-ai/dsh-tool-pwsh'),
    }
    return (plugin in shell_plugins and key == 'disabled'
            and expression in {"process.platform === 'win32'", "process.platform !== 'win32'"})


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _inside(value, roots):
    # resolve() follows existing symlink/junction parents for absent leaf paths.
    try:
        if not Path(value).is_absolute():
            return False  # A foreign-OS absolute spelling is not a local path.
        path = Path(value).resolve()
        return any(path.is_relative_to(Path(root).resolve()) for root in roots)
    except (OSError, ValueError):
        return False


def _absolute(value):
    return Path(value).is_absolute() or ntpath.isabs(value)


def validate_config(value, *, writable_roots, resource_roots, label='config', key='', _plugin=None):
    """Reject undeclared write locations and unevaluated executable config.

    This checks configuration intent. It does not contain arbitrary plugin or
    model tool code; that requires a separate OS boundary.
    """
    key_lower = key.lower()
    if isinstance(value, dict):
        if '$expression' in value:
            if _known_data_expression(value, key, _plugin):
                return
            raise ValueError(f'{label}: dynamic configuration expression is unqualified')
        if isinstance(value.get('id'), str) and isinstance(value.get('name'), str):
            _plugin = (value['id'], value['name'])
        for child_key, child in value.items():
            validate_config(child, writable_roots=writable_roots,
                            resource_roots=resource_roots, label=f'{label}.{child_key}', key=child_key, _plugin=_plugin)
    elif isinstance(value, list):
        for index, child in enumerate(value):
            validate_config(child, writable_roots=writable_roots,
                            resource_roots=resource_roots, label=f'{label}[{index}]', key=key, _plugin=_plugin)
    elif isinstance(value, str) and value:
        if '${' in value:
            raise ValueError(f'{label}: unresolved configuration interpolation')
        if key_lower in SECRET_KEYS:
            raise ValueError(f'{label}: serialized credential is not allowed')
        if key_lower in COMMAND_KEYS:
            raise ValueError(f'{label}: executable configuration requires separate qualification')
        values = value.split(os.pathsep) if key_lower == 'pythonlibs' else [value]
        for part in values:
            if not part:
                continue
            if key_lower in MUTABLE_KEYS:
                if key_lower == 'path' and part == ':memory:':
                    continue
                if not _absolute(part) or not _inside(part, writable_roots):
                    raise ValueError(f'{label}: mutable path escapes the eval directories')
            elif _absolute(part):
                roots = (*writable_roots, *resource_roots) if key_lower in RESOURCE_KEYS else writable_roots
                if not _inside(part, roots):
                    raise ValueError(f'{label}: unqualified absolute path')


def load_prepared_profile(directory, *, run, workspace, install):
    if not directory:
        raise ValueError('A clean --isolated-profile is required; live profiles must not be copied')
    directory = Path(directory).resolve(strict=True)
    files = {}
    for name in PROFILE_FILES:
        source = directory / name
        if not source.is_file() or not source.resolve().is_relative_to(directory):
            raise ValueError(f'Prepared profile is missing a regular local file: {name}')
        files[name] = source.read_text(encoding='utf-8-sig')
    replacements = {'${EVAL_RUN}': str(run), '${EVAL_HOME}': str(run / 'home'),
                    '${EVAL_WORKSPACE}': str(workspace), '${EVAL_INSTALL}': str(install)}

    def instantiate(value):
        if isinstance(value, str):
            for token, path in replacements.items():
                value = value.replace(token, path)
            return value
        if isinstance(value, list):
            return [instantiate(item) for item in value]
        if isinstance(value, dict):
            return {key: instantiate(item) for key, item in value.items()}
        return value

    package = instantiate(json.loads(files['package.json']))
    patch = instantiate(json.loads(files['cordis.patch.json']))
    if not isinstance(patch, list):
        raise ValueError('Prepared cordis.patch.json must be an explicit plugin patch list')
    bundles = package.get('dsh', {}).get('profile', {}).get('bundles')
    if not isinstance(bundles, list) or not bundles or not all(isinstance(x, str) and x for x in bundles):
        raise ValueError('Prepared profile must declare nonempty native bundles')
    for name, value in [('package', package), ('patch', patch)]:
        validate_config(value, writable_roots=[run, workspace], resource_roots=[install], label=name)
    return {'package': package, 'patch': patch, 'instructions': files['AGENTS.md'],
            'source': str(directory), 'input_sha256': {name: digest(directory / name) for name in PROFILE_FILES}}
