"""Synthetic process/profile regression tests; no provider or private suite reads."""
import json
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch, Mock

QUALITY = Path(__file__).resolve().parents[1]
ROOT = QUALITY.parents[1]
sys.path.insert(0, str(QUALITY))
import runtime_support as support
import check
import runner


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gm-eval-runtime-')
        self.root = Path(self.temp.name).resolve()

    def tearDown(self):
        self.temp.cleanup()

    def test_only_trusted_broker_gets_gm_key(self):
        source = {'PATH': os.environ.get('PATH', ''), 'GHOSTMETAL_API_KEY': 'synthetic-gm',
                  'OTHER_API_KEY': 'synthetic-other', 'AWS_SESSION_TOKEN': 'synthetic-aws',
                  'NODE_OPTIONS': '--require untrusted.js', 'PYTHONPATH': 'untrusted',
                  'HTTPS_PROXY': 'http://synthetic-proxy', 'HOME': str(self.root / 'personal')}
        for role in ('controller', 'preflight', 'evaluator', 'broker'):
            env = support.process_environment(role, source, home=self.root / 'isolated')
            self.assertEqual('GHOSTMETAL_API_KEY' in env, role == 'broker')
            self.assertEqual('HTTPS_PROXY' in env, role == 'broker')
            for denied in ('OTHER_API_KEY', 'AWS_SESSION_TOKEN', 'NODE_OPTIONS', 'PYTHONPATH'):
                self.assertNotIn(denied, env)
            self.assertEqual(env['HOME'], str(self.root / 'isolated'))
            for variable in ('TEMP', 'TMP', 'TMPDIR'):
                self.assertEqual(env[variable], str(self.root / 'isolated/tmp'))
                self.assertTrue(Path(env[variable]).is_dir())
        with self.assertRaises(ValueError):
            support.process_environment('unknown', source)

    def test_controller_subprocess_observes_role_boundary(self):
        program = "import os,json;print(json.dumps({'gm': 'GHOSTMETAL_API_KEY' in os.environ,'other': 'OTHER_API_KEY' in os.environ}))"
        with patch.dict(os.environ, {'GHOSTMETAL_API_KEY': 'synthetic-gm', 'OTHER_API_KEY': 'synthetic-other'}):
            for stage in ('snapshot', 'preflight', 'runner'):
                result = check.execute_command({'stage': stage, 'argv': [sys.executable, '-c', program],
                                                'timeout_seconds': 10}, self.root)
                self.assertEqual(result['returncode'], 0)
                output = json.loads((self.root / (stage + '.stdout.log')).read_text(encoding='utf-8'))
                self.assertEqual(output, {'gm': stage == 'runner', 'other': False})

    def test_empty_memory_does_not_copy_synthetic_production_data(self):
        production = self.root / 'production.sqlite'
        production.write_bytes(b'SYNTHETIC_PRODUCTION_MEMORY_SENTINEL')
        home = self.root / 'eval-home'
        home.mkdir()
        seed = support.prepare_empty_memory(home)
        self.assertEqual(seed['kind'], 'empty')
        self.assertFalse(seed['production_memory_copied'])
        database = Path(seed['database'])
        self.assertFalse(database.exists())
        node = shutil.which('node')
        self.assertIsNotNone(node, 'Node is required to verify the real memory schema')
        store = ROOT / 'plugins/ghostmetal-memory/store.mjs'
        program = ("import {pathToFileURL} from 'node:url';"
                   "const {MemoryStore}=await import(pathToFileURL(process.argv[1]).href);"
                   "const store=new MemoryStore({databasePath:process.argv[2]});"
                   "console.log(JSON.stringify(store.db.prepare('SELECT count(*) AS count FROM memories').get()));"
                   "store.db.close();")
        result = support.run_owned([node, '--input-type=module', '-e', program, str(store), str(database)],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15,
                                   env=support.process_environment('evaluator'), text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['count'], 0)
        self.assertEqual(production.read_bytes(), b'SYNTHETIC_PRODUCTION_MEMORY_SENTINEL')
        with self.assertRaises(FileExistsError):
            support.prepare_empty_memory(home)

    def test_lock_excludes_other_process_and_releases(self):
        lock = self.root / 'runner.lock'
        program = ("import sys;sys.path.insert(0,sys.argv[1]);from runtime_support import file_lock;"
                   "\ntry:\n with file_lock(sys.argv[2]): print('acquired')"
                   "\nexcept RuntimeError: print('busy')")
        def probe():
            return subprocess.run([sys.executable, '-B', '-c', program, str(QUALITY), str(lock)],
                                  capture_output=True, text=True, timeout=10,
                                  env=support.process_environment('evaluator'))
        with support.file_lock(lock):
            result = probe()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), 'busy')
        self.assertEqual(probe().stdout.strip(), 'acquired')

    def test_timeout_stops_owned_child_before_delayed_write(self):
        marker = self.root / 'should-not-exist'
        child = "import time,pathlib,sys,signal;signal.signal(signal.SIGTERM,signal.SIG_IGN);time.sleep(2);pathlib.Path(sys.argv[1]).write_text('orphan')"
        program = ("import subprocess,sys,time,signal;signal.signal(signal.SIGTERM,signal.SIG_IGN);subprocess.Popen([sys.executable,'-c',sys.argv[1],sys.argv[2]],"
                   "creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0));time.sleep(30)")
        with self.assertRaises(subprocess.TimeoutExpired):
            support.run_owned([sys.executable, '-c', program, child, str(marker)],
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=0.3,
                              env=support.process_environment('evaluator'))
        time.sleep(2.2)
        self.assertFalse(marker.exists(), 'A child survived the bounded eval timeout')

    def test_posix_force_cleanup_does_not_probe_and_always_drains_and_closes(self):
        for signal_error in (None, ProcessLookupError()):
            with self.subTest(signal_error=type(signal_error).__name__):
                process = Mock(pid=123)
                process.stdin,process.stdout,process.stderr = io.BytesIO(),io.BytesIO(),io.BytesIO()
                process.communicate.return_value = (b'captured',b'')
                with patch.object(support.os,'name','posix'), \
                     patch.object(support.os,'killpg',side_effect=signal_error,create=True) as killpg, \
                     patch.object(support.signal,'SIGKILL',9,create=True):
                    self.assertEqual(support.stop_process_tree(process),(b'captured',b''))
                killpg.assert_called_once_with(123,9)
                process.communicate.assert_called_once_with(timeout=15)
                self.assertTrue(all(stream.closed for stream in (process.stdin,process.stdout,process.stderr)))

    def test_posix_signal_permission_failure_is_reported_after_direct_child_cleanup(self):
        process = Mock(pid=123)
        process.stdin,process.stdout,process.stderr = io.BytesIO(),io.BytesIO(),io.BytesIO()
        process.poll.return_value = None
        process.communicate.return_value = (b'captured',b'')
        with patch.object(support.os,'name','posix'), \
             patch.object(support.os,'killpg',side_effect=PermissionError('synthetic denied'),create=True), \
             patch.object(support.signal,'SIGKILL',9,create=True):
            with self.assertRaisesRegex(RuntimeError,'termination failed') as failure:
                support.stop_process_tree(process)
        self.assertIsInstance(failure.exception.__cause__,PermissionError)
        process.kill.assert_called_once()
        process.communicate.assert_called_once_with(timeout=15)
        self.assertTrue(all(stream.closed for stream in (process.stdin,process.stdout,process.stderr)))

    def test_timeout_keeps_captured_output(self):
        program = "import sys,time;print('SYNTHETIC_OUTPUT',flush=True);print('SYNTHETIC_ERROR',file=sys.stderr,flush=True);time.sleep(30)"
        with self.assertRaises(subprocess.TimeoutExpired) as failure:
            support.run_owned([sys.executable,'-c',program],timeout=1,
                              stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                              env=support.process_environment('evaluator'))
        self.assertIn(b'SYNTHETIC_OUTPUT',failure.exception.output)
        self.assertIn(b'SYNTHETIC_ERROR',failure.exception.stderr)

    def test_pipe_drain_failure_is_reported_after_reap_and_close(self):
        process = Mock(pid=123)
        process.stdin,process.stdout,process.stderr = io.BytesIO(),io.BytesIO(),io.BytesIO()
        process.poll.return_value = None
        process.communicate.side_effect = subprocess.TimeoutExpired('synthetic-child',15)
        with patch.object(support.os,'name','posix'), patch.object(support.os,'killpg',create=True), \
             patch.object(support.signal,'SIGKILL',9,create=True):
            with self.assertRaises(subprocess.TimeoutExpired):
                support.stop_process_tree(process)
        process.kill.assert_called_once()
        process.wait.assert_called_once_with(timeout=5)
        self.assertTrue(all(stream.closed for stream in (process.stdin,process.stdout,process.stderr)))

    def test_directory_alias_is_scoped_and_source_unchanged(self):
        source = self.root / 'source'
        source.mkdir()
        (source / 'fixture.txt').write_text('synthetic')
        link = self.root / 'alias'
        try:
            support.link_directory(source, link)
            self.assertEqual((link / 'fixture.txt').read_text(), 'synthetic')
            self.assertEqual((source / 'fixture.txt').read_text(), 'synthetic')
        finally:
            if link.exists():
                self.assertEqual(link.parent.resolve(), self.root)
                if os.name == 'nt':
                    link.rmdir()  # Junction only; never recursively delete source.
                else:
                    link.unlink()

    def test_portable_broker_requires_key_and_uses_explicit_install(self):
        install = self.root / 'install'
        cli = install / 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js'
        cli.parent.mkdir(parents=True)
        cli.write_text('// synthetic CLI; never invoked')
        workspace = self.root / 'workspace'
        workspace.mkdir()
        (workspace / 'TASK.txt').write_text('synthetic task')
        run = self.root / 'run'
        with self.assertRaisesRegex(RuntimeError, 'trusted launcher'):
            support.broker_launch(install, {'nodePath': 'node'}, run, workspace, {})
        launch = support.broker_launch(install, {'nodePath': 'node'}, run, workspace,
                                       {'GHOSTMETAL_API_KEY': 'synthetic-only'})
        self.assertEqual(launch['input'], b'synthetic task')
        self.assertEqual(launch['env']['DSH_HOME'], str(run / 'home'))
        self.assertNotIn('synthetic-only', ' '.join(launch['argv']))
        self.assertEqual(Path(launch['argv'][1]), cli)

    def test_runner_defaults_and_memory_seed_have_no_personal_paths(self):
        self.assertEqual(runner.INSTALL, ROOT)
        self.assertEqual(runner.SHORT, support.default_records_root().parent / 'workspaces')
        source = (QUALITY / 'runner.py').read_text(encoding='utf-8')
        self.assertNotIn("databases/home-gm/memory/memory.sqlite", source)
        self.assertNotIn('C:/Users/', source)

    def test_complete_runner_with_synthetic_cli_and_evaluator(self):
        """Real child processes, fake task/model/evaluator; no real suite is read."""
        install = self.root / 'install'
        cli = install / 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js'
        cli.parent.mkdir(parents=True)
        cli.write_text("const fs=require('node:fs');let input='';process.stdin.on('data',c=>input+=c);"
                       "process.stdin.on('end',()=>{fs.writeFileSync('outputs/result.txt',input);console.log('SYNTHETIC_RUN');});")
        (install / 'deployment.json').write_text(json.dumps({'nodePath': shutil.which('node')}))
        snapshot = self.root / 'snapshot'
        prepared = self.root / 'prepared-profile'
        prepared.mkdir()
        (prepared / 'AGENTS.md').write_text('Synthetic clean instructions')
        (prepared / 'cordis.patch.json').write_text('[{"id":"agent-default-model","config":{"model":"test-model","provider":"synthetic"}}]',encoding='utf-8')
        (prepared / 'package.json').write_text(json.dumps({'dsh':{'profile':{'bundles':['synthetic-fixture']}}}))
        # No snapshot/databases directory exists: a real DB cannot be copied.
        suite = self.root / 'synthetic-suite'
        (suite / 'private').mkdir(parents=True)
        (suite / 'private/oracles.json').write_text('{}')
        (suite / 'materialize_task.py').write_text(
            "def materialize(task, workspace):\n"
            " workspace.mkdir(parents=True,exist_ok=False)\n"
            " (workspace/'inputs').mkdir();(workspace/'outputs').mkdir()\n"
            " (workspace/'TASK.txt').write_text('Synthetic prompt')\n")
        (suite / 'evaluate.py').write_text(
            "import json,os,sys,pathlib\n"
            "output=pathlib.Path(sys.argv[sys.argv.index('--output')+1])\n"
            "workspace=pathlib.Path(sys.argv[sys.argv.index('--workspace')+1])\n"
            "good=(workspace/'outputs/result.txt').read_text()=='Synthetic prompt'\n"
            "output.write_text(json.dumps({'status':'PASS' if good else 'FAIL','has_key':'GHOSTMETAL_API_KEY' in os.environ}))\n")
        runtime = self.root / 'runtime/runtime-env.json'
        runtime.parent.mkdir()
        (runtime.parent / 'file-manifest.json').write_text('{}')
        budget_policy=self.root/'budget-policy.json'
        budget_policy.write_text(json.dumps({'schema':1,'model':'test-model','settings':{},
          'limits':{'max_rollouts':1,'max_improvers':0,'max_tokens':100,'max_credit_units':100},
          'reservation':{'tokens':100,'credit_units':100}}))
        args = SimpleNamespace(runs_root=self.root / 'runs', phase='synthetic', suite=suite,
                               snapshot=snapshot, quality=False, quality_module=self.root / 'unused',
                               runtime=runtime, timeout=15, isolated_profile=prepared, synthetic_fixture=True,
                               budget_policy=budget_policy,budget_ledger=self.root/'budget.sqlite')
        task = {'id':'synthetic_case','domain':'code','holdout':False,'expected_outputs':['result.txt']}
        with patch.object(runner, 'INSTALL', install), patch.object(runner, 'SHORT', self.root / 'workspaces'), \
             patch.dict(os.environ, {'GHOSTMETAL_API_KEY':'synthetic-key-never-sent'}):
            result = runner.execute(task, args, {'python':sys.executable,'pythonLibs':''})
        self.assertEqual(result['status'], 'finished')
        self.assertEqual(result['evaluation']['status'], 'PASS')
        self.assertFalse(result['evaluation']['has_key'])
        self.assertFalse(result['memory_seed']['production_memory_copied'])
        self.assertFalse(result['os_sandbox'])
        meta = json.loads((args.runs_root / args.phase / task['id'] / 'meta.json').read_text(encoding='utf-8'))
        self.assertEqual(meta['memory_seed']['kind'], 'empty')
        self.assertTrue(meta['profile_admission']['synthetic_fixture'])
        self.assertEqual(meta['budget']['operation']['state'],'unknown')
        self.assertEqual(meta['budget']['operation']['tokens'],100)
        receipt=json.loads((args.runs_root/args.phase/task['id']/'acceptance-receipt.json').read_text(encoding='utf-8'))
        self.assertEqual(receipt['status'],'passed')
        self.assertEqual(receipt['fingerprint'],meta['run_identity']['fingerprint'])
        self.assertEqual((args.runs_root / args.phase / task['id'] / 'home/AGENTS.md').read_text(encoding='utf-8'), 'Synthetic clean instructions')
        self.assertNotIn('synthetic-key-never-sent', json.dumps(meta))
        for link in ((args.runs_root / args.phase / task['id'] / 'workspace'),
                     (args.runs_root / args.phase / task['id'] / 'home/profiles/headless/node_modules')):
            if os.name == 'nt':
                link.rmdir()
            else:
                link.unlink()


if __name__ == '__main__':
    unittest.main()
