import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectSource} from '../scripts/source-policy.mjs';
test('test source has no general exemption for credential-shaped literals',()=>{
  for(const prefix of ['gm1_','sk-or-v1-','sk-','github_pat_','hf_']){
    assert.ok(inspectSource('tests/fixture.js',prefix+'Q'.repeat(45)).includes('credential-shaped-literal'));
  }
  assert.deepEqual(inspectSource('tests/fixture.js','gm1_synthetic_AAAAAAAAAAA'),[]);
  assert.ok(inspectSource('plugins/source.js','gm1_synthetic_AAAAAAAAAAA').includes('credential-shaped-literal'));
});
test('encrypted private keys are refused even in a text fixture',()=>{
  const value=['-----BEGIN','ENCRYPTED PRIVATE KEY-----'].join(' ');
  assert.ok(inspectSource('tests/key.txt',value).includes('private-key'));
});
test('machine-specific user paths are rejected while synthetic fixture paths stay allowed',()=>{
  assert.ok(inspectSource('plugins/demo.js',['C:','Users','realoperator','work'].join('\\')).includes('machine-specific-user-path'));
  assert.ok(inspectSource('plugins/demo.js',['','home','realoperator','work'].join('/')).includes('machine-specific-user-path'));
  assert.ok(inspectSource('plugins/demo.js',['','Users','realoperator','work'].join('/')).includes('machine-specific-user-path'));
  assert.deepEqual(inspectSource('tests/fixture.js','C:/Users/synthetic-user/work'),[]);
  assert.deepEqual(inspectSource('tests/fixture.js','/home/builder/work'),[]);
});
