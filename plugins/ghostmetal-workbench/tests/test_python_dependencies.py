import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / 'plugins/ghostmetal-workbench/python_dependencies.py'
spec = importlib.util.spec_from_file_location('gm_deps', SOURCE)
deps = importlib.util.module_from_spec(spec); spec.loader.exec_module(deps)
spec = importlib.util.spec_from_file_location('gm_install', ROOT / 'scripts/python-workers/install_layer.py')
installer = importlib.util.module_from_spec(spec); spec.loader.exec_module(installer)
TARGET = {'win32':'win','darwin':'mac','linux':'linux'}[sys.platform] + '-' + ('arm64' if platform.machine().lower() in ('arm64','aarch64') else 'x64')


class LayerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gm-python-layer-')
        self.root = Path(self.temp.name).resolve()
        self.layer = self.root / 'runtime/gm-python-workers'
        self.site = self.layer / 'site-packages'
        self.site.mkdir(parents=True)
        self.file = self.site / 'fixture.py'; self.file.write_text('VALUE = "verified"\n')
        self.manifest = {'schema':1,'target':TARGET,'python':f'{sys.version_info.major}.{sys.version_info.minor}',
                         'files':[{'path':'site-packages/fixture.py','bytes':self.file.stat().st_size,'sha256':hashlib.sha256(self.file.read_bytes()).hexdigest()}]}
        self.write_manifest()

    def tearDown(self): self.temp.cleanup()
    def write_manifest(self): (self.layer/'manifest.json').write_text(json.dumps(self.manifest))

    def test_verified_inventory_is_usable(self): self.assertTrue(os.path.samefile(deps.verify_layer(self.layer),self.site))

    def test_tamper_missing_extra_and_duplicate_are_rejected(self):
        original=self.file.read_bytes(); self.file.write_bytes(b'x'*len(original))
        with self.assertRaisesRegex(RuntimeError,'INTEGRITY'):deps.verify_layer(self.layer)
        self.file.unlink()
        with self.assertRaisesRegex(RuntimeError,'INVENTORY'):deps.verify_layer(self.layer)
        self.file.write_bytes(original);extra=self.site/'extra.py';extra.write_text('pass')
        with self.assertRaisesRegex(RuntimeError,'INVENTORY'):deps.verify_layer(self.layer)
        extra.unlink();self.manifest['files']*=2;self.write_manifest()
        with self.assertRaisesRegex(RuntimeError,'INVENTORY'):deps.verify_layer(self.layer)

    def test_foreign_abi_rejected(self):
        self.manifest['python']='2.7';self.write_manifest()
        with self.assertRaisesRegex(RuntimeError,'TARGET'):deps.verify_layer(self.layer)

    def test_isolated_worker_uses_only_exact_layer(self):
        plugin=self.root/'app.asar.unpacked/dsh/plugins/ghostmetal-workbench';plugin.mkdir(parents=True)
        shutil.copyfile(SOURCE,plugin/'python_dependencies.py')
        poison=self.root/'poison';poison.mkdir();(poison/'fixture.py').write_text('raise RuntimeError("user path executed")')
        code='import importlib.util,sys;s=importlib.util.spec_from_file_location("gm",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.activate();import fixture;print(fixture.VALUE)'
        result=subprocess.run([sys.executable,'-I','-B','-c',code,str(plugin/'python_dependencies.py')],env={**os.environ,'PYTHONPATH':str(poison)},capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=15)
        self.assertEqual(result.returncode,0,result.stderr);self.assertEqual(result.stdout.strip(),'verified')
        (self.layer/'manifest.json').unlink()
        result=subprocess.run([sys.executable,'-I','-B','-c',code,str(plugin/'python_dependencies.py')],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=15)
        self.assertNotEqual(result.returncode,0)

    def test_wheel_install_retains_licenses_without_scripts_or_host_paths(self):
        cache=self.root/'cache';(cache/'wheels').mkdir(parents=True)
        wheel=cache/'wheels/fixture.whl'
        with zipfile.ZipFile(wheel,'w') as z:
            z.writestr('pypdfium2/__init__.py','VALUE=1\n')
            z.writestr('pypdfium2-1.dist-info/licenses/BUILD_LICENSES/pdfium.txt','synthetic public license')
            z.writestr('pypdfium2-1.data/scripts/unused','#!/host/python')
        pins={'schema':1,'targets':{TARGET:{'python':f'{sys.version_info.major}.{sys.version_info.minor}','assets':[{'path':'wheels/fixture.whl','bytes':wheel.stat().st_size,'sha256':hashlib.sha256(wheel.read_bytes()).hexdigest(),'package':'pypdfium2','version':'1','url':'https://example.invalid/wheel'}]}}}
        pinfile=self.root/'pins.json';pinfile.write_text(json.dumps(pins));dest=self.root/'installed'
        result=installer.install(pinfile,TARGET,cache,dest)
        self.assertEqual(result['licenses'],1);self.assertEqual(result['files'],2)
        self.assertTrue(os.path.samefile(deps.verify_layer(dest),dest/'site-packages'))


if __name__ == '__main__':unittest.main()
