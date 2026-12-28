import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {acquireCacheLock,atomicJSON,canonicalRoot,noLinks,ownedCache,sha256,verifyAsset} from './files.mjs';
import {downloadAsset} from './download.mjs';
import {childEnv,run,launch,killOwned} from './process.mjs';
import {externalResourcePath} from '../ghostmetal-workbench/runtime-paths.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),worker=path.join(here,'worker.py');
const fallback=reason=>({status:'unavailable',reason,advisoryOnly:true,authorizesActions:false,route:null});
const manifestHash=pins=>createHash('sha256').update(JSON.stringify(pins)).digest('hex');
const nativePath=value=>{if(process.platform!=='win32'||typeof value!=='string')return value;if(value.startsWith('\\\\?\\UNC\\'))return '\\\\'+value.slice(8);return /^\\\\\?\\[A-Za-z]:/.test(value)?value.slice(4):value;};
const messages={PROCESS_FAILED:'Не удалось запустить Python runtime. Проверьте совместимую версию Python.',PROCESS_TIMEOUT:'Время операции истекло; основной чат продолжает работать.',CANCELLED:'Установка отменена. Загруженная часть сохранена для продолжения.',CACHE_PATH_TOO_LONG:'Путь кэша слишком длинный для загрузчика Laya в Windows. Выберите более короткую папку, например C:\\AI.',
  PYTHON_TARGET_UNSUPPORTED:'Этот Python не подходит: нужен CPython 3.12 (на Windows x64 также 3.14). Очистите поле «Python», чтобы использовать встроенный в сборку Python.',
  PYTHON_NOT_FOUND:'Python не найден. Укажите путь к CPython 3.12 (на Windows x64 также 3.14) или очистите поле, чтобы использовать встроенный Python.',
  WORKER_OUTPUT_INVALID:'Выбранный python.exe напечатал в выводе посторонний текст — так делают псевдонимы Microsoft Store или Python-менеджера. Укажите прямой путь к python.exe или очистите поле, чтобы использовать встроенный Python.'};
// A managed python alias can print download progress before delegating to the
// real interpreter; keep the last JSON object instead of failing the parse.
const workerJson=raw=>{const start=raw.indexOf('{'),end=raw.lastIndexOf('}');if(start<0||end<=start)throw Error('WORKER_OUTPUT_INVALID');try{return JSON.parse(raw.slice(start,end+1));}catch{throw Error('WORKER_OUTPUT_INVALID');}};

export function validateCachePath(parent,{platform=process.platform}={}) {
  // The pinned Windows loader uses relative tokenizer paths under its cwd.
  // Reserve room for its longest filename and the native extended-path prefix;
  // this is a loader limit, not a restriction on Linux/macOS or wheel extraction.
  if(platform==='win32'&&path.win32.join(parent,'.ghostmetal-laya-v1','loader-checkpoint').length>220)throw Error('CACHE_PATH_TOO_LONG');
}

const WINDOWS_APPS_RE=/[\\/]microsoft[\\/]windowsapps[\\/]/i;

function windowsFallbackPythons({environment=process.env,exists=existsSync}={}) {
  const found=[];
  const seen=new Set();
  const add=candidate=>{
    if(!candidate||WINDOWS_APPS_RE.test(candidate))return;
    const key=candidate.toLowerCase();
    if(seen.has(key)||!exists(candidate))return;
    seen.add(key);
    found.push(candidate);
  };
  const pathValue=environment.PATH||environment.Path||'';
  for(const dir of pathValue.split(path.win32.delimiter).filter(Boolean)){
    if(WINDOWS_APPS_RE.test(dir))continue;
    add(path.win32.join(dir,'python.exe'));
    add(path.win32.join(dir,'python3.exe'));
  }
  const localAppData=environment.LOCALAPPDATA||'';
  if(localAppData){
    for(const rel of [
      'Python/pythoncore-3.12-64/python.exe',
      'Python/pythoncore-3.14-64/python.exe',
      'Programs/Python/Python312/python.exe',
      'Programs/Python/Python314/python.exe',
    ]) add(path.win32.join(localAppData,rel));
  }
  const programFiles=environment.ProgramFiles||'';
  if(programFiles){
    for(const rel of ['Python312/python.exe','Python314/python.exe']) add(path.win32.join(programFiles,rel));
  }
  return found;
}

export function pythonCandidates({configured='',environment=process.env,platform=process.platform,resourceRoot=process.resourcesPath||environment.GM_RESOURCES_DIR,installRoot=path.resolve(here,'../..'),exists=existsSync}={}) {
  if(configured)return [configured];
  // An explicitly configured executable remains authoritative, even if missing.
  if(environment.DSH_PYTHON)return [environment.DSH_PYTHON];
  const name=platform==='win32'?'python.exe':'bin/python3';
  const appRoot=path.dirname(installRoot);
  const packagedRoot=['app.asar','app.asar.unpacked'].includes(path.basename(appRoot))?path.dirname(appRoot):null;
  const bundled=[resourceRoot&&path.join(resourceRoot,'runtime/primary-runtime/dependencies/python',name),
    // Shipped Python is outside app.asar; prepared builds use sibling folders.
    // Both layouts must work without Electron's process.resourcesPath.
    packagedRoot&&path.join(packagedRoot,'runtime/primary-runtime/dependencies/python',name),
    path.join(installRoot,'runtime/primary-runtime/dependencies/python',name),
    path.resolve(installRoot,'../runtime/primary-runtime/dependencies/python',name),
    path.join(installRoot,'desktop-gm/resources/runtime/primary-runtime/dependencies/python',name),
    path.join(installRoot,'tools/quality-runtime/python',name)].filter(value=>value&&exists(value));
  const fallbacks=platform==='win32'
    ?[...windowsFallbackPythons({environment,exists}),'python','python3']
    :['python3','python'];
  return [...new Set([...bundled,...fallbacks])];
}

export class LayaCore {
  constructor({stateDir,pins,download=downloadAsset,runProcess=run,launchProcess=launch,idleMs=300000,requestMs=1500,loadMs=120000}={}) {
    this.stateDir=path.resolve(stateDir??path.join(process.env.DSH_HOME??path.join(os.homedir(),'.ghostmetal'),'laya'));
    this.file=path.join(this.stateDir,'settings.json');this.pins=pins;this.download=download;this.runProcess=runProcess;this.launchProcess=launchProcess;
    this.idleMs=idleMs;this.requestMs=requestMs;this.loadMs=loadMs;this.phase='uninstalled';this.error=null;this.progress=null;this.actualDevice=null;this.devices=[{id:'cpu',name:'CPU'}];
    this.settings={cachePath:path.join(this.stateDir,'cache'),python:'',device:'auto',deferred:false};
    this.ready=this.initialize();
  }
  async initialize() {
    this.stateDir=await canonicalRoot(this.stateDir);this.file=path.join(this.stateDir,'settings.json');
    this.pins??=JSON.parse(await fs.readFile(path.join(here,'pins.json'),'utf8'));
    try {const stored=JSON.parse(await fs.readFile(await noLinks(this.file),'utf8'));this.validateSettings(stored);this.settings={...this.settings,...stored};}
    catch(e){if(e.code!=='ENOENT'){this.phase='error';this.error='SETTINGS_INVALID';}}
    try{this.settings.cachePath=await canonicalRoot(this.settings.cachePath);validateCachePath(this.settings.cachePath);}
    catch(error){this.phase='error';this.error=error.message;return;}
    try {const root=await ownedCache(this.settings.cachePath);const receipt=JSON.parse(await fs.readFile(path.join(root,'installed.json'),'utf8'));if(receipt.manifestHash===manifestHash(this.pins)){this.phase='installed';this.installed=receipt;}}
    catch(e){if(e.code!=='ENOENT'){this.phase='error';this.error='INSTALL_RECEIPT_INVALID';}}
    // Deliberately no subprocess, probe, download, model warmup, or startup hook.
  }
  validateSettings(value) {
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['cachePath','python','device','deferred'].includes(key)))throw Error('SETTINGS_INVALID');
    if(value.cachePath!==undefined&&(!path.isAbsolute(value.cachePath)||value.cachePath.includes('\0')))throw Error('ABSOLUTE_CACHE_PATH_REQUIRED');
    if(value.cachePath!==undefined)validateCachePath(value.cachePath);
    if(value.python!==undefined&&(typeof value.python!=='string'||value.python.length>2000||(value.python&&!path.isAbsolute(value.python))))throw Error('ABSOLUTE_PYTHON_PATH_REQUIRED');
    if(value.device!==undefined&&!/^(auto|cpu|mps|cuda:\d+|xpu:\d+)$/.test(value.device))throw Error('DEVICE_INVALID');
    if(value.deferred!==undefined&&typeof value.deferred!=='boolean')throw Error('SETTINGS_INVALID');
  }
  async status() {
    await this.ready;
    const runtime=this.installed&&this.pins.runtimes[this.installed.target];
    return {phase:this.phase,error:this.error,errorMessage:messages[this.error]??this.error,settings:{...this.settings},devices:this.devices,
      actualDevice:this.actualDevice,progress:this.progress,advisoryOnly:true,authorizesActions:false,workerRunning:!!this.child,
      checkpoint:{repo:this.pins.checkpoint.repo,revision:this.pins.checkpoint.revision,bytes:this.pins.checkpoint.assets.reduce((n,a)=>n+a.bytes,0)},
      layaVersion:this.pins.layaVersion,supportedTargets:Object.keys(this.pins.runtimes),runtimeBytes:runtime?.assets.reduce((n,a)=>n+a.bytes,0)??null,
      installed:!!this.installed,runtimeQualified:runtime?.nativeQualified??false};
  }
  async configure(args) {
    await this.ready;if(this.operation||this.starting)throw Error('BUSY');this.validateSettings(args);
    if(this.child)await this.stop();const next={...this.settings,...args};next.cachePath=await canonicalRoot(next.cachePath);validateCachePath(next.cachePath);await noLinks(next.cachePath);await atomicJSON(this.file,next);this.settings=next;
    this.installed=null;this.phase='uninstalled';this.error=null;
    try{const root=await ownedCache(next.cachePath),receipt=JSON.parse(await fs.readFile(path.join(root,'installed.json'),'utf8'));if(receipt.manifestHash===manifestHash(this.pins)){this.installed=receipt;this.phase='installed';}}catch(e){if(e.code!=='ENOENT')throw e;}
    return this.status();
  }
  async python(root,signal) {
    const choices=pythonCandidates({configured:this.settings.python});let lastError;
    for(const candidate of choices) {
      try {
        const info=workerJson(await this.runProcess(candidate,['-I','-B','-X','utf8',externalResourcePath(worker),'identity'],{env:childEnv(root),cwd:root,signal,timeoutMs:10000}));
        const target=`${process.platform}-${process.arch}-cp${info.python.replace('.','')}`;
        if(info.implementation!=='CPython'||!this.pins.runtimes[target])throw Error('PYTHON_TARGET_UNSUPPORTED');
        return {python:info.executable,target,pythonSha256:await sha256(info.executable)};
      }catch(e){lastError=e;if(this.settings.python||process.env.DSH_PYTHON||signal?.aborted)throw e;}
    }
    throw lastError?.message==='PYTHON_TARGET_UNSUPPORTED'?lastError:Error('PYTHON_NOT_FOUND');
  }
  async install() {
    await this.ready;if(this.operation||this.child||this.starting)throw Error('BUSY');
    validateCachePath(this.settings.cachePath);
    const controller=new AbortController();this.controller=controller;this.phase='preparing';this.error=null;
    this.operation=this.performInstall(controller.signal).catch(error=>{this.phase=controller.signal.aborted?'cancelled':'error';this.error=controller.signal.aborted?'CANCELLED':error.message;this.failure=error;}).finally(()=>{this.operation=null;this.controller=null;});
    return this.status();
  }
  async performInstall(signal) {
    const root=await ownedCache(this.settings.cachePath,{create:true});await fs.mkdir(path.join(root,'tmp'),{recursive:true});
    const release=await acquireCacheLock(root);
    try {await this.installLocked(root,signal);}finally{await release();}
  }
  async installLocked(root,signal) {
    const identity=await this.python(root,signal),runtime=this.pins.runtimes[identity.target],assets=[...runtime.assets,...this.pins.checkpoint.assets];
    const total=assets.reduce((n,a)=>n+a.bytes,0);let complete=0;
    this.phase='downloading';
    for(const asset of assets) {
      await this.download(root,asset,{signal,onProgress:(bytes)=>{this.progress={bytes:complete+bytes,total,asset:asset.path};}});complete+=asset.bytes;
    }
    signal.throwIfAborted();this.phase='installing';
    const venv=path.join(root,'runtime'),python=nativePath(path.join(venv,process.platform==='win32'?'Scripts/python.exe':'bin/python'));
    await noLinks(venv);
    await fs.rm(venv,{recursive:true,force:true});
    await this.runProcess(identity.python,['-I','-B','-X','utf8','-m','venv',nativePath(venv)],{env:childEnv(root),cwd:root,signal,timeoutMs:120000});
    // No resolver, sdist/build hooks, remote index, credentials, or mutable "latest".
    await this.runProcess(python,['-I','-B','-X','utf8','-m','pip','--isolated','install','--no-index','--no-deps','--no-compile','--force-reinstall','--disable-pip-version-check',...runtime.assets.map(a=>nativePath(path.join(root,a.path)))],{env:childEnv(root),cwd:root,signal,timeoutMs:180000});
    this.phase='verifying';
    const probe=workerJson(await this.runProcess(python,['-I','-B','-X','utf8',nativePath(externalResourcePath(worker)),'probe','--root',nativePath(root),'--pins',nativePath(externalResourcePath(path.join(here,'pins.json'))),'--target',identity.target],{env:childEnv(root),cwd:root,signal,timeoutMs:120000}));
    if(probe.layaVersion!==this.pins.layaVersion)throw Error('RUNTIME_VERSION_MISMATCH');
    const receipt={schema:1,manifestHash:manifestHash(this.pins),...identity,venvPythonSha256:await sha256(python),torchVersion:probe.torchVersion};
    await atomicJSON(path.join(root,'installed.json'),receipt);this.installed=receipt;this.devices=probe.devices;this.phase='installed';this.progress=null;
    this.settings.deferred=false;await atomicJSON(this.file,this.settings);
  }
  async cancel() {await this.ready;this.controller?.abort(Error('CANCELLED'));if(this.operation)await this.operation;return this.status();}
  async installedRuntime() {
    if(!this.installed)throw Error('NOT_INSTALLED');
    const root=await ownedCache(this.settings.cachePath),receipt=JSON.parse(await fs.readFile(path.join(root,'installed.json'),'utf8'));
    try{await fs.stat(path.join(root,'install.lock'));throw Error('CACHE_BUSY');}catch(error){if(error.code!=='ENOENT')throw error;}
    if(receipt.manifestHash!==manifestHash(this.pins)||!this.pins.runtimes[receipt.target])throw Error('INSTALL_RECEIPT_INVALID');
    const python=nativePath(path.join(root,'runtime',process.platform==='win32'?'Scripts/python.exe':'bin/python'));
    // venv Python is an intentional interpreter symlink on POSIX, resolved and
    // hashed against installation receipt. All model/cache paths refuse links.
    if(await sha256(python)!==receipt.venvPythonSha256||await sha256(receipt.python)!==receipt.pythonSha256)throw Error('PYTHON_CHANGED');
    for(const asset of [...this.pins.runtimes[receipt.target].assets,...this.pins.checkpoint.assets])await verifyAsset(root,asset);
    return {root,python};
  }
  async probe() {
    await this.ready;if(this.operation||this.starting)throw Error('BUSY');
    const {root,python}=await this.installedRuntime();
    const result=workerJson(await this.runProcess(python,['-I','-B','-X','utf8',nativePath(externalResourcePath(worker)),'probe','--root',nativePath(root),'--pins',nativePath(externalResourcePath(path.join(here,'pins.json'))),'--target',this.installed.target],{env:childEnv(root),cwd:root,timeoutMs:120000}));this.devices=result.devices;return this.status();
  }
  async start() {
    await this.ready;if(this.child)return this.status();if(this.operation||this.starting)throw Error('BUSY');
    this.starting=true;this.phase='starting';this.error=null;const generation=this.generation=(this.generation??0)+1;
    try {
      const {root,python}=await this.installedRuntime();
      if(generation!==this.generation)throw Error('START_CANCELLED');
      const child=this.launchProcess(python,['-I','-B','-X','utf8',nativePath(externalResourcePath(worker)),'serve','--root',nativePath(root),'--pins',nativePath(externalResourcePath(path.join(here,'pins.json'))),'--target',this.installed.target,'--device',this.settings.device],{env:childEnv(root),cwd:root});
      this.child=child;this.buffer='';this.pending=null;this.stderr='';
      await new Promise((resolve,reject)=>{
        let ready=false;const timer=setTimeout(()=>{killOwned(child);reject(Error('MODEL_LOAD_TIMEOUT'));},this.loadMs);timer.unref?.();
        child.stdout.on('data',chunk=>{
          this.buffer+=chunk.toString();if(Buffer.byteLength(this.buffer)>32768){killOwned(child);reject(Error('WORKER_OUTPUT_LIMIT'));return;}
          for(;;){const at=this.buffer.indexOf('\n');if(at<0)break;const raw=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);
            let message;try{message=JSON.parse(raw);}catch{killOwned(child);reject(Error('WORKER_PROTOCOL_INVALID'));return;}
            if(!ready&&message.type==='ready'){ready=true;clearTimeout(timer);this.actualDevice=message.actualDevice;this.devices=message.devices;this.phase='ready';this.armIdle();resolve();}
            else if(this.pending&&message.id===this.pending.id){const pending=this.pending;this.pending=null;clearTimeout(pending.timer);this.actualDevice=message.actualDevice??this.actualDevice;this.armIdle();pending.resolve(message);}
          }
        });
        child.stderr.on('data',chunk=>{this.stderr=(this.stderr+chunk.toString()).slice(-2000);});
        child.once('error',error=>{clearTimeout(timer);reject(Error(error.code??'WORKER_START_FAILED'));});
        child.once('close',()=>{clearTimeout(timer);if(this.child===child){this.child=null;this.actualDevice=null;if(this.phase==='ready')this.phase='installed';}if(this.pending){clearTimeout(this.pending.timer);this.pending.resolve({error:'WORKER_EXITED'});this.pending=null;}if(!ready)reject(Error('WORKER_LOAD_FAILED'));});
      });
    }catch(error){this.phase='error';this.error=error.message;killOwned(this.child);this.child=null;this.actualDevice=null;}
    finally{this.starting=false;}
    return this.status();
  }
  armIdle(){clearTimeout(this.idleTimer);this.idleTimer=setTimeout(()=>this.stop(),this.idleMs);this.idleTimer.unref?.();}
  async stop() {
    this.generation=(this.generation??0)+1;
    clearTimeout(this.idleTimer);const child=this.child;this.child=null;this.actualDevice=null;
    if(child){await new Promise(resolve=>{if(child.exitCode!==null){resolve();return;}child.once('close',resolve);killOwned(child);});}
    if(this.installed)this.phase='installed';return this.status();
  }
  async advise(text) {
    await this.ready;if(typeof text!=='string'||text.length<1||text.length>4000)return fallback('INPUT_SIZE_LIMIT');
    if(this.phase!=='ready'||!this.child)return fallback('LOCAL_ROUTER_NOT_RUNNING');
    if(this.pending)return fallback('LOCAL_ROUTER_BUSY');
    clearTimeout(this.idleTimer);const id=randomUUID(),child=this.child;
    const result=await new Promise(resolve=>{const timer=setTimeout(()=>{this.pending=null;killOwned(child);resolve({error:'ADVISORY_TIMEOUT'});},this.requestMs);timer.unref?.();this.pending={id,timer,resolve};child.stdin.write(JSON.stringify({id,type:'advice',text})+'\n',error=>{if(error&&this.pending?.id===id){clearTimeout(timer);this.pending=null;resolve({error:'WORKER_WRITE_FAILED'});}});});
    if(result.error||!['coding','documents','research','images','general'].includes(result.route))return fallback(result.error??'INVALID_ROUTE');
    return {status:'suggested',route:result.route,elapsedMs:result.elapsedMs,actualDevice:result.actualDevice,advisoryOnly:true,authorizesActions:false};
  }
  async close(){await this.cancel();await this.stop();}
}
