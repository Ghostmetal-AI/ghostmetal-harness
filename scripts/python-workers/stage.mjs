import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {downloadAsset} from '../../plugins/ghostmetal-laya/download.mjs';
import {canonicalRoot,noLinks} from '../../plugins/ghostmetal-laya/files.mjs';
import {run} from '../../plugins/ghostmetal-laya/process.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../..');
const nativeTarget=()=>`${({win32:'win',darwin:'mac',linux:'linux'})[process.platform]}-${process.arch}`;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function environment(home){
  const env={HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:home,TMP:home,TMPDIR:home,PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1'};
  for(const key of ['SystemRoot','WINDIR','COMSPEC','PATHEXT'])if(process.env[key])env[key]=process.env[key];
  return env;
}
export async function stagePythonWorkers({runtimeRoot,python,target=nativeTarget(),cacheDir,signal}={}){
  if(!path.isAbsolute(runtimeRoot??'')||!path.isAbsolute(python??'')||target!==nativeTarget())throw Error('PYTHON_LAYER_NATIVE_ABSOLUTE_PATH_REQUIRED');
  runtimeRoot=await canonicalRoot(runtimeRoot);await noLinks(runtimeRoot);
  const primary=await fs.stat(path.join(runtimeRoot,'primary-runtime'));if(!primary.isDirectory())throw Error('PRIMARY_RUNTIME_REQUIRED');
  const pinsFile=path.join(root,'packaging/python-worker-deps.json'),raw=await fs.readFile(pinsFile),pins=JSON.parse(raw),spec=pins.targets?.[target];
  if(pins.schema!==1||!spec)throw Error('PYTHON_LAYER_TARGET_UNPINNED');
  const temp=await fs.realpath(os.tmpdir()),env=environment(temp);
  const identity=JSON.parse(await run(python,['-I','-B','-c','import json,sys;print(json.dumps({"python":"%s.%s"%sys.version_info[:2],"implementation":sys.implementation.name}))'],{env,signal,timeoutMs:15000}));
  if(identity.python!==spec.python||identity.implementation!=='cpython')throw Error('PYTHON_LAYER_ABI_MISMATCH');
  const destination=path.join(runtimeRoot,'gm-python-workers'),lockSha256=hash(raw);
  const verifier=path.join(root,'plugins/ghostmetal-workbench/python_dependencies.py');
  const verify=()=>run(python,['-I','-B','-c','import importlib.util,sys; s=importlib.util.spec_from_file_location("gm_dependencies",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.verify_layer(sys.argv[2]);print("verified")',verifier,destination],{env,signal,timeoutMs:60000});
  try{
    const receipt=JSON.parse(await fs.readFile(path.join(destination,'manifest.json'),'utf8'));
    if(receipt.lockSha256!==lockSha256)throw Error('PYTHON_LAYER_LOCK_CHANGED_USE_FRESH_BUILD');
    await verify();return {status:'PYTHON_WORKER_LAYER_VERIFIED',target,lockSha256,manifestSha256:hash(await fs.readFile(path.join(destination,'manifest.json'))),packages:receipt.packages.length};
  }catch(error){if(error.code!=='ENOENT')throw error;try{await fs.stat(destination);throw Error('PYTHON_LAYER_INCOMPLETE_USE_FRESH_BUILD');}catch(missing){if(missing.code!=='ENOENT')throw missing;}}
  const cache=await canonicalRoot(cacheDir??path.join(root,'.build/python-worker-cache'));await fs.mkdir(cache,{recursive:true});await noLinks(cache);
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(4,spec.assets.length)},async()=>{for(;;){const index=cursor++;if(index>=spec.assets.length)return;await downloadAsset(cache,spec.assets[index],{signal});}}));
  const staged=path.join(runtimeRoot,'.gm-python-workers-'+randomUUID());
  try{
    await run(python,['-I','-B',path.join(here,'install_layer.py'),'--pins',pinsFile,'--target',target,'--wheel-root',cache,'--destination',staged],{env,signal,timeoutMs:180000,maxOutput:1048576});
    signal?.throwIfAborted();await fs.rename(staged,destination);await verify();
  }finally{
    if(path.dirname(staged)!==runtimeRoot||!path.basename(staged).startsWith('.gm-python-workers-'))throw Error('PYTHON_LAYER_CLEANUP_SCOPE_INVALID');
    await fs.rm(staged,{recursive:true,force:true});
  }
  const receipt=JSON.parse(await fs.readFile(path.join(destination,'manifest.json'),'utf8'));
  return {status:'PYTHON_WORKER_LAYER_VERIFIED',target,lockSha256,manifestSha256:hash(await fs.readFile(path.join(destination,'manifest.json'))),packages:receipt.packages.length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  console.log(JSON.stringify(await stagePythonWorkers({runtimeRoot:path.resolve(process.argv[2]),python:path.resolve(process.argv[3]),target:process.argv[4],cacheDir:process.argv[5]&&path.resolve(process.argv[5])}),null,2));
}
