import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import { secureStore, keyringStore, defaultKeyPath, accountKeyPath } from './secure-store.mjs';

test('keyring credentials are scoped by profile and survive a fresh store instance', async () => {
  const vault = new Map(), identities = [];
  const createEntry = async (service, account, platform) => {
    assert.equal(service, 'io.ghostmetal.desktop'); assert.equal(platform, 'linux'); identities.push(account);
    return { getPassword: async () => vault.get(account) ?? null,
      setPassword: async value => { vault.set(account, value); }, deleteCredential: async () => vault.delete(account) };
  };
  const first = secureStore('/synthetic/profile-a/key', { platform: 'linux', createEntry });
  assert.equal(await first.read(), undefined);
  await first.write('gm1_synthetic_AAAAAAAAAAA');
  assert.equal(await secureStore('/synthetic/profile-a/key', { platform: 'linux', createEntry }).read(), 'gm1_synthetic_AAAAAAAAAAA');
  assert.equal(await secureStore('/synthetic/profile-b/key', { platform: 'linux', createEntry }).read(), undefined);
  assert.equal(identities[0], identities[1]); assert.notEqual(identities[0], identities[2]);
  await first.remove(); assert.equal(await first.read(), undefined);
});

test('unavailable keyring fails closed without a plaintext file', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-keyring-refusal-'));
  try {
    const filename = path.join(directory, 'key');
    const store = keyringStore(filename, { platform: 'linux', createEntry: async () => { throw new Error('provider-private-detail'); } });
    await assert.rejects(store.write('synthetic-value'), /^Error: STORE_UNAVAILABLE$/);
    await assert.rejects(store.read(), /^Error: STORE_UNAVAILABLE$/);
    assert.deepEqual(await fs.readdir(directory), []);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('failed native deletion is not reported as successful logout', async () => {
  const store = keyringStore('/synthetic/profile/key', { platform: 'darwin', createEntry: async () => ({
    deleteCredential: async () => { throw new Error('locked-keychain'); }
  }) });
  await assert.rejects(store.remove(), /^Error: STORE_UNAVAILABLE$/);
});

test('a stalled keyring read times out and aborts the native request', async () => {
  let received;
  const store=keyringStore('/synthetic/profile/key',{platform:'linux',timeoutMs:25,createEntry:async()=>({getPassword:signal=>{received=signal;return new Promise(()=>{});}})});
  await assert.rejects(store.read(),/^Error: STORE_UNAVAILABLE$/);
  assert.equal(received.aborted,true);
});

test('fresh profile cannot inherit the legacy installation credential',()=>{
  const installRoot=path.resolve('/synthetic/install'),env={DSH_HOME:path.resolve('/synthetic/candidate')};
  assert.equal(accountKeyPath({}, {platform:'win32',installRoot,env,exists:()=>true}),path.join(env.DSH_HOME,'credentials','ghostmetal.dpapi'));
  assert.equal(accountKeyPath({}, {platform:'win32',installRoot,env:{DSH_HOME:path.join(installRoot,'home-gm')},exists:()=>true}),path.join(installRoot,'secrets','ghostmetal.dpapi'));
});

test('profile paths use explicit home and platform data locations', () => {
  assert.equal(defaultKeyPath({env:{DSH_HOME:'/synthetic/profile'}}), path.join('/synthetic/profile','credentials','ghostmetal.dpapi'));
  assert.equal(defaultKeyPath({platform:'linux',env:{XDG_DATA_HOME:'/synthetic/data'},home:'/unused'}),path.join('/synthetic/data','GhostMetal','credentials','ghostmetal.dpapi'));
  assert.equal(defaultKeyPath({platform:'darwin',env:{},home:'/synthetic/home'}),path.join('/synthetic/home','Library','Application Support','GhostMetal','credentials','ghostmetal.dpapi'));
  assert.throws(()=>secureStore('/synthetic/key',{platform:'unsupported'}),/STORE_UNAVAILABLE/);
});

test('native Windows DPAPI preserves encryption and replacement', {skip:process.platform!=='win32'}, async () => {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-dpapi-test-'));
  try {
    const filename=path.join(directory,'key.dpapi'), store=secureStore(filename);
    const first='gm1_synthetic_AAAAAAAAAAA', second='gm1_synthetic_BBBBBBBBBBB';
    assert.equal(await store.read(),undefined);
    await store.write(first); assert.equal(await store.read(),first);
    assert.ok(!(await fs.readFile(filename,'utf8')).includes(first));
    await store.write(second); assert.equal(await secureStore(filename).read(),second);
    assert.deepEqual(await fs.readdir(directory),['key.dpapi']);
    await store.remove(); assert.equal(await store.read(),undefined);
  } finally { await fs.rm(directory,{recursive:true,force:true}); }
});

test('Windows DPAPI uses external script in ASAR layout and fails closed when it is missing', {skip:process.platform!=='win32'}, async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-packaged-store-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const plugins=path.join(directory,'app.asar/dsh/plugins'),account=path.join(plugins,'ghostmetal-account');
 const external=path.join(directory,'app.asar.unpacked/dsh/plugins/ghostmetal-account');
 await Promise.all([fs.mkdir(account,{recursive:true}),fs.mkdir(external,{recursive:true})]);
 await fs.copyFile(new URL('./secure-store.mjs',import.meta.url),path.join(account,'secure-store.mjs'));
 await fs.copyFile(new URL('./dpapi.ps1',import.meta.url),path.join(external,'dpapi.ps1'));
 const {secureStore:packaged}=await import(pathToFileURL(path.join(account,'secure-store.mjs')));
 const file=path.join(directory,'profile/credential.dpapi'),value='synthetic ASAR credential';
 await packaged(file).write(value);assert.equal(await packaged(file).read(),value);
 assert(!(await fs.readFile(file,'utf8')).includes(value));
 await fs.rm(path.join(external,'dpapi.ps1'));
 await assert.rejects(packaged(file).read(),/^Error: STORE_UNAVAILABLE$/);
 const missing=path.join(directory,'profile/missing.dpapi');
 await assert.rejects(packaged(missing).write(value),/^Error: STORE_UNAVAILABLE$/);
 await assert.rejects(fs.access(missing),{code:'ENOENT'});
});
