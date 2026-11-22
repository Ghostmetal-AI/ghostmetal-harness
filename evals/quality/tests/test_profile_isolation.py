"""Profile admission tests use temporary synthetic configuration only."""
import json
import os
import shutil
import subprocess
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

QUALITY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(QUALITY))
from profile_isolation import load_prepared_profile, validate_config
import runtime_support
import runner
import check
import prepare_profile


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='gm-profile-isolation-')
        self.root = Path(self.temp.name).resolve()
        self.run = self.root / 'runs/case'
        self.workspace = self.root / 'workspace/case'
        self.install = self.root / 'install'
        self.profile = self.root / 'prepared'
        self.profile.mkdir()
        (self.profile / 'AGENTS.md').write_text('Synthetic clean instructions')
        (self.profile / 'package.json').write_text(json.dumps({'dsh':{'profile':{'bundles':['synthetic-fixture']}}}))
        (self.profile / 'cordis.patch.json').write_text('[]')

    def tearDown(self):
        self.temp.cleanup()

    def validate(self, value):
        validate_config(value, writable_roots=[self.run, self.workspace], resource_roots=[self.install])

    def test_live_state_path_regressions_are_blocked(self):
        for key in ('statusPath', 'imageCacheRoot', 'outputPath', 'configPath', 'databasePath', 'unknownPath'):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'path'):
                self.validate({'id':'synthetic-plugin', 'config':{key:str(self.root / 'production/state.json')}})
        self.validate({'config':{'statusPath':str(self.run / 'state.json'), 'allowedRoots':[str(self.workspace)]}})

    def test_code_resources_do_not_authorize_mutable_install_paths(self):
        self.validate({'name':str(self.install / 'plugins/test/index.js')})
        with self.assertRaisesRegex(ValueError, 'mutable path'):
            self.validate({'config':{'statusPath':str(self.install / 'state.json')}})
        with self.assertRaisesRegex(ValueError, 'absolute path'):
            self.validate({'config':{'unknown':str(self.install / 'unknown')}})

    def test_commands_interpolation_and_dynamic_values_are_not_assumed_safe(self):
        for value in ({'command':'arbitrary command'}, {'python':'${OTHER_HOME}/python'},
                      {'property':{'$expression':'arbitrary()'}}, {'apiKey':'synthetic-secret'}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.validate(value)

    def test_template_instantiation_preserves_input_and_records_digests(self):
        source = [{'id':'fixture','config':{'stateDir':'${EVAL_HOME}/state', 'allowedRoots':['${EVAL_WORKSPACE}']}}]
        (self.profile / 'cordis.patch.json').write_text(json.dumps(source))
        result = load_prepared_profile(self.profile, run=self.run, workspace=self.workspace, install=self.install)
        self.assertEqual(result['patch'][0]['config']['stateDir'], str(self.run / 'home') + '/state')
        self.assertEqual(len(result['input_sha256']), 3)
        self.assertEqual(json.loads((self.profile / 'cordis.patch.json').read_text()), source)
        self.assertFalse(self.run.exists())

    def test_exact_native_data_bindings_do_not_allow_executable_expressions(self):
        value = {'id':'headless-runner','name':'@deepseek-ai/dsh-headless',
                 'config':{'task':{'$expression':'ctx.headlessStartup.task'}}}
        self.validate(value)
        value['config']['task']['$expression'] += '; arbitrary()'
        with self.assertRaisesRegex(ValueError,'unqualified'):
            self.validate(value)
        value['config']['task']['$expression'] = 'ctx.headlessStartup.task'
        value['id'] = 'untrusted-plugin'
        with self.assertRaisesRegex(ValueError,'unqualified'):
            self.validate(value)
        self.validate({'personaPrefix':'You are powered by {{model}}.', 'path':':memory:'})
        with self.assertRaisesRegex(ValueError,'mutable path'):
            self.validate({'root':'../../production'})

    def test_junction_or_symlink_escape_is_rejected(self):
        self.run.mkdir(parents=True)
        outside = self.root / 'outside'
        outside.mkdir()
        link = self.run / 'linked-state'
        try:
            runtime_support.link_directory(outside, link)
            with self.assertRaisesRegex(ValueError, 'mutable path'):
                self.validate({'stateDir':str(link / 'new-state')})
        finally:
            if link.exists():
                link.rmdir() if os.name == 'nt' else link.unlink()

    def test_missing_profile_fails_before_materialization_or_model(self):
        args = SimpleNamespace(runs_root=self.root / 'runs', phase='p', isolated_profile=None, budget_policy=None)
        task = {'id':'case'}
        with patch.object(runner,'SHORT',self.root / 'workspaces'), patch.object(runner,'read_policy',return_value={}), patch.object(runner,'broker_launch') as broker:
            with self.assertRaisesRegex(ValueError, 'isolated-profile'):
                runner.execute(task,args,{})
        broker.assert_not_called()
        self.assertFalse((self.root / 'runs').exists())

    def test_pipeline_refuses_live_install_before_snapshot(self):
        plan = {'plan_only':False, 'isolated_profile':str(self.profile), 'install_root':str(self.install)}
        with patch.object(check,'execute_command') as command:
            with self.assertRaisesRegex(ValueError,'staged candidate'):
                check.run_pipeline(plan,command)
        command.assert_not_called()

    def test_clean_native_generator_has_explicit_scope_and_no_user_import(self):
        destination = self.root / 'generated'
        result = prepare_profile.prepare(destination,provider='synthetic-provider',model='synthetic-model')
        prepared = load_prepared_profile(destination,run=self.run,workspace=self.workspace,install=self.install)
        entries = {entry['id']:entry for entry in prepared['patch']}
        self.assertIn('diagnostic-only',result['scope'])
        self.assertEqual(entries['agent-default-model']['config']['model'],'synthetic-model')
        self.assertTrue(entries['session-title-llm']['disabled'])
        self.assertTrue(entries['compaction-basic']['disabled'])
        self.assertEqual(entries['agent-instructions']['config']['projectRootMarkers'],['.gm-eval-root'])
        self.assertFalse(json.loads((destination/'PROFILE-SCOPE.json').read_text())['fullHarnessQualified'])
        with self.assertRaises(FileExistsError):
            prepare_profile.prepare(destination,provider='synthetic-provider',model='synthetic-model')


@unittest.skipUnless(os.environ.get('GM_NATIVE_PROFILE_CANDIDATE'), 'Native compose needs an explicitly staged runtime candidate')
class NativeProfileTests(unittest.TestCase):
    def test_native_composed_profile_passes_path_admission_without_model_call(self):
        candidate = Path(os.environ['GM_NATIVE_PROFILE_CANDIDATE']).resolve(strict=True)
        source = QUALITY.parents[1]
        self.assertTrue(candidate.is_relative_to(source / '.build/runtime'))
        self.assertTrue((candidate / 'staging-receipt.json').is_file())
        with tempfile.TemporaryDirectory(prefix='eval-admission-',dir=candidate) as temporary:
            root = Path(temporary).resolve()
            run,workspace = root/'run',root/'workspace'
            workspace.mkdir()
            (workspace/'.gm-eval-root').touch()
            prepare_profile.prepare(root/'prepared',provider='synthetic-provider',model='synthetic-model')
            prepared = load_prepared_profile(root/'prepared',run=run,workspace=workspace,install=candidate)
            home = run/'home'
            profile = home/'profiles/headless'
            profile.mkdir(parents=True)
            (home/'AGENTS.md').write_text(prepared['instructions'],encoding='utf-8')
            (home/'cordis.patch.yml').write_text(json.dumps(prepared['patch']),encoding='utf-8')
            (profile/'package.json').write_text(json.dumps(prepared['package']),encoding='utf-8')
            (profile/'cordis.yml').write_text('[]')
            (profile/'cordis.patch.yml').write_text('[]')
            output = run/'composed-config.json'
            result = runtime_support.run_owned([shutil.which('node'),str(source/'scripts/runtime/profile.mjs'),
                'compose','--install-root',str(candidate),'--home',str(home),'--profile','headless','--output',str(output)],
                stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=45,
                env=runtime_support.process_environment('controller',home=home),text=True)
            self.assertEqual(result.returncode,0,result.stderr)
            composed = json.loads(output.read_text(encoding='utf-8'))
            validate_config(composed['entries'],writable_roots=[run,workspace],resource_roots=[candidate])
            self.assertEqual(composed['provenance']['mode'],'native-composed-config')
            model = next(entry for entry in composed['entries'] if entry['id']=='agent-default-model')
            self.assertEqual(model['config']['model'],'synthetic-model')
            self.assertFalse(list(home.glob('sessions/*.jsonl')),'Compose must never execute a model turn')


if __name__ == '__main__':
    unittest.main()
