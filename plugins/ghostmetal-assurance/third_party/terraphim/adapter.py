"""Read-only, source-citing adapter around target-qualified terraphim-grep.

The adapter creates a bounded normalized projection of allowlisted text files,
then delegates retrieval to the real native binary. It never synthesizes answers.
Unicode casefold and e/yo folding are explicit adapter transformations; there is
no claim that upstream implements Russian lemmatization.
"""
from __future__ import annotations

import argparse
import hashlib
import fnmatch
import json
import os
import platform
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import sys
import unicodedata

VERSION = '1.21.14'
TEXT_SUFFIXES = {'.md', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.log', '.py', '.js', '.mjs', '.ts', '.c', '.cpp', '.h', '.yml', '.yaml', '.toml'}
EXCLUDED_DIRS = {'.git', 'node_modules', '.venv', 'venv', 'secrets', '.ssh', '.codex', '.claude'}
EXCLUDED_FILES = ('.env*', '*credentials*', 'auth.json', '*private-key*', '*secret*')
SECRET_LIKE = re.compile(r'''(?:(?<![A-Za-z0-9_-])gm1_[A-Za-z0-9_-]{10,4092}(?![A-Za-z0-9_-])|\b(?:sk|ghp|github_pat|hf|xoxb|xoxp)[-_][A-Za-z0-9_-]{20,}|\b(?:api[-_ ]?key|authorization|secret|access[-_ ]?token|password)\b\s*[:=]\s*["']?[A-Za-z0-9_/.+:-]{8,})''', re.IGNORECASE)


class BackendError(ValueError):
    pass


def binary_pin():
    machine = platform.machine().lower()
    architecture = {'amd64':'x64', 'x86_64':'x64', 'aarch64':'arm64', 'arm64':'arm64'}.get(machine, machine)
    target = sys.platform + '-' + architecture
    manifest = json.loads(Path(__file__).with_name('binary-pins.json').read_text(encoding='utf-8'))
    pin = manifest.get('targets', {}).get(target)
    if manifest.get('schemaVersion') != 1 or not pin:
        raise BackendError('BINARY_TARGET_UNQUALIFIED:' + target)
    if pin.get('version') != VERSION or not re.fullmatch('[0-9a-f]{64}', pin.get('sha256', '')):
        raise BackendError('BINARY_PIN_MANIFEST_INVALID')
    return pin


def normalize(text: str) -> str:
    return unicodedata.normalize('NFKC', text).casefold().replace('ё', 'е')


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class TerraphimBackend:
    def __init__(self, binary, allowed_roots, state_dir, *, aliases=None, timeout_s=15,
                 max_files=1000, max_file_bytes=2_000_000, max_total_bytes=20_000_000,
                 runner=None):
        self.binary = Path(binary).resolve(strict=True)
        self.pin = binary_pin()
        if digest(self.binary.read_bytes()) != self.pin['sha256']:
            raise BackendError('BINARY_HASH_MISMATCH')
        self.roots = [Path(root).resolve(strict=True) for root in allowed_roots]
        if not self.roots or not all(root.is_dir() for root in self.roots):
            raise BackendError('ALLOWED_ROOTS_MUST_BE_EXISTING_DIRECTORIES')
        self.state = Path(state_dir).resolve()
        if any(self.state.is_relative_to(root) or root.is_relative_to(self.state) for root in self.roots):
            raise BackendError('STATE_DIRECTORY_MUST_BE_SEPARATE_FROM_SOURCE_ROOTS')
        self.state.mkdir(parents=True, exist_ok=True)
        self.aliases = {}
        for term, alternatives in (aliases or {}).items():
            if not isinstance(term,str) or not isinstance(alternatives,list) or not all(isinstance(x,str) for x in alternatives):
                raise BackendError('ALIASES_MUST_MAP_STRINGS_TO_STRING_LISTS')
            group = sorted({normalize(term), *(normalize(x) for x in alternatives)})
            if len(group) > 8 or any(not x or len(x) > 500 for x in group):
                raise BackendError('ALIAS_GROUP_OUT_OF_BOUNDS')
            for key in group:
                self.aliases[key] = group
        self.timeout_s = min(max(float(timeout_s), 0.1), 60)
        self.max_files = max_files
        self.max_file_bytes = max_file_bytes
        self.max_total_bytes = max_total_bytes
        self.runner = runner or subprocess.run

    def _inside(self, path):
        return any(path.is_relative_to(root) for root in self.roots)

    def _sources(self, requested_paths):
        selected = [Path(p).resolve(strict=True) for p in (requested_paths or self.roots)]
        if not all(self._inside(path) for path in selected):
            raise BackendError('PATH_OUTSIDE_ALLOWED_ROOTS')
        paths = set()
        for selected_path in selected:
            candidates = []
            if selected_path.is_dir():
                for parent, dirs, files in os.walk(selected_path, followlinks=False):
                    # Prune junctions/symlinks before traversal, not after reading files.
                    dirs[:] = [name for name in dirs if name.lower() not in EXCLUDED_DIRS
                               and self._inside((Path(parent)/name).resolve(strict=True))]
                    candidates.extend(Path(parent)/name for name in files)
            else:
                candidates = [selected_path]
            for path in candidates:
                if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
                    continue
                if any(fnmatch.fnmatch(path.name.lower(), pattern) for pattern in EXCLUDED_FILES):
                    continue
                resolved = path.resolve(strict=True)
                if not self._inside(resolved):
                    continue  # Symlinks/junctions escaping roots are never projected.
                paths.add(resolved)
        total, records, warnings = 0, [], []
        for path in sorted(paths, key=str):
            if len(records) >= self.max_files:
                raise BackendError('CORPUS_FILE_LIMIT_EXCEEDED')
            if path.stat().st_size > self.max_file_bytes:
                raise BackendError('SOURCE_FILE_TOO_LARGE')
            data = path.read_bytes()
            total += len(data)
            if total > self.max_total_bytes:
                raise BackendError('CORPUS_BYTE_LIMIT_EXCEEDED')
            try:
                text = data.decode('utf-8-sig')
            except UnicodeDecodeError:
                continue  # This adapter deliberately does not guess legacy encodings.
            if '\0' in text:
                continue
            if SECRET_LIKE.search(text):
                warnings.append('SECRET_LIKE_CONTENT_SKIPPED:'+str(path))
                continue
            records.append({'path':path, 'sha256':digest(data), 'text':text})
        return records, warnings

    def _env(self, projection):
        # No inherited API credentials, routing config or user home directories.
        keys = ('SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS')
        env = {key:os.environ[key] for key in keys if key in os.environ}
        isolated = projection.parent/'home'
        isolated.mkdir(exist_ok=True)
        for key in ('USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP'):
            env[key] = str(isolated)
        env['RUST_LOG'] = 'error'
        env['HTTP_PROXY'] = env['HTTPS_PROXY'] = env['ALL_PROXY'] = 'http://127.0.0.1:9'
        env['NO_PROXY'] = ''
        return env

    def search(self, query, *, paths=None, limit=10):
        if not isinstance(query, str) or not query.strip() or len(query) > 500:
            raise BackendError('QUERY_OUT_OF_BOUNDS')
        limit = min(max(int(limit), 1), 50)
        normalized = normalize(query.strip())
        queries = self.aliases.get(normalized, [normalized])
        sources, warnings = self._sources(paths)
        source_index = {}
        projection = Path(tempfile.mkdtemp(prefix='projection-', dir=self.state)).resolve()
        started = time.monotonic()
        calls, hits = [], {}
        snapshot = digest('\n'.join(str(x['path'])+'\0'+x['sha256'] for x in sources).encode())
        try:
            # Explicit empty local thesaurus bypasses upstream's parent-directory
            # .terraphim/config discovery, even though search-only disables LLMs.
            thesaurus = projection/'thesaurus.json'
            thesaurus.write_text(json.dumps({'name':'default','data':{}}), encoding='utf-8')
            for index, record in enumerate(sources):
                projected = projection/f'{index:06d}.txt'
                projected.write_text(normalize(record['text']), encoding='utf-8', newline='')
                source_index[projected.name] = record
            env = self._env(projection)
            for expanded in queries:
                remaining = self.timeout_s-(time.monotonic()-started)
                if remaining <= 0:
                    raise BackendError('SEARCH_TIMEOUT')
                args = [str(self.binary), '--search-only', '--json', '--haystack', 'code',
                        '--thesaurus', str(thesaurus), '--max-results', str(limit), '--paths', str(projection), '--', expanded]
                try:
                    proc = self.runner(args, cwd=projection, env=env, capture_output=True,
                                       text=True, encoding='utf-8', errors='replace',
                                       timeout=remaining, shell=False)
                except subprocess.TimeoutExpired as error:
                    raise BackendError('SEARCH_TIMEOUT') from error
                calls.append({'query':expanded, 'exit_code':proc.returncode})
                if proc.returncode != 0:
                    raise BackendError('NATIVE_SEARCH_FAILED')
                try:
                    result = json.loads(proc.stdout)
                except (ValueError, TypeError) as error:
                    raise BackendError('INVALID_NATIVE_JSON') from error
                if result.get('answer') is not None or result.get('stats', {}).get('rlm_latency_ms') is not None:
                    raise BackendError('UNEXPECTED_SYNTHESIS')
                for chunk in result.get('chunks', []):
                    reported = Path(chunk.get('source',''))
                    located = (projection/reported).resolve()
                    if not located.is_relative_to(projection) or located.name not in source_index:
                        raise BackendError('NATIVE_RESULT_OUTSIDE_PROJECTION')
                    source = source_index[located.name]
                    start, end = chunk.get('line_start'), chunk.get('line_end')
                    if not isinstance(start,int) or not isinstance(end,int) or start<1 or end<start:
                        raise BackendError('NATIVE_RESULT_WITHOUT_LINE_LOCATOR')
                    original_lines = source['text'].splitlines()
                    if end > len(original_lines):
                        raise BackendError('NATIVE_RESULT_BAD_LINE_LOCATOR')
                    if digest(source['path'].read_bytes()) != source['sha256']:
                        warnings.append('SOURCE_CHANGED_DURING_SEARCH:'+str(source['path']))
                        continue
                    key = (str(source['path']), start, end)
                    hits[key] = {
                        'path':str(source['path']), 'source_uri':source['path'].as_uri(),
                        'line_start':start, 'line_end':end,
                        'snippet':'\n'.join(original_lines[start-1:end]),
                        'source_sha256':source['sha256'],
                        'native_score':chunk.get('relevance_score'),
                        'matched_query':expanded,
                    }
            ordered = sorted(hits.values(), key=lambda hit:(-(hit['native_score'] or 0),hit['path'],hit['line_start']))[:limit]
            return {
                'backend':'terraphim-native', 'version':VERSION,
                'status':'partial' if warnings else 'ok', 'query':query,
                'expanded_queries':queries, 'hits':ordered, 'warnings':sorted(set(warnings)),
                'provenance':{'binary_sha256':self.pin['sha256'],'corpus_snapshot_sha256':snapshot,
                              'normalization':'NFKC + Unicode casefold + ё→е; explicit aliases only',
                              'source_files':len(sources),'search_only':True,'llm_enabled':False},
                'native_calls':calls, 'elapsed_ms':round((time.monotonic()-started)*1000,1),
            }
        finally:
            # Only the exact temporary child under the intended state dir is removed.
            if projection.is_relative_to(self.state) and projection.name.startswith('projection-'):
                shutil.rmtree(projection)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--query', required=True)
    parser.add_argument('--path', action='append')
    parser.add_argument('--limit', type=int, default=10)
    args=parser.parse_args()
    config=json.loads(Path(args.config).read_text(encoding='utf-8'))
    backend=TerraphimBackend(**config)
    print(json.dumps(backend.search(args.query,paths=args.path,limit=args.limit),ensure_ascii=False))


if __name__=='__main__':
    try:
        main()
    except (BackendError, OSError, ValueError) as error:
        print(json.dumps({'backend':'terraphim-native','status':'error','error':str(error),'hits':[]},ensure_ascii=False))
        raise SystemExit(2)
