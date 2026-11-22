"""Synthetic secondary-search regressions. No production corpus is read."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ADAPTER = Path(__file__).resolve().parents[1] / 'third_party/terraphim/adapter.py'
spec = importlib.util.spec_from_file_location('gm_test_terraphim_adapter', ADAPTER)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gm-search-regression-')
        self.root = Path(self.temp.name)
        self.corpus = self.root / 'corpus'
        self.corpus.mkdir()
        self.binary = self.root / 'synthetic-binary'
        self.binary.write_bytes(b'NOT_EXECUTED_SYNTHETIC_NATIVE_FIXTURE')
        self.pin = patch.object(adapter, 'binary_pin', return_value={'sha256':hashlib.sha256(self.binary.read_bytes()).hexdigest()})
        self.pin.start()
        self.config = {'binary': self.binary, 'allowed_roots': [self.corpus],
                       'state_dir': self.root / 'state', 'runner': self.native_stub}

    def tearDown(self):
        self.pin.stop()
        self.temp.cleanup()

    def native_stub(self, args, **kwargs):
        self.assertIn('--search-only', args)
        self.assertIn('--thesaurus', args)
        thesaurus = Path(args[args.index('--thesaurus')+1])
        self.assertTrue(thesaurus.is_relative_to(Path(kwargs['cwd'])))
        self.assertEqual(json.loads(thesaurus.read_text(encoding='utf-8')), {'name':'default','data':{}})
        self.assertFalse(kwargs['shell'])
        self.assertFalse(any('KEY' in key or 'TOKEN' in key or 'SECRET' in key for key in kwargs['env']))
        query = args[-1]
        chunks = []
        for source in sorted(Path(kwargs['cwd']).glob('*.txt')):
            for line, text in enumerate(source.read_text(encoding='utf-8').splitlines(), 1):
                if query in text:
                    chunks.append({'source': source.name, 'line_start': line, 'line_end': line, 'relevance_score': 1})
        return subprocess.CompletedProcess(args, 0, json.dumps({'chunks': chunks, 'answer': None, 'stats': {}}), '')

    def test_standalone_gm_token_is_not_projected_or_returned(self):
        synthetic = 'gm1_' + 'SYNTHETIC_ONLY_' * 3
        (self.corpus / 'ordinary-notes.md').write_text('Private marker\n' + synthetic, encoding='utf-8')
        result = adapter.TerraphimBackend(**self.config).search('private marker')
        self.assertEqual(result['hits'], [])
        self.assertEqual(result['status'], 'partial')
        self.assertTrue(any('SECRET_LIKE_CONTENT_SKIPPED:' in warning for warning in result['warnings']))
        self.assertNotIn(synthetic, json.dumps(result))
        self.assertFalse(list((self.root / 'state').glob('projection-*')))

    def test_allowed_source_keeps_original_case_lines_and_hash(self):
        source = self.corpus / 'notes.md'
        source.write_text('Строка 1\nЁмкость буфера\n', encoding='utf-8')
        before = source.read_bytes()
        result = adapter.TerraphimBackend(**self.config).search('емкость')
        self.assertEqual(result['hits'][0]['snippet'], 'Ёмкость буфера')
        self.assertEqual(result['hits'][0]['line_start'], 2)
        self.assertEqual(result['hits'][0]['source_sha256'], hashlib.sha256(before).hexdigest())
        self.assertEqual(source.read_bytes(), before)

    def test_exact_alias_remains_explicit(self):
        (self.corpus / 'notes.md').write_text('Нейраминидаза\n', encoding='utf-8')
        result = adapter.TerraphimBackend(**self.config, aliases={'сиалидаза': ['нейраминидаза']}).search('СИАЛИДАЗА')
        self.assertEqual(result['hits'][0]['snippet'], 'Нейраминидаза')
        self.assertEqual(set(result['expanded_queries']), {'сиалидаза', 'нейраминидаза'})

    def test_oversize_query_is_rejected_before_projection(self):
        backend = adapter.TerraphimBackend(**self.config)
        with self.assertRaisesRegex(adapter.BackendError, 'QUERY_OUT_OF_BOUNDS'):
            backend.search('x' * 501)
        self.assertFalse(list((self.root / 'state').glob('projection-*')))
        self.assertEqual(backend.search('x' * 500)['status'], 'ok')

    def test_source_escape_and_binary_tamper_are_rejected(self):
        outside = self.root / 'outside.txt'
        outside.write_text('SYNTHETIC_OUTSIDE')
        with self.assertRaisesRegex(adapter.BackendError, 'PATH_OUTSIDE_ALLOWED_ROOTS'):
            adapter.TerraphimBackend(**self.config).search('outside', paths=[outside])
        self.binary.write_bytes(b'CHANGED')
        with self.assertRaisesRegex(adapter.BackendError, 'BINARY_HASH_MISMATCH'):
            adapter.TerraphimBackend(**self.config)

    def test_timeout_cleans_projection(self):
        def timeout(args, **kwargs):
            raise subprocess.TimeoutExpired(args, kwargs['timeout'])
        with self.assertRaisesRegex(adapter.BackendError, 'SEARCH_TIMEOUT'):
            adapter.TerraphimBackend(**{**self.config, 'runner': timeout}).search('query')
        self.assertFalse(list((self.root / 'state').glob('projection-*')))


@unittest.skipUnless(os.environ.get('GM_TERRAPHIM_BINARY'), 'Native qualification requires explicit GM_TERRAPHIM_BINARY')
class NativeAdapterTests(unittest.TestCase):
    def test_pinned_native_retrieval_and_secret_exclusion(self):
        binary = Path(os.environ['GM_TERRAPHIM_BINARY']).resolve(strict=True)
        self.assertEqual(hashlib.sha256(binary.read_bytes()).hexdigest(), adapter.binary_pin()['sha256'])
        with tempfile.TemporaryDirectory(prefix='gm-search-native-') as temporary:
            root = Path(temporary)
            corpus = root / 'corpus'
            corpus.mkdir()
            (corpus / 'good.md').write_text('Нейраминидаза\n', encoding='utf-8')
            (corpus / 'excluded.md').write_text('SYNTHETIC_EXCLUDED\ngm1_' + 'Z' * 32, encoding='utf-8')
            backend = adapter.TerraphimBackend(binary=binary, allowed_roots=[corpus], state_dir=root / 'state',
                                               aliases={'сиалидаза': ['нейраминидаза']})
            result = backend.search('сиалидаза')
            self.assertEqual(result['hits'][0]['snippet'], 'Нейраминидаза')
            self.assertEqual(backend.search('SYNTHETIC_EXCLUDED')['hits'], [])
            self.assertFalse(list((root / 'state').glob('projection-*')))


class BinaryQualificationTests(unittest.TestCase):
    def test_unqualified_target_is_not_checked_against_windows_hash(self):
        with patch.object(adapter.sys, 'platform', 'linux'), patch.object(adapter.platform, 'machine', return_value='aarch64'):
            with self.assertRaisesRegex(adapter.BackendError, 'BINARY_TARGET_UNQUALIFIED:linux-arm64'):
                adapter.binary_pin()
        with patch.object(adapter.sys, 'platform', 'win32'), patch.object(adapter.platform, 'machine', return_value='AMD64'):
            self.assertEqual(adapter.binary_pin()['version'], '1.21.14')


if __name__ == '__main__':
    unittest.main()
