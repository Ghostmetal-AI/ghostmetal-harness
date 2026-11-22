import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {CI_PYTHON_VERSION,validateCiInterpreter} from '../../scripts/python-workers/ci.mjs';

test('worker CI requires the pinned CPython version and exact native architecture',()=>{
  const base={version:CI_PYTHON_VERSION,implementation:'cpython',cacheTag:'cpython-312',bits:64,executable:path.resolve('python-fixture')};
  for(const [target,platform,machine] of [['win-x64','win32','AMD64'],['linux-x64','linux','x86_64'],['mac-x64','darwin','x86_64'],['mac-arm64','darwin','arm64']]){
    const identity={...base,platform,machine};assert.equal(validateCiInterpreter(identity,target),identity);
    for(const altered of [{version:'3.12.14'},{version:'3.13.0'},{implementation:'pypy'},{cacheTag:'cpython-313'},{bits:32},{platform:'other'},{machine:'armv7'}])assert.throws(()=>validateCiInterpreter({...identity,...altered},target),/CI_PYTHON_IDENTITY_MISMATCH/);
    assert.throws(()=>validateCiInterpreter({...identity,executable:'relative-python'},target),/CI_PYTHON_EXECUTABLE_INVALID/);
  }
});
test('Actions interpreter pin and wheel ABI stay aligned with verification',async()=>{
  const workflow=await readFile(new URL('../../.github/workflows/python-workers-native.yml',import.meta.url),'utf8');
  assert.match(workflow,new RegExp(`python-version: '${CI_PYTHON_VERSION.replaceAll('.','\\.')}'`));
  const lock=JSON.parse(await readFile(new URL('../../packaging/python-worker-deps.json',import.meta.url),'utf8'));
  assert.deepEqual(Object.values(lock.targets).map(target=>target.python),['3.12','3.12','3.12','3.12']);
});
