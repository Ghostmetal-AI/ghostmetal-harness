import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {Library,DEFAULT_ROOTS,PRIMARY_PROJECT,normalizePath} from '../library/index.mjs';
import {runBenchmark} from '../library/benchmark-core.mjs';
import {pythonCandidates,nodeExecutable,dataHome,externalResourcePath} from '../runtime-paths.mjs';

async function temporary(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-portability-'));t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-portability-'));await fs.rm(root,{recursive:true,force:true});});return root;}

test('library default has no user roots and cannot search an implicit project',async()=>{
  assert.deepEqual(DEFAULT_ROOTS,[]);assert.equal(PRIMARY_PROJECT,null);
  const library=new Library({databasePath:':memory:',semantic:{model:'synthetic-disabled',status:()=>({mode:'not_loaded'}),async close(){}}});
  try{assert.equal(library.status().roots.length,0);await assert.rejects(library.search('query'),/not configured/);}
  finally{await library.close();}
});

test('explicit Python and Node paths stay authoritative; platform bundle lookup is separate',async t=>{
  const root=await temporary(t),explicit=path.join(root,'chosen-python');await fs.writeFile(explicit,'synthetic');
  assert.deepEqual(pythonCandidates({configured:explicit,environment:{},installRoot:root}),[explicit]);
  const missing=path.join(root,'missing-python');assert.deepEqual(pythonCandidates({configured:missing,environment:{},installRoot:root}),[missing]);
  assert.throws(()=>nodeExecutable({configured:missing,environment:{}}),/unavailable/);
  assert.equal(dataHome({DSH_HOME:root}),root);
  const resources=path.join(root,'resources'),node=path.join(resources,'runtime/primary-runtime/dependencies/node/bin/node');
  await fs.mkdir(path.dirname(node),{recursive:true});await fs.writeFile(node,'synthetic');
  assert.equal(nodeExecutable({electron:true,platform:'darwin',resourceRoot:resources,environment:{}}),node);
});

test('Desktop Node host discovers sibling Python without PATH or Electron globals',async t=>{
  const root=await temporary(t),installRoot=path.join(root,'dsh');
  for(const platform of ['win32','linux','darwin']){
    const bundled=path.join(root,'runtime/primary-runtime/dependencies/python',platform==='win32'?'python.exe':'bin/python3');
    await fs.mkdir(path.dirname(bundled),{recursive:true});await fs.writeFile(bundled,'synthetic interpreter');
    const options={environment:{},resourceRoot:null,installRoot,platform};
    assert.deepEqual(pythonCandidates(options),[bundled]);
    for(const archive of ['app.asar','app.asar.unpacked'])
      assert.deepEqual(pythonCandidates({...options,installRoot:path.join(root,archive,'dsh')}),[bundled]);
    // An unrelated nested directory must not discover Python by ancestor scan.
    assert.deepEqual(pythonCandidates({...options,installRoot:path.join(root,'unrelated','dsh')}),[]);
    const chosen=path.join(root,'explicit-missing-python');
    assert.deepEqual(pythonCandidates({...options,configured:chosen}),[chosen]);
    assert.deepEqual(pythonCandidates({...options,environment:{DSH_PYTHON:chosen}}),[chosen]);
    for(const environmentKey of ['GM_DOCUMENT_PYTHON','GM_WEB_PYTHON'])
      assert.deepEqual(pythonCandidates({...options,environmentKey,environment:{[environmentKey]:chosen}}),[chosen]);
  }
});

test('external resources use physical unpacked files and preserve ordinary paths',async t=>{
  const root=await temporary(t);
  for(const archive of ['app.asar','node_modules.asar']){
    // An actual file, not a directory: a child process cannot walk this path.
    await fs.writeFile(path.join(root,archive),'synthetic archive');
    const virtual=path.join(root,archive,'plugin','worker.py');
    const physical=path.join(root,archive+'.unpacked','plugin','worker.py');
    await fs.mkdir(path.dirname(physical),{recursive:true});await fs.writeFile(physical,'physical worker fixture');
    assert.equal(externalResourcePath(virtual),physical);
    assert.equal(externalResourcePath(physical),physical);
    assert.equal(await fs.readFile(externalResourcePath(virtual),'utf8'),'physical worker fixture');
    const child=spawnSync(process.execPath,['-e','process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))',externalResourcePath(virtual)],{encoding:'utf8',windowsHide:true,timeout:10000});
    assert.equal(child.status,0,child.stderr);assert.equal(child.stdout,'physical worker fixture');
  }
  for(const ordinary of ['worker.py',path.join(root,'app.asar-backup','worker.py'),path.join(root,'custom.asar','worker.py')])
    assert.equal(externalResourcePath(ordinary),ordinary);
});

test('missing or invalid unpacked resources fail closed without archive fallback',async t=>{
  const root=await temporary(t),virtual=path.join(root,'app.asar','plugin','worker.py');
  // Even an existing virtual file must not mask a missing physical resource.
  await fs.mkdir(path.dirname(virtual),{recursive:true});await fs.writeFile(virtual,'virtual fixture');
  assert.throws(()=>externalResourcePath(virtual),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});
  const physical=path.join(root,'app.asar.unpacked','plugin','worker.py');
  await fs.mkdir(physical,{recursive:true});
  assert.throws(()=>externalResourcePath(virtual),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});
  assert.throws(()=>externalResourcePath(physical),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});
});

test('synthetic benchmark neither copies user documents nor invokes models',async t=>{
  const root=await temporary(t),directory=path.join(root,'benchmark');
  const report=await runBenchmark({directory});
  assert.equal(report.synthetic,true);assert.equal(report.semanticRequested,false);assert.equal(report.multilingual,null);
  assert.equal(report.refresh.indexed,3);assert.equal(report.examHit,'exam.txt');
  assert.deepEqual((await fs.readdir(path.join(directory,'files'))).sort(),['exam.txt','primers.txt','schedule.txt']);
  await assert.rejects(runBenchmark({directory}),error=>error.code==='EEXIST');
});
