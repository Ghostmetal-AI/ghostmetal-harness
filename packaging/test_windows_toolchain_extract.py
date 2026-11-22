import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
import unittest
import warnings
import zipfile

script = Path(__file__).resolve().parents[1] / 'scripts/desktop/extract-windows-toolchain.py'
spec = importlib.util.spec_from_file_location('gm_compiler_extract', script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
sha = lambda b: hashlib.sha256(b).hexdigest()


class CompilerExtraction(unittest.TestCase):
    def fixture(self, entries):
        owner = tempfile.TemporaryDirectory(prefix='gm-extract-test-')
        self.addCleanup(owner.cleanup)
        root = Path(owner.name)
        archive = root / 'compiler.zip'
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            with zipfile.ZipFile(archive, 'w') as z:
                for name, data in entries:
                    if isinstance(name, str):
                        # Preserve the adversarial raw filename on Windows;
                        # ZipInfo's constructor otherwise normalizes os.sep.
                        raw = zipfile.ZipInfo('placeholder')
                        raw.filename = name
                        raw.orig_filename = name
                        name = raw
                    z.writestr(name, data)
        rows = [{'file': 'bin/compiler.exe', 'bytes': 9, 'sha256': sha(b'synthetic')}]
        inventory = (json.dumps({'schema': 1, 'files': rows}, separators=(',', ':')) + '\n').encode()
        lock = root / 'pin.json'
        lock.write_text(json.dumps({'archive': {'bytes': archive.stat().st_size,
            'sha256': sha(archive.read_bytes()), 'root': 'compiler'},
            'inventory': {'files': 1, 'sha256': sha(inventory), 'file': 'gm-toolchain-inventory.json'}}))
        return root, archive, lock

    def test_valid_archive_and_new_directory_requirement(self):
        root, archive, lock = self.fixture([('compiler/bin/compiler.exe', b'synthetic')])
        output = root / 'out'
        self.assertEqual(module.stage(archive, output, lock)['status'], 'PINNED_COMPILER_EXTRACTED')
        self.assertEqual((output / 'compiler/bin/compiler.exe').read_bytes(), b'synthetic')
        with self.assertRaisesRegex(ValueError, 'OUTPUT_MUST_BE_NEW'):
            module.stage(archive, output, lock)

    def test_hash_mismatch_writes_nothing(self):
        root, archive, lock = self.fixture([('compiler/bin/compiler.exe', b'synthetic')])
        archive.write_bytes(archive.read_bytes() + b'changed')
        with self.assertRaisesRegex(ValueError, 'ARCHIVE_IDENTITY'):
            module.stage(archive, root / 'out', lock)
        self.assertFalse((root / 'out').exists())

    def test_unsafe_paths_duplicate_names_and_links_rejected_before_writes(self):
        link = zipfile.ZipInfo('compiler/link')
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        cases = [[('../outside', b'x')], [('compiler/../outside', b'x')],
                 [('compiler/file:stream', b'x')], [('compiler\\outside', b'x')],
                 [('compiler/X', b'x'), ('compiler/x', b'x')], [(link, b'outside')]]
        for entries in cases:
            with self.subTest(entries=str(entries)):
                root, archive, lock = self.fixture(entries)
                with self.assertRaisesRegex(ValueError, 'UNSAFE|DUPLICATE'):
                    module.stage(archive, root / 'out', lock)
                self.assertFalse((root / 'out').exists())


if __name__ == '__main__':
    unittest.main()
