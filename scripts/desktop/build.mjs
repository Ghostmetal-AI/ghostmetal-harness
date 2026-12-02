import fs from 'node:fs/promises';
import {createWriteStream,createReadStream} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {fetchUpstream} from '../upstream/fetch.mjs';
import {buildEnvironment} from '../runtime/npm.mjs';
import {patchSource,desktopTempRoot} from './patch-source.mjs';
export {desktopTempRoot};
import {sanitizeBytecode} from './sanitize-bytecode.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const TARGETS={
 'win-x64':{platform:'win32',arch:'x64',builder:'--win'},
 'linux-x64':{platform:'linux',arch:'x64',builder:'--linux'},
 'mac-arm64':{platform:'darwin',arch:'arm64',builder:'--mac'},
 'mac-x64':{platform:'darwin',arch:'x64',builder:'--mac'},
};
const hash=b=>createHash('sha256').update(b).digest('hex');
export function nativeTarget(name,platform=process.platform,arch=process.arch){
 const target=TARGETS[name];if(!target||target.platform!==platform||target.arch!==arch)throw Error('DESKTOP_NATIVE_TARGET_REQUIRED');return target;
}
export function desktopBuilderArgs(target,{packageMode='installer'}={}){
 if(!['installer','directory'].includes(packageMode)||packageMode==='directory'&&target.platform!=='win32')throw Error('INVALID_DESKTOP_PACKAGE_MODE');
 return ['exec','electron-builder','--config','electron-builder.config.mjs',target.builder,'--'+target.arch,
  ...(packageMode==='directory'?['--dir']:[]),'--publish','never'];
}
export function desktopEnvironment(directory,pnpmDirectory,lock,target){
 const env=buildEnvironment(directory);
 // The upstream NSIS helper locates vswhere under ProgramFiles(x86).
 // Preserve only OS directory variables, never arbitrary build credentials.
 for(const name of ['ProgramFiles','ProgramFiles(x86)','ProgramW6432','SystemDrive']){
  const value=Object.entries(process.env).find(([key])=>key.toLowerCase()===name.toLowerCase())?.[1];
  if(value)env[name]=value;
 }
 // Linux qualification needs the caller-owned display and persistent Secret
 // Service session. Preserve only their socket/auth references; a private
 // dbus-run-session must reach the actual Host, not just the build parent.
 if(target.platform==='linux')for(const name of ['DISPLAY','XAUTHORITY','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR'])if(process.env[name])env[name]=process.env[name];
 // macOS qualification needs the disposable unlocked CI keychain reference so
 // isolated-HOME profile smoke tests resolve the temporary CI keychain.
 if(target.platform==='darwin')for(const name of ['GM_QUALIFICATION_MACOS_KEYCHAIN','GM_QUALIFICATION_MACOS_PLIST'])if(process.env[name])env[name]=process.env[name];
 // Match the pinned upstream package driver: NSIS cannot decode automatically
 // selected ARM64 filters found in a mixed-architecture dependency payload.
 // Also avoid NTFS hardlinks from the pnpm store on Windows: GetFinalPathNameByHandleW
 // (Node fs.realpathSync / TypeScript ts.sys.realpath) can return an extensionless
 // store path like D:\.pnpm-store\v11\files\..., breaking zod relative re-exports in Typert.
 if(target.platform==='win32'){
  env.ELECTRON_BUILDER_7Z_FILTER='BCJ';
  env.pnpm_config_package_import_method='copy';
 }
 delete env.npm_config_ignore_scripts;
 const inheritedPath=Object.entries(env).find(([name])=>name.toUpperCase()==='PATH')?.[1];
 for(const key of Object.keys(env))if(key.toUpperCase()==='PATH')delete env[key];
 env.PATH=[path.dirname(process.execPath),pnpmDirectory,inheritedPath].filter(Boolean).join(path.delimiter);
 return {...env,PYTHONDONTWRITEBYTECODE:'1',DSH_TELEMETRY_DISABLED:'1',DSH_DESKTOP_APP_ID:'io.ghostmetal.desktop.preview',DSH_DESKTOP_UNSIGNED:'1',
  CSC_IDENTITY_AUTO_DISCOVERY:'false',DSH_DESKTOP_TARGET_PLATFORM:target.platform,DSH_DESKTOP_TARGET_ARCH:target.arch,
  DSH_DESKTOP_BUILD_COMMIT:lock.commit,DSH_DESKTOP_BUILD_DIRTY:'1',DSH_CLIENT_COMMIT_HASH:lock.commit,DSH_CLIENT_GIT_DIRTY:'true',
  DSH_DESKTOP_PACKAGE_CACHE_DIR:path.join(ROOT,'.build/desktop-cache'),DSH_RESOURCE_DOWNLOAD_TIMEOUT_MS:'300000'};
}
export async function runDesktopStep(command,args,{cwd,env,log,timeoutMs=1800000,forwardOutput=true}){
 const stream=createWriteStream(log,{flags:'wx'});
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd,env,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
  let expired=false,termination=Promise.resolve();
  const timer=setTimeout(()=>{
   expired=true;
   // Every process here is our freshly spawned build tree. Kill descendants as
   // well, otherwise compiler/download children can continue after CI timeout.
   if(process.platform==='win32')termination=new Promise(done=>{
    const killer=spawn(path.join(process.env.SystemRoot??'C:/Windows','System32/taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
    killer.once('error',done);killer.once('close',done);
   });
   else {try{process.kill(-child.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')child.kill('SIGKILL');}}
  },timeoutMs);
  for(const pipe of [child.stdout,child.stderr])pipe.on('data',bytes=>{stream.write(bytes);if(forwardOutput)process.stdout.write(bytes);});
  child.once('error',error=>{clearTimeout(timer);stream.end();reject(error);});
  child.once('close',async code=>{
   clearTimeout(timer);await termination;
   stream.end(()=>{if(code!==0||expired){const error=Error((expired?'DESKTOP_STEP_DEADLINE':'DESKTOP_STEP_FAILED')+': '+path.basename(log));error.code=expired?'DESKTOP_STEP_DEADLINE':'DESKTOP_STEP_FAILED';reject(error);}else resolve();});
  });
  stream.once('error',error=>{clearTimeout(timer);child.kill('SIGKILL');reject(error);});
 });
}
export function shouldRetryWindowsTypert(logText,platform=process.platform){
 return platform==='win32'
  &&typeof logText==='string'
  &&logText.includes('Typert analysis or emission failed; no artifact file changed')
  &&logText.includes('type symbol unknown has no declaration');
}
async function inspectZodDeclarations(source){
 const entry=path.join(source,'packages/experimental/action-cards/node_modules/zod/index.d.cts');
 try{
  const real=await fs.realpath(entry);
  const info=await fs.stat(real);
  return {readable:info.isFile()&&info.size>0,entry,real,bytes:info.size};
 }catch(error){
  return {readable:false,entry,code:error.code??'ERR',message:error.message};
 }
}
export async function buildDesktop({targetName,id,compileOnly=false,packageMode='installer',narbReuseDirectory,waitForCandidate}){
 const target=nativeTarget(targetName);
 desktopBuilderArgs(target,{packageMode});
 if(narbReuseDirectory&&(packageMode!=='directory'||!path.isAbsolute(narbReuseDirectory)))throw Error('NARB_REUSE_REQUIRES_EXPLICIT_UNPACKED_PREVIEW');
 if(!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(id??''))throw Error('INVALID_DESKTOP_BUILD_ID');
 const receiptDir=path.join(ROOT,'.build/desktop',id);await fs.mkdir(path.dirname(receiptDir),{recursive:true});await fs.mkdir(receiptDir);
 // Windows runners expose TEMP with an 8.3 user alias and long usernames can
 // push packaged LibreOffice paths over MAX_PATH. Canonicalize a short root.
 const tempRoot=await fs.realpath(desktopTempRoot());
 const sourceParent=await fs.mkdtemp(path.join(tempRoot,'gm-'));
 const source=path.join(sourceParent,'source');
 const lock=JSON.parse(await fs.readFile(path.join(ROOT,'upstream.lock.json'),'utf8'));
 const receipt={schema:1,id,target:targetName,sourceDirectory:source,upstreamCommit:lock.commit,sourceArchiveSha256:lock.archive.sha256,
  status:'PREPARING',packageMode,steps:[],signed:false,notarized:false,published:false,releaseQualified:false};
 const save=()=>fs.writeFile(path.join(receiptDir,'build.json'),JSON.stringify(receipt,null,2)+'\n');await save();
 const pnpm=path.join(ROOT,'packaging/toolchain/node_modules/pnpm/bin/pnpm.cjs');
 const env=desktopEnvironment(source,path.join(ROOT,'packaging/toolchain/node_modules/.bin'),lock,target);
 env.GM_DESKTOP_PACKAGE_MODE=packageMode;
 if(narbReuseDirectory)env.GM_NARB_REUSE_DIRECTORY=narbReuseDirectory;
 let step=0;
 const invoke=async(label,cmd,args,cwd=source)=>{
   const name=String(++step).padStart(2,'0')+'-'+label;console.log('GM DESKTOP STEP: '+name);
   await runDesktopStep(cmd,args,{cwd,env,log:path.join(receiptDir,name+'.log')});
   receipt.steps.push({name,status:'passed'});await save();
 };
 const pnpmRun=(label,args,cwd=source)=>invoke(label,process.execPath,[pnpm,...args],cwd);
 try{
  const archive=await fetchUpstream({lock,directory:path.join(ROOT,'.build/upstream')});
  await invoke('extract',process.env.GM_BUILD_PYTHON??(process.platform==='win32'?'python':'python3'),['-B',path.join(ROOT,'scripts/desktop/extract-source.py'),
   '--archive',archive.archive,'--destination',source,'--lock',path.join(ROOT,'upstream.lock.json')],ROOT);
  for(const name of ['.npmrc.empty','.npmrc.global.empty'])await fs.writeFile(path.join(source,name),'');
  const patched=await patchSource(source);receipt.sourcePatches=patched.changes;await save();
  await pnpmRun('dependencies',['install','--frozen-lockfile',...(target.platform==='win32'?['--config.package-import-method=copy']:[])]);
  await invoke('builder-config',process.execPath,[path.join(ROOT,'scripts/desktop/config-smoke.mjs'),source],ROOT);
  await invoke('branding',process.execPath,[path.join(ROOT,'scripts/desktop/brand.mjs'),source]);
  const compileStepNumber=step+1;
  try{
   await pnpmRun('compile',['run','build','--profile','local']);
  }catch(compileError){
   if(target.platform!=='win32')throw compileError;
   const compileLog=await fs.readFile(path.join(receiptDir,String(compileStepNumber).padStart(2,'0')+'-compile.log'),'utf8').catch(()=>'');
   const zodCheck=await inspectZodDeclarations(source);
   console.log('GM WIN32 COMPILE DIAGNOSTIC:',JSON.stringify(zodCheck));
   if(!shouldRetryWindowsTypert(compileLog,target.platform)||!zodCheck.readable)throw compileError;
   // TypeScript 6 ts.sys.readFile swallows transient Windows EBUSY/EACCES locks
   // as undefined; retry once when zod declarations are verified readable on disk.
   await new Promise(resolve=>setTimeout(resolve,2000));
   await pnpmRun('compile-retry',['run','build','--profile','local']);
  }
  await invoke('client-slots',process.execPath,[path.join(ROOT,'scripts/desktop/client-slots-smoke.mjs'),source],ROOT);
  await invoke('client-locale',process.execPath,[path.join(ROOT,'scripts/desktop/client-locale-smoke.mjs'),source],ROOT);
  await invoke('mandatory-status',process.execPath,[path.join(ROOT,'scripts/desktop/mandatory-status-smoke.mjs'),source],ROOT);
  if(compileOnly){receipt.status='SOURCE_COMPILED_ONLY';await save();return receipt;}
  const narbLock=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/narb-source.json'),'utf8'));
  env.GM_NARB_SOURCE=path.join(sourceParent,'narb-source');
  env.GM_NARB_OUTPUT=path.join(receiptDir,'narb');
  env.BUILD_TARGET=targetName;
  await invoke('narb-clone','git',['clone','--no-checkout',narbLock.repository,env.GM_NARB_SOURCE],ROOT);
  await invoke('narb-checkout','git',['-C',env.GM_NARB_SOURCE,'checkout','--detach',narbLock.commit],ROOT);
  await invoke('narb-dependencies',process.execPath,[path.join(ROOT,'packaging/narb-toolchain/node_modules/pnpm/bin/pnpm.cjs'),'--dir',env.GM_NARB_SOURCE,'install','--frozen-lockfile','--ignore-scripts'],ROOT);
  await invoke('narb-qualification',process.execPath,[path.join(ROOT,'scripts/desktop/qualify-narb.mjs')],ROOT);
  const app=path.join(source,'apps/desktop'),outputs=path.join(app,'.desktop-build/targets',targetName);
  await pnpmRun('pack-dsh',['exec','tsx','apps/desktop/scripts/pack-local-packages.ts','--concurrency','4','--out',path.join(outputs,'packed/dsh')]);
  await pnpmRun('pack-private-host',['--dir','apps/desktop-host','pack','--pack-destination',path.join(outputs,'packed/dsh')]);
  await pnpmRun('pack-vendor',['run','release:pack','--family','vendor','--concurrency','4','--out',path.join(outputs,'packed/vendor')]);
  await fs.mkdir(path.join(outputs,'packed/landlock'),{recursive:true});
  await pnpmRun('native-types',['--dir','native/system','run','build:ts']);
  await pnpmRun('pack-native',['--dir','native/system/packages/entry','pack','--pack-destination',path.join(outputs,'packed/landlock')]);
  await pnpmRun('primary-runtime',['run','prepare:runtime'],app);
  await invoke('python-workers',process.execPath,[path.join(ROOT,'scripts/python-workers/stage.mjs'),path.join(outputs,'runtime'),
   path.join(outputs,'runtime/primary-runtime/dependencies/python',target.platform==='win32'?'python.exe':'bin/python3'),
   targetName,path.join(ROOT,'.build/python-worker-cache')],ROOT);
  await pnpmRun('source-package-set',['run','prepare:packages'],app);
  // Run the unchanged payload/Host smoke after the qualified NARB replacement
  // is sealed into the final GM tree, so Electron 44.9.1 can load it safely.
  await pnpmRun('upstream-runtime',['run','prepare:dsh','--defer-runtime-smoke'],app);
  let candidateDirectory;
  if(waitForCandidate){
   receipt.status='WAITING_FOR_VERIFIED_CANDIDATE';await save();
   candidateDirectory=await waitForCandidate();
   if(typeof candidateDirectory!=='string'||!path.isAbsolute(candidateDirectory))throw Error('VERIFIED_CANDIDATE_PATH_REQUIRED');
   receipt.status='PREPARING';await save();
  }
  await pnpmRun('gm-runtime',['exec','tsx',path.join(ROOT,'scripts/desktop/integrate-runtime.mjs'),source,targetName,id,...(candidateDirectory?[candidateDirectory]:[])]);
  receipt.pythonBytecode=await sanitizeBytecode({directory:path.join(outputs,'runtime/primary-runtime'),scopeRoot:outputs});
  await save();
  await pnpmRun('package',desktopBuilderArgs(target,{packageMode}),app);
  await pnpmRun('packaged-smoke',['exec','tsx',path.join(ROOT,'scripts/desktop/smoke.mjs'),source,targetName]);
  await invoke('external-workers',process.execPath,[path.join(ROOT,'scripts/desktop/external-workers-smoke.mjs'),source,targetName]);
  const packagedRoot=path.join(outputs,'unsigned-artifacts',target.platform==='win32'?'win-unpacked':target.platform==='linux'?'linux-unpacked':target.arch==='arm64'?'mac-arm64':'mac');
  const packagedRuntime=target.platform==='darwin'?path.join(packagedRoot,'GhostMetal Preview.app/Contents/Resources/runtime/primary-runtime'):path.join(packagedRoot,'resources/runtime/primary-runtime');
  receipt.packagedBytecode=await sanitizeBytecode({directory:packagedRuntime,scopeRoot:outputs,checkOnly:true});
  await save();
  if(packageMode==='directory'){
   const unpacked=path.join(outputs,'unsigned-artifacts/win-unpacked');
   const archive=path.join(receiptDir,'ghostmetal-preview-'+lock.toolchain.dsh+'-win-x64-unpacked.zip');
   const inventory=path.join(receiptDir,'unpacked-inventory.json');
   await invoke('archive-directory',path.join(outputs,'runtime/primary-runtime/dependencies/python/python.exe'),
    ['-I','-B',path.join(ROOT,'scripts/desktop/package-directory.py'),unpacked,archive,inventory],ROOT);
   const digest=createHash('sha256');for await(const chunk of createReadStream(archive))digest.update(chunk);
   receipt.artifacts=[{file:path.basename(archive),bytes:(await fs.stat(archive)).size,sha256:digest.digest('hex')}];
   receipt.unpackedDirectory=unpacked;receipt.status='UNSIGNED_UNPACKED_PREVIEW';await save();return receipt;
  }
  const out=path.join(outputs,'unsigned-artifacts');const artifacts=[];
  for(const entry of await fs.readdir(out,{withFileTypes:true})){
   if(!entry.isFile()||!/(?:\.exe|\.dmg|\.AppImage|\.deb)$/.test(entry.name))continue;
   const bytes=await fs.readFile(path.join(out,entry.name));if(bytes.length<1024)throw Error('INVALID_DESKTOP_ARTIFACT');
   await fs.copyFile(path.join(out,entry.name),path.join(receiptDir,entry.name));artifacts.push({file:entry.name,bytes:bytes.length,sha256:hash(bytes)});
  }
  if(!artifacts.length)throw Error('NO_NATIVE_DESKTOP_ARTIFACT');
  receipt.artifacts=artifacts;receipt.status='UNSIGNED_PREVIEW_PACKAGED';await save();return receipt;
 }catch(error){receipt.status='FAILED';receipt.error=error.message;await save();throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const reuse=process.argv.indexOf('--reuse-narb');console.log(JSON.stringify(await buildDesktop({targetName:process.argv[2],id:process.argv[3],compileOnly:process.argv.includes('--compile-only'),
  packageMode:process.argv.includes('--unpacked-only')?'directory':'installer',narbReuseDirectory:reuse<0?undefined:process.argv[reuse+1]}),null,2));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
