import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {pythonCandidates} from '../runtime-paths.mjs';

test('worker layer rejects tampering and remains isolated from user Python paths',()=>{
  const python=pythonCandidates()[0];assert(python,'A Python interpreter is required for integrity tests');
  const result=spawnSync(python,['-I','-B',fileURLToPath(new URL('./test_python_dependencies.py',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
  assert.equal(result.status,0,result.stderr||result.error?.message);
});
