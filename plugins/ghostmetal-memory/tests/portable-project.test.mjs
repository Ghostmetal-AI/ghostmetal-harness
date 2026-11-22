import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {normalizeProject} from '../store.mjs';

test('project identity preserves Windows compatibility and POSIX case and Unicode',()=>{
  assert.equal(normalizeProject('C:/Synthetic/Project/'),'c:\\synthetic\\project');
  assert.equal(normalizeProject('C:\\SYNTHETIC\\Project'),'c:\\synthetic\\project');
  // A synthetic UNC parser case must not contact a real network share.
  const original=fs.realpathSync.native;
  try{fs.realpathSync.native=value=>value;assert.equal(normalizeProject('\\\\Server\\Share\\Project'),'\\\\server\\share\\project');}
  finally{fs.realpathSync.native=original;}
  assert.equal(normalizeProject('/synthetic/Project/'),'/synthetic/Project');
  assert.notEqual(normalizeProject('/synthetic/Project'),normalizeProject('/synthetic/project'));
  assert.notEqual(normalizeProject('/synthetic/\u00e9'),normalizeProject('/synthetic/e\u0301'));
  assert.throws(()=>normalizeProject('relative/project'),/absolute/);
  assert.throws(()=>normalizeProject('C:relative'),/absolute/);
});

test('Codex sync is disabled by default and cannot cross configured POSIX project case',()=>{
  const base=fileURLToPath(new URL('../codex-sync/',import.meta.url));
  const script=`import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import path from 'node:path';
    const {extractSyncMemories,redactSecrets}=await import(pathToFileURL(path.join(process.argv[1],'classifier.mjs')).href);
    const {extractArtifactRecords}=await import(pathToFileURL(path.join(process.argv[1],'artifact-records.mjs')).href);
    const complete=()=>{throw Error('Model must not run');};
    if(process.env.GM_CODEX_SYNC_PROJECT){
      assert.deepEqual((await extractSyncMemories({project:'/synthetic/Project',complete})).records,[]);
      await assert.rejects(extractSyncMemories({project:'/synthetic/project',complete}),/authorized/);
      await assert.rejects(extractArtifactRecords({project:'/synthetic/project'}),/authorized/);
    }else await assert.rejects(extractSyncMemories({project:'/synthetic/Project',complete}),/disabled/);
    assert.equal(redactSecrets('gm1_'+'Q'.repeat(32)),'[REDACTED]');`;
  for(const project of ['', '/synthetic/Project']){
    const result=spawnSync(process.execPath,['--input-type=module','-e',script,base],{env:{...process.env,GM_CODEX_SYNC_PROJECT:project},encoding:'utf8',windowsHide:true,timeout:5000});
    assert.equal(result.status,0,result.stderr);
  }
});
