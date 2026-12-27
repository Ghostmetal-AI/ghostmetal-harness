import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {downloadAsset} from './download.mjs';
import {acquireCacheLock,canonicalRoot,ownedCache,verifyAsset,inside} from './files.mjs';
import {childEnv,launch} from './process.mjs';
import {LayaCore,pythonCandidates,validateCachePath} from './core.mjs';
import {apply} from './index.js';

const body=Buffer.from('synthetic checkpoint bytes only'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const asset={path:'checkpoint/model.safetensors',url:'https://example.invalid/pinned',bytes:body.length,sha256:hash(body)};
async function temp(t){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-laya-test-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
const pins={schema:1,layaVersion:'0.4.30',checkpoint:{repo:'synthetic',revision:'a'.repeat(40),assets:[asset]},runtimes:{}};

test('selected root alias is canonicalized once while links inside the owned cache remain refused',async t=>{
  const base=await temp(t),target=path.join(base,'real'),alias=path.join(base,'alias');await fs.mkdir(target);await fs.symlink(target,alias,process.platform==='win32'?'junction':'dir');
  assert.equal(await canonicalRoot(path.join(alias,'new')),path.join(target,'new'));
  const core=new LayaCore({stateDir:path.join(alias,'state'),pins});await core.configure({cachePath:path.join(alias,'cache')});assert.equal(core.settings.cachePath,path.join(target,'cache'));
  const root=await ownedCache(core.settings.cachePath,{create:true});await fs.symlink(target,path.join(root,'checkpoint'),process.platform==='win32'?'junction':'dir');await assert.rejects(downloadAsset(root,asset),/SYMLINK_REFUSED/);
});

test('Windows checkpoint path budget fails before download and leaves other platforms unchanged',async t=>{
  const suffix=path.win32.join('.ghostmetal-laya-v1','loader-checkpoint');
  const atLimit='C:\\'+'a'.repeat(220-suffix.length-4);
  assert.equal(path.win32.join(atLimit,suffix).length,220);
  assert.doesNotThrow(()=>validateCachePath(atLimit,{platform:'win32'}));
  assert.throws(()=>validateCachePath(atLimit+'a',{platform:'win32'}),/CACHE_PATH_TOO_LONG/);
  for(const platform of ['linux','darwin'])assert.doesNotThrow(()=>validateCachePath('/'+'a'.repeat(500),{platform}));
  if(process.platform==='win32'){
    let downloads=0;const core=new LayaCore({stateDir:await temp(t),pins,download:()=>downloads++});
    await assert.rejects(core.configure({cachePath:atLimit+'a'}),/CACHE_PATH_TOO_LONG/);assert.equal(downloads,0);
  }
});

test('opening/status and uninstalled advisory never starts, downloads, or writes',async t=>{
  const root=await temp(t),stateDir=path.join(root,'state');let calls=0;
  const core=new LayaCore({stateDir,pins,download:()=>calls++,runProcess:()=>calls++,launchProcess:()=>calls++});
  assert.equal((await core.status()).phase,'uninstalled');assert.equal((await core.advise('write code')).route,null);
  assert.equal(calls,0);await assert.rejects(fs.stat(stateDir),{code:'ENOENT'});
});
test('solver surface exposes only advisory; install, permissions, files and settings are not tools',async t=>{
  const stateDir=path.join(await temp(t),'state'),tools=[];let cleanup;
  apply({tools:{register:tool=>tools.push(tool)},inject:()=>{},effect:fn=>{cleanup=fn();}},{stateDir});
  assert.deepEqual(tools.map(tool=>tool.name),['local_route_advice']);
  const result=JSON.parse((await tools[0].execute({text:'Do not create any files. Review the code only.'})).text);
  assert.equal(result.authorizesActions,false);assert.equal(result.status,'unavailable');await cleanup();await assert.rejects(fs.stat(stateDir),{code:'ENOENT'});
});
test('later and custom cache survive recreation; no personal directory adopted',async t=>{
  const root=await temp(t),stateDir=path.join(root,'state'),cachePath=path.join(root,'custom');
  const first=new LayaCore({stateDir,pins});await first.configure({cachePath,device:'cpu',deferred:true});
  const second=new LayaCore({stateDir,pins});assert.equal((await second.status()).settings.cachePath,cachePath);assert.equal((await second.status()).settings.deferred,true);
  await assert.rejects(second.configure({cachePath:'relative'}),/ABSOLUTE_CACHE_PATH_REQUIRED/);
  await fs.mkdir(path.join(cachePath,'.ghostmetal-laya-v1'),{recursive:true});await fs.writeFile(path.join(cachePath,'.ghostmetal-laya-v1','keep.txt'),'private');
  await assert.rejects(ownedCache(cachePath,{create:true}),/NONEMPTY_UNOWNED_CACHE/);assert.equal(await fs.readFile(path.join(cachePath,'.ghostmetal-laya-v1','keep.txt'),'utf8'),'private');
});
test('advisory config rejects executable arguments, unknown policy and devices',async t=>{
  const core=new LayaCore({stateDir:await temp(t),pins});
  await assert.rejects(core.configure({python:'python -c evil'}),/ABSOLUTE_PYTHON_PATH_REQUIRED/);
  await assert.rejects(core.configure({allowWrites:true}),/SETTINGS_INVALID/);
  await assert.rejects(core.configure({device:'cuda;command'}),/DEVICE_INVALID/);
});
test('verified download remains unobservable until complete, then cached without network',async t=>{
  const root=await temp(t);let calls=0;
  const fetchImpl=async()=>{calls++;return new Response(body,{status:200,headers:{'content-length':String(body.length)}});};
  await downloadAsset(root,asset,{fetchImpl});await verifyAsset(root,asset);await downloadAsset(root,asset,{fetchImpl});assert.equal(calls,1);
});
test('resume uses exact Content-Range and final full SHA256',async t=>{
  const root=await temp(t);await fs.mkdir(path.join(root,'checkpoint'));await fs.writeFile(path.join(root,asset.path+'.part'),body.subarray(0,7));
  await downloadAsset(root,asset,{fetchImpl:async(_url,options)=>{assert.equal(options.headers.Range,'bytes=7-');return new Response(body.subarray(7),{status:206,headers:{'content-range':`bytes 7-${body.length-1}/${body.length}`,'content-length':String(body.length-7)}});}});
  await verifyAsset(root,asset);
});
test('ignored range safely restarts, wrong range/corruption/truncation fail closed',async t=>{
  const root=await temp(t);await fs.mkdir(path.join(root,'checkpoint'));const part=path.join(root,asset.path+'.part');await fs.writeFile(part,body.subarray(0,5));
  await assert.rejects(downloadAsset(root,asset,{fetchImpl:async()=>new Response(body.subarray(5),{status:206,headers:{'content-range':`bytes 1-${body.length-1}/${body.length}`}})}),/RESUME_RANGE_INVALID/);
  await downloadAsset(root,asset,{fetchImpl:async()=>new Response(body)});await verifyAsset(root,asset);
  await fs.writeFile(path.join(root,asset.path),Buffer.alloc(body.length));await assert.rejects(downloadAsset(root,asset),/ASSET_INTEGRITY_FAILED/);
  const another={...asset,path:'short.bin'};await assert.rejects(downloadAsset(root,another,{fetchImpl:async()=>new Response(body.subarray(0,3))}),/DOWNLOAD_TRUNCATED/);await assert.rejects(fs.stat(path.join(root,another.path)),{code:'ENOENT'});
});
test('cancel keeps partial bytes and never publishes them as complete',async t=>{
  const root=await temp(t),controller=new AbortController();let count=0;
  await assert.rejects(downloadAsset(root,asset,{signal:controller.signal,onProgress:(bytes)=>{if(bytes>0)controller.abort(Error('CANCELLED'));},fetchImpl:async()=>new Response(new ReadableStream({pull(stream){if(count++===0)stream.enqueue(body.subarray(0,8));else stream.enqueue(body.subarray(8));}}))}),/CANCELLED/);
  assert.equal((await fs.stat(path.join(root,asset.path+'.part'))).size,8);await assert.rejects(fs.stat(path.join(root,asset.path)),{code:'ENOENT'});
});
test('asset paths, links and insecure URLs are rejected',async t=>{
  const root=await temp(t);for(const bad of ['../escape','a/../b','C:foo','/abs','a\\b'])assert.throws(()=>inside(root,bad),/UNSAFE_ASSET_PATH/);
  await assert.rejects(downloadAsset(root,{...asset,url:'http://example.invalid'}),/HTTPS_REQUIRED/);
  const outside=await temp(t);await fs.symlink(outside,path.join(root,'checkpoint'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(downloadAsset(root,asset),/SYMLINK_REFUSED/);
});
test('two installers cannot mutate the same cache and release keeps other owner',async t=>{
  const root=await temp(t),release=await acquireCacheLock(root);await assert.rejects(acquireCacheLock(root),/CACHE_BUSY/);
  await release();const releaseAgain=await acquireCacheLock(root);await fs.writeFile(path.join(root,'install.lock'),JSON.stringify({pid:process.pid,owner:'other'}));await releaseAgain();
  assert.equal(JSON.parse(await fs.readFile(path.join(root,'install.lock'),'utf8')).owner,'other');
});
test('worker environment omits keys, chat, proxy and Python injection settings',()=>{
  const env=childEnv('/owned',{PATH:'/bin',GHOSTMETAL_API_KEY:'sentinel',OPENROUTER_API_KEY:'sentinel',PYTHONPATH:'/private',HTTP_PROXY:'secret'});
  assert.equal(env.GHOSTMETAL_API_KEY,undefined);assert.equal(env.OPENROUTER_API_KEY,undefined);assert.equal(env.PYTHONPATH,undefined);assert.equal(env.HTTP_PROXY,undefined);assert.equal(env.HF_HUB_OFFLINE,'1');assert.equal(env.HOME,'/owned');
});
test('bundled Python precedes PATH; explicit executable is never silently replaced',()=>{
  const candidates=pythonCandidates({environment:{},platform:'win32',resourceRoot:'/resources',installRoot:'/install',exists:()=>true});
  assert.match(candidates[0],/runtime[\\/]primary-runtime[\\/]dependencies[\\/]python[\\/]python.exe$/);
  assert.deepEqual(pythonCandidates({configured:'/chosen/python',environment:{DSH_PYTHON:'/other/python'}}),['/chosen/python']);
  assert.deepEqual(pythonCandidates({environment:{DSH_PYTHON:'/missing/python'},exists:()=>false}),['/missing/python']);
});

test('Laya discovers sibling Desktop Python without PATH or Electron globals',async t=>{
  const root=await temp(t),installRoot=path.join(root,'dsh');
  for(const platform of ['win32','linux','darwin']){
    const bundled=path.join(root,'runtime/primary-runtime/dependencies/python',platform==='win32'?'python.exe':'bin/python3');
    await fs.mkdir(path.dirname(bundled),{recursive:true});await fs.writeFile(bundled,'synthetic interpreter');
    const options={environment:{},resourceRoot:null,installRoot,platform};
    assert.equal(pythonCandidates(options)[0],bundled);
    for(const archive of ['app.asar','app.asar.unpacked'])
      assert.equal(pythonCandidates({...options,installRoot:path.join(root,archive,'dsh')})[0],bundled);
    assert(!pythonCandidates({...options,installRoot:path.join(root,'unrelated','dsh')}).includes(bundled));
    const explicit=path.join(root,'explicit-missing-python');
    assert.deepEqual(pythonCandidates({...options,configured:explicit}),[explicit]);
    assert.deepEqual(pythonCandidates({...options,environment:{DSH_PYTHON:explicit}}),[explicit]);
  }
});

test('Laya finds Tauri installRoot bundled Python and skips WindowsApps shims in favor of real installs',()=>{
  const installRoot='C:\\Users\\Alice\\AppData\\Local\\GhostMetal\\resources';
  const bundled=path.join(installRoot,'runtime/primary-runtime/dependencies/python','python.exe');
  const winApps='C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps\\python3.exe';
  const realPathPy='C:\\Users\\Alice\\AppData\\Local\\Python\\bin\\python3.exe';
  const corePy=path.win32.join('C:\\Users\\Alice\\AppData\\Local','Python/pythoncore-3.12-64/python.exe');
  const progPy=path.win32.join('C:\\Users\\Alice\\AppData\\Local','Programs/Python/Python312/python.exe');
  const existingWithBundled=new Set([bundled,winApps,realPathPy,corePy,progPy].map(p=>p.toLowerCase()));
  const withBundled=pythonCandidates({
    environment:{PATH:'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Users\\Alice\\AppData\\Local\\Python\\bin',LOCALAPPDATA:'C:\\Users\\Alice\\AppData\\Local'},
    resourceRoot:null,
    installRoot,
    platform:'win32',
    exists:p=>existingWithBundled.has(p.toLowerCase()),
  });
  assert.equal(withBundled[0],bundled);
  assert.ok(!withBundled.some(p=>/microsoft[\\/]windowsapps/i.test(p)));
  assert.ok(withBundled.includes(realPathPy));
  assert.ok(withBundled.includes(corePy));
  assert.ok(withBundled.includes(progPy));

  const withoutBundled=pythonCandidates({
    environment:{PATH:'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WindowsApps;C:\\Users\\Alice\\AppData\\Local\\Python\\bin',LOCALAPPDATA:'C:\\Users\\Alice\\AppData\\Local'},
    resourceRoot:null,
    installRoot,
    platform:'win32',
    exists:p=>[winApps,realPathPy,corePy,progPy].some(x=>x.toLowerCase()===p.toLowerCase()),
  });
  assert.equal(withoutBundled[0],realPathPy);
  assert.ok(!withoutBundled.some(p=>/microsoft[\\/]windowsapps/i.test(p)));
  assert.deepEqual(pythonCandidates({configured:corePy,environment:{DSH_PYTHON:progPy},platform:'win32'}),[corePy]);
});

test('installLocked avoids verbatim \\\\?\\ paths and removes stale runtime venv before recreating it',async t=>{
  const root=await temp(t);
  const cacheBase=path.join(root,'cache');
  const ownedRoot=await ownedCache(cacheBase,{create:true});
  const wheelDir=path.join(ownedRoot,'wheels');
  await fs.mkdir(wheelDir,{recursive:true});
  const cachedWheel=path.join(wheelDir,'dummy.whl');
  await fs.writeFile(cachedWheel,'cached-wheel-bytes');
  const staleVenv=path.join(ownedRoot,'runtime');
  await fs.mkdir(path.join(staleVenv,'Scripts'),{recursive:true});
  await fs.writeFile(path.join(staleVenv,'Scripts','stale.txt'),'leftover');

  const target=`${process.platform}-${process.arch}-cp312`;
  const localPins={
    layaVersion:'0.4.30',
    checkpoint:{repo:'test/repo',revision:'rev',assets:[]},
    runtimes:{[target]:{assets:[{path:'wheels/dummy.whl',bytes:18}]}},
  };
  const calls=[];
  const core=new LayaCore({
    stateDir:path.join(root,'state'),
    pins:localPins,
    download:async()=>{},
    runProcess:async(command,args)=>{
      calls.push({command,args});
      if(args.includes('identity')){
        return JSON.stringify({python:'3.12',executable:process.execPath,implementation:'CPython',machine:'AMD64'});
      }
      if(args.includes('venv')){
        await assert.rejects(()=>fs.stat(path.join(staleVenv,'Scripts','stale.txt')),{code:'ENOENT'});
        const venvArg=args[args.indexOf('venv')+1];
        const pyPath=path.join(venvArg,process.platform==='win32'?'Scripts/python.exe':'bin/python');
        await fs.mkdir(path.dirname(pyPath),{recursive:true});
        await fs.writeFile(pyPath,'synthetic-venv-python');
        return '';
      }
      if(args.includes('pip'))return '';
      if(args.includes('probe')){
        return JSON.stringify({layaVersion:'0.4.30',torchVersion:'2.9.1+cpu',devices:[{id:'cpu',name:'CPU'}]});
      }
      return '';
    },
  });
  await core.configure({cachePath:cacheBase,python:process.execPath});
  await core.install();
  await core.operation;
  assert.equal(core.phase,'installed',`expected installed, got ${core.phase} (${core.error})`);
  assert.equal(await fs.readFile(cachedWheel,'utf8'),'cached-wheel-bytes');
  for(const call of calls){
    assert.equal(call.command.startsWith('\\\\?\\'),false,`unexpected verbatim command path: ${call.command}`);
    for(const arg of call.args){
      assert.equal(String(arg).startsWith('\\\\?\\'),false,`unexpected verbatim arg path: ${arg}`);
    }
  }
});

async function fakeWorker(t,{behavior='respond',requestMs=1000,idleMs=10000}={}){
  const root=await temp(t),file=path.join(root,'worker.cjs');
  await fs.writeFile(file,`process.stdout.write(JSON.stringify({type:'ready',actualDevice:'cpu',devices:[{id:'cpu',name:'CPU'}]})+'\\n');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const q=JSON.parse(line);${behavior==='respond'?"setTimeout(()=>process.stdout.write(JSON.stringify({id:q.id,route:'coding',actualDevice:'cpu',elapsedMs:4})+'\\n'),30);":""}});`);
  const core=new LayaCore({stateDir:path.join(root,'state'),pins,idleMs,requestMs,launchProcess:()=>launch(process.execPath,[file],{env:childEnv(root),cwd:root})});
  await core.ready;core.installed={target:'synthetic'};core.installedRuntime=async()=>({root,python:process.execPath});t.after(()=>core.close());await core.start();assert.equal((await core.status()).phase,'ready');return core;
}
test('persistent actual child processes two requests, bounded concurrency, advisory only',async t=>{
  const core=await fakeWorker(t);const pid=core.child.pid;const first=core.advise('Fix this code');assert.equal((await core.advise('second concurrent')).reason,'LOCAL_ROUTER_BUSY');
  assert.equal((await first).route,'coding');const result=await core.advise('Do not create files, explain code');assert.equal(result.authorizesActions,false);assert.equal(result.advisoryOnly,true);assert.equal(core.child.pid,pid);
  await core.stop();assert.equal(core.child,null);assert.equal((await core.advise('next')).status,'unavailable');
});
test('hung advisory is terminated and normal route remains available',async t=>{
  const core=await fakeWorker(t,{behavior:'hang',requestMs:100});const result=await core.advise('test');assert.equal(result.reason,'ADVISORY_TIMEOUT');assert.equal(result.authorizesActions,false);await core.stop();assert.equal(core.child,null);
});
test('idle worker exits; no restart on next advisory',async t=>{
  const core=await fakeWorker(t,{idleMs:50});await new Promise(resolve=>setTimeout(resolve,300));assert.equal(core.child,null);assert.equal((await core.advise('test')).reason,'LOCAL_ROUTER_NOT_RUNNING');
});
test('stop during load preparation prevents late worker spawn',async t=>{
  const core=new LayaCore({stateDir:await temp(t),pins,launchProcess:()=>{throw Error('MUST_NOT_SPAWN');}});await core.ready;core.installed={target:'synthetic'};
  let resolve;core.installedRuntime=()=>new Promise(r=>{resolve=r;});const starting=core.start();await new Promise(r=>setImmediate(r));await core.stop();resolve({root:'.',python:process.execPath});await starting;assert.equal(core.child,null);assert.equal(core.error,'START_CANCELLED');
});
test('managed-python alias noise is tolerated; unsupported interpreters get a clear message',async t=>{
  const root=await temp(t);
  const target=`${process.platform}-${process.arch}-cp314`;
  const localPins={...pins,runtimes:{[target]:{assets:[]}}};
  const noise='Downloading python 3.14.1 (this is a manager alias progress line)\n';
  const identity=noise+JSON.stringify({python:'3.14',executable:process.execPath,implementation:'CPython',machine:'x64'})+'\n';
  const tolerant=new LayaCore({stateDir:path.join(root,'state'),pins:localPins,runProcess:async()=>identity});
  await tolerant.configure({cachePath:path.join(root,'cache'),python:process.execPath});
  const chosen=await tolerant.python(await ownedCache(path.join(root,'cache'),{create:true}));
  assert.equal(chosen.target,target);assert.equal(chosen.pythonSha256.length,64);
  const fakePython=path.join(root,'fake-python');
  const noisy=new LayaCore({stateDir:path.join(root,'state2'),pins:localPins,runProcess:async()=>'Downloading… no JSON object at all'});
  await noisy.configure({cachePath:path.join(root,'cache2'),python:fakePython});
  await noisy.install();const noisyRun=noisy.operation;await noisyRun;
  assert.equal(noisy.phase,'error');assert.equal(noisy.error,'WORKER_OUTPUT_INVALID');
  assert.match((await noisy.status()).errorMessage,/посторонн/);
  const unsupported=new LayaCore({stateDir:path.join(root,'state3'),pins:localPins,runProcess:async()=>JSON.stringify({python:'3.15',executable:fakePython,implementation:'CPython'})});
  await unsupported.configure({cachePath:path.join(root,'cache3'),python:fakePython});
  await unsupported.install();const unsupportedRun=unsupported.operation;await unsupportedRun;
  assert.equal(unsupported.phase,'error');assert.equal(unsupported.error,'PYTHON_TARGET_UNSUPPORTED');
  assert.match((await unsupported.status()).errorMessage,/CPython 3\.12/);
});
