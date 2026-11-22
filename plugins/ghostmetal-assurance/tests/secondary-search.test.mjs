import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { registerSecondarySearch } from '../secondary-search.mjs';

const pluginRoot=fileURLToPath(new URL('..',import.meta.url));

test('secondary search advertises the same 500-character bound as its adapter',()=>{
  let registered;
  registerSecondarySearch({}, {}, (name, description, schema, execute)=>{registered={name,schema,execute};},pluginRoot,os.tmpdir());
  assert.equal(registered.schema.properties.query.maxLength,500);
});

test('secondary search requires a task workspace before writing temporary files',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-search-contract-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-search-contract-'));await fs.rm(root,{recursive:true,force:true});});
  let execute;
  registerSecondarySearch({}, {terraphim:{binary:fileURLToPath(import.meta.url)}}, (_name,_description,_schema,fn)=>{execute=fn;},pluginRoot,path.join(root,'state'));
  const result=await execute({query:'test'},{});
  assert.equal(result.status,'unavailable');
  await assert.rejects(fs.stat(path.join(root,'state')),error=>error.code==='ENOENT');
});

test('portable default configuration contains no personal paths or allowed folders',async()=>{
  const patch=JSON.parse(await fs.readFile(path.join(pluginRoot,'cordis.patch.yml'),'utf8'));
  const config=patch[0].insert[0].config;
  for(const key of ['stateDir','traceDir','evidenceRoot','validationRoot'])assert.equal(config[key],undefined);
  assert.deepEqual(config.terraphim.allowedRoots,[]);
  assert.equal(config.terraphim.defaultPaths,undefined);
});

test('secondary search rejects missing native membership before binary lookup or projection writes',async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-search-membership-')));
  t.after(async()=>{assert.equal(await fs.realpath(root),root);assert(path.basename(root).startsWith('gm-search-membership-'));await fs.rm(root,{recursive:true,force:true});});
  let execute,lookups=0;
  const native={id:'session',header:{id:'session',cwd:root}},services={sessions:{get:()=>native},workspaceRegistry:{list:()=>[]}};
  const installer={status:async()=>({enabled:true}),binary:async()=>{lookups++;return null;}};
  registerSecondarySearch({get:key=>services[key]},{terraphim:{allowedRoots:[root]}},(_n,_d,_p,fn)=>{execute=fn;},pluginRoot,path.join(root,'state'),installer);
  const result=await execute({query:'test'},{agent:{session:native,options:{cwd:root}}});
  assert.equal(result.status,'unavailable');assert.equal(lookups,0);assert.deepEqual(await fs.readdir(root),[]);
});
