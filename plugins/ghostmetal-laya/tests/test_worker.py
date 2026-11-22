import hashlib
import importlib.util
import pathlib
import tempfile
import unittest
import zipfile
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("laya_worker", pathlib.Path(__file__).parent.parent / "worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

class IntegrityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="gm-laya-integrity-")
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        self.site = self.root / "runtime" / "site-packages"
        self.site.mkdir(parents=True)
        self.addCleanup(patch.stopall)
        patch.object(worker.sysconfig, "get_path", return_value=str(self.site)).start()

    def wheel(self, name="synthetic/code.py", content=b"# harmless fixture\n"):
        archive = self.root / "wheel.whl"
        with zipfile.ZipFile(archive, "w") as target:
            target.writestr(name, content)
        return {"runtimes": {"test": {"assets": [{"path": "wheel.whl", "sha256": hashlib.sha256(archive.read_bytes()).hexdigest()}]}}}

    def test_extracted_runtime_matches_the_pinned_wheel_not_a_mutable_receipt(self):
        pins = self.wheel()
        code = self.site / "synthetic" / "code.py"
        code.parent.mkdir()
        code.write_bytes(b"# harmless fixture\n")
        worker.verify_runtime(self.root, pins, "test")
        code.write_bytes(b"# changed after install\n")
        with self.assertRaisesRegex(ValueError, "INSTALLED_RUNTIME_INTEGRITY_FAILED"):
            worker.verify_runtime(self.root, pins, "test")

    def test_modified_wheel_refused_before_parsing(self):
        pins = self.wheel()
        (self.root / "wheel.whl").write_bytes(b"corrupted")
        with self.assertRaisesRegex(ValueError, "WHEEL_INTEGRITY_FAILED"):
            worker.verify_runtime(self.root, pins, "test")

    def test_escaping_wheel_member_refused(self):
        pins = self.wheel("../escape.py")
        with self.assertRaisesRegex(ValueError, "UNSAFE_WHEEL_MEMBER"):
            worker.verify_runtime(self.root, pins, "test")

    def test_user_or_system_runtime_refused(self):
        pins = self.wheel()
        worker.sysconfig.get_path.return_value = str(self.root / "elsewhere")
        with self.assertRaisesRegex(ValueError, "RUNTIME_OUTSIDE_OWNED_ENVIRONMENT"):
            worker.verify_runtime(self.root, pins, "test")

    def test_original_checkpoint_unchanged_by_loader_view(self):
        source = self.root / "checkpoint" / "tokenizer" / "tokenizer_config.json"
        source.parent.mkdir(parents=True)
        content = b'{"extra_special_tokens":["fixture"]}'
        source.write_bytes(content)
        pins = {"checkpoint": {"assets": [{"path": "checkpoint/tokenizer/tokenizer_config.json", "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}]}}
        view, _ = worker.checkpoint_view(self.root, pins)
        (view / "tokenizer" / "tokenizer_config.json").write_bytes(b'{"derived":true}')
        self.assertEqual(source.read_bytes(), content)
        worker.checkpoint_view(self.root, pins)
        self.assertEqual((view / "tokenizer" / "tokenizer_config.json").read_bytes(), content)

if __name__ == "__main__":
    unittest.main()
