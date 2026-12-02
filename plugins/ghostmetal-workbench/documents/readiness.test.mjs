import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {readinessTimeout,discoverPython} from './readiness.mjs';
import {runDocumentWorker} from './index.mjs';

test('cold verification budget requires exact bundled interpreter and a worker layer',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-readiness-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const candidate=path.join(root,'runtime/primary-runtime/dependencies/python',process.platform==='win32'?'python.exe':'bin/python3');
 const options={installRoot:path.join(root,'app.asar/dsh'),resourceRoot:null};
 assert.equal(readinessTimeout(candidate,options),15000);
 await fs.mkdir(path.join(root,'runtime/gm-python-workers'),{recursive:true});await fs.writeFile(path.join(root,'runtime/gm-python-workers/manifest.json'),'{}');
 assert.equal(readinessTimeout(candidate,options),60000);
 assert.equal(readinessTimeout(path.join(root,'custom-python'),options),15000);
 assert.equal(readinessTimeout(candidate,{...options,installRoot:path.join(root,'unrelated/dsh')}),15000);
});

test('bundled cold readiness succeeds past the old limit; custom interpreter keeps 15s and truthful error',async()=>{
 const probe=async(candidate,timeoutMs)=>{if(timeoutMs<26000)throw Object.assign(Error('Synthetic cold verification'),{code:'deadline'});return {pdfText:true};};
 assert.equal((await discoverPython(['bundled'],{probe,budget:()=>60000})).command,'bundled');
 await assert.rejects(discoverPython(['custom'],{probe}),{code:'python_readiness_timeout',timeoutMs:15000});
 await assert.rejects(discoverPython(['bundled'],{budget:()=>60000,probe:async()=>{throw Object.assign(Error('Past cold limit'),{code:'deadline'});}}),{code:'python_readiness_timeout',timeoutMs:60000});
});

test('readiness preserves no-runtime, underlying cause, and cancellation distinctions',async()=>{
 const rootCause=Object.assign(Error('GM_PYTHON_LAYER_INTEGRITY_FAILED'),{code:'invalid_worker_response'});
 await assert.rejects(discoverPython(['missing'],{probe:async()=>{throw rootCause;}}),err=>err.code==='python_unavailable'&&err.cause===rootCause);
 const controller=new AbortController();controller.abort(Error('caller stopped'));
 await assert.rejects(discoverPython(['x'],{signal:controller.signal,probe:async()=>assert.fail('must not probe')}),/caller stopped/);
});

test('actual worker deadline remains bounded and readiness reports timeout truthfully',async()=>{
 const before=Date.now();
 await assert.rejects(discoverPython([process.execPath],{budget:()=>75,
  probe:(command,timeoutMs)=>runDocumentWorker(command,['-e','setTimeout(()=>{},10000)'],{}, {timeoutMs})}),
  {code:'python_readiness_timeout',timeoutMs:75});
 assert(Date.now()-before<5000,'Timed-out process must be terminated, not left running');
});
