import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {resolveQualityRuntime,runtimeShellPrefix,configuredShell,qualityStateHome} from '../runtime-config.mjs';
import {createRuntimeReadiness} from '../runtime-state.mjs';

async function temporary(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-quality-portable-'));t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-quality-portable-'));await fs.rm(root,{recursive:true,force:true});});return root;}

test('quality explicit runtime overrides package defaults and keeps platform separators',async t=>{
  const root=await temporary(t),chosen=path.join(root,'chosen-python');
  const runtime=resolveQualityRuntime({runtime:{python:chosen,nodeModules:'explicit-modules'}},{installRoot:root,environment:{},platform:'linux',resourceRoot:null});
  assert.equal(runtime.python,chosen);assert.equal(runtime.nodeModules,'explicit-modules');
  assert.equal(runtime.pythonLibs,[path.join(root,'tools/quality-runtime/python-libs'),path.join(root,'tools/python-libs')].join(':'));
  assert.equal(runtime.preflight,path.join(root,'tools/quality-runtime/preflight.py'));
  assert.equal(qualityStateHome({DSH_HOME:root}),root);
});

test('invalid or missing runtime remains a diagnostic failure, never implicit readiness',async t=>{
  const root=await temporary(t),manifest=path.join(root,'runtime.json');await fs.writeFile(manifest,'invalid JSON');
  const runtime=resolveQualityRuntime({runtimeFile:manifest},{installRoot:root,environment:{},resourceRoot:null});
  const readiness=createRuntimeReadiness(runtime);await readiness.start();
  assert.equal(readiness.snapshot().ready,false);assert.equal(readiness.snapshot().error.code,'ARTIFACT_RUNTIME_CONFIG_INVALID');
  await assert.rejects(readiness.requireReady(),/CONFIG_INVALID/);
});

test('artifact shell setup keeps PowerShell and POSIX syntax distinct',()=>{
  assert.ok(configuredShell('pwsh'));assert.ok(configuredShell('bash'));assert.equal(configuredShell('unknown'),false);
  assert.match(runtimeShellPrefix('pwsh'),/\$env:DSH_PYTHON/);
  assert.match(runtimeShellPrefix('bash'),/export PYTHONPATH="\$DSH_PYTHON_LIBS"/);
  assert.doesNotMatch(runtimeShellPrefix('bash'),/\$env:/);
  assert.throws(()=>runtimeShellPrefix('unknown'),/Unsupported/);
});
