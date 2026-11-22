import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {TerraphimInstall, ownedRoot, TERRAPHIM_PINS} from '../terraphim/install.mjs';

const bytes=Buffer.from('synthetic-not-executable'),hash=createHash('sha256').update(bytes).digest('hex');
const target=process.platform+'-'+process.arch;
const pins={schemaVersion:1,targets:{[target]:{version:'1.21.14',filename:process.platform==='win32'?'terraphim-grep.exe':'terraphim-grep',url:'https://example.invalid/fixture',bytes:bytes.length,sha256:hash}}};
async function fixture(t,options={}){
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-terraphim-install-')));
  const core=new TerraphimInstall({stateDir:path.join(root,'state'),pins,probe:async()=>{},fetchImpl:async()=>new Response(bytes),...options});
  t.after(async()=>{await core.close();assert.equal(await fs.realpath(root),root);assert(path.basename(root).startsWith('gm-terraphim-install-'));await fs.rm(root,{recursive:true,force:true});});
  await core.ready;return{core,root};
}
test('Terraphim defaults and status do not create files, download, or launch',async t=>{
  let calls=0;const{core,root}=await fixture(t,{fetchImpl:()=>calls++,probe:()=>calls++});
  assert.equal((await core.status()).phase,'uninstalled');assert.equal(await core.binary(),null);assert.equal(calls,0);assert.deepEqual(await fs.readdir(root),[]);
  assert.deepEqual(Object.keys(TERRAPHIM_PINS.targets).sort(),['darwin-arm64','darwin-x64','linux-x64','win32-x64']);
});
test('opt-in installation activates only after verified bytes and native qualification',async t=>{
  const gate=Promise.withResolvers();let reached=false,downloads=0;
  const{core}=await fixture(t,{fetchImpl:async()=>{downloads++;return new Response(bytes);},probe:async()=>{reached=true;await gate.promise;}});
  await core.install();const operation=core.operation;
  while(!reached)await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await core.status()).installed,false);assert.equal(await core.binary(),null);
  gate.resolve();await operation;assert.equal((await core.status()).nativeQualified,true);assert.deepEqual(await fs.readFile(await core.binary()),bytes);
  await core.install();await core.operation;assert.equal(downloads,1);
  const restarted=new TerraphimInstall({stateDir:core.stateDir,pins,download:()=>{throw Error('NO_NETWORK');}});await restarted.ready;
  assert.equal(await restarted.binary(),await core.binary());await restarted.configure({enabled:false});assert.equal(await restarted.binary(),null);await restarted.close();
});
test('failed requalification and cancelled retry preserve previously accepted installation',async t=>{
  const{core}=await fixture(t);await core.install();await core.operation;
  const root=await ownedRoot(core.settings.cachePath),receipt=await fs.readFile(path.join(root,'current.json'));
  core.qualify=async()=>{throw Error('SMOKE_FAILED');};await core.install();await core.operation;
  assert.equal((await core.status()).phase,'error');assert.deepEqual(await fs.readFile(path.join(root,'current.json')),receipt);assert(await core.binary());
  core.qualify=async(_file,_root,signal)=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  await core.install();while(core.phase!=='verifying')await new Promise(resolve=>setImmediate(resolve));await core.cancel();
  assert.equal((await core.status()).phase,'cancelled');assert.deepEqual(await fs.readFile(path.join(root,'current.json')),receipt);
});
test('wrong digest, unsupported target and unsafe cache never activate',async t=>{
  const{core}=await fixture(t,{fetchImpl:async()=>new Response(Buffer.alloc(bytes.length))});
  await core.install();await core.operation;assert.equal((await core.status()).installed,false);assert.match(core.error,/INTEGRITY/);
  await assert.rejects(core.configure({cachePath:'relative'}),/ABSOLUTE/);await assert.rejects(core.configure({url:'https://example.invalid'}),/INVALID_SETTING/);
  const unsupported=new TerraphimInstall({stateDir:core.stateDir,pins,arch:'unsupported'});await unsupported.ready;await assert.rejects(unsupported.install(),/UNQUALIFIED/);await unsupported.close();
});
test('interrupted download stays partial and a later explicit retry can finish',async t=>{
  const{core}=await fixture(t,{fetchImpl:async(_url,{signal})=>new Response(new ReadableStream({start(controller){controller.enqueue(bytes.subarray(0,3));signal.addEventListener('abort',()=>controller.error(signal.reason),{once:true});}}))});
  await core.install();while(core.progress?.bytes!==3)await new Promise(resolve=>setImmediate(resolve));await core.cancel();
  assert.equal((await core.status()).installed,false);assert.equal((await core.status()).phase,'cancelled');
  const root=await ownedRoot(core.settings.cachePath);await assert.rejects(fs.stat(path.join(root,'current.json')),{code:'ENOENT'});
  core.fetchImpl=async()=>new Response(bytes);await core.install();await core.operation;assert(await core.binary());
});
test('two installers serialize the owned cache and refuse linked payload directories',async t=>{
  const gate=Promise.withResolvers();let reached=false;
  const{core,root}=await fixture(t,{probe:async()=>{reached=true;await gate.promise;}});await core.install();
  while(!reached)await new Promise(resolve=>setImmediate(resolve));
  const other=new TerraphimInstall({stateDir:core.stateDir,pins,probe:async()=>{},fetchImpl:async()=>new Response(bytes)});await other.ready;await other.install();await other.operation;
  assert.match(other.error,/CACHE_BUSY/);gate.resolve();await core.operation;await other.close();
  const outside=path.join(root,'outside');await fs.mkdir(outside);const cache=path.join(root,'linked-cache');await fs.mkdir(cache);await fs.symlink(outside,path.join(cache,'.ghostmetal-terraphim-v1'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(ownedRoot(cache,true),/SYMLINK/);assert.deepEqual(await fs.readdir(outside),[]);
});

test('startup and status reject a modified previously qualified binary',async t=>{
  const{core}=await fixture(t);await core.install();await core.operation;
  const binary=await core.binary();await fs.writeFile(binary,Buffer.alloc(bytes.length));
  const restarted=new TerraphimInstall({stateDir:core.stateDir,pins,download:()=>{throw Error('NO_NETWORK');}});
  try {
    const afterRestart=await restarted.status();assert.equal(afterRestart.installed,false);assert.equal(afterRestart.nativeQualified,false);assert.match(afterRestart.error,/INTEGRITY/);assert.equal(await restarted.binary(),null);
    const afterTamper=await core.status();assert.equal(afterTamper.installed,false);assert.equal(afterTamper.nativeQualified,false);assert.match(afterTamper.error,/INTEGRITY/);assert.equal(await core.binary(),null);
  } finally {await restarted.close();}
});

test('close during initialization rejects queued install and configure without files or downloads',async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-terraphim-close-'))),gate=Promise.withResolvers();let calls=0;
  class DelayedInstall extends TerraphimInstall {async initialize(){await gate.promise;return super.initialize();}}
  const core=new DelayedInstall({stateDir:path.join(root,'state'),pins,download:async()=>{calls++;},probe:async()=>{calls++;}});
  t.after(async()=>{gate.resolve();await core.close();assert.equal(await fs.realpath(root),root);assert(path.basename(root).startsWith('gm-terraphim-close-'));await fs.rm(root,{recursive:true,force:true});});
  const queuedInstall=assert.rejects(core.install(),/INSTALLER_CLOSED/),queuedConfigure=assert.rejects(core.configure({enabled:false}),/INSTALLER_CLOSED/);
  const closing=core.close();assert.equal(core.closed,true);gate.resolve();await Promise.all([queuedInstall,queuedConfigure,closing]);
  await assert.rejects(core.install(),/INSTALLER_CLOSED/);await assert.rejects(core.configure({enabled:false}),/INSTALLER_CLOSED/);
  assert.equal(calls,0);assert.equal(core.operation,undefined);assert.deepEqual(await fs.readdir(root),[]);
});
