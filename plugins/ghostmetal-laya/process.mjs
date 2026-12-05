import {spawn,spawnSync} from 'node:child_process';
import path from 'node:path';
import {sanitizedChildEnv} from '../ghostmetal-assurance/security.mjs';

export function childEnv(root,source=process.env) {
  const env={};for(const key of ['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT','SYSTEMDRIVE','LANG','LC_ALL'])if(source[key])env[key]=source[key];
  return {...env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,TEMP:path.join(root,'tmp'),TMP:path.join(root,'tmp'),TMPDIR:path.join(root,'tmp'),
    HF_HOME:path.join(root,'hf'),HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',DO_NOT_TRACK:'1',
    PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1',TOKENIZERS_PARALLELISM:'false',OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',USE_TF:'0',USE_FLAX:'0',
    TORCHINDUCTOR_CACHE_DIR:path.join(root,'torch-cache'),PIP_CONFIG_FILE:process.platform==='win32'?'NUL':'/dev/null',PIP_DISABLE_PIP_VERSION_CHECK:'1'};
}
export function killOwned(child) {
  if(!child?.pid||child.exitCode!==null)return;
  if(process.platform==='win32')spawnSync('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:5000,env:sanitizedChildEnv()});
  else {try{process.kill(-child.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')child.kill('SIGKILL');}}
}
export function launch(command,args,options={}) {return spawn(command,args,{stdio:['pipe','pipe','pipe'],windowsHide:true,detached:process.platform!=='win32',...options});}
export async function run(command,args,{env,cwd,signal,timeoutMs=30000,maxOutput=262144}={}) {
  signal?.throwIfAborted();const child=launch(command,args,{env,cwd});let stdout='',stderr='',failure;
  return new Promise((resolve,reject)=>{
    const abort=()=>{failure=signal?.reason??Error('CANCELLED');killOwned(child);};signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>{failure=Error('PROCESS_TIMEOUT');killOwned(child);},timeoutMs);timer.unref?.();
    child.stdin.end();child.stdout.on('data',chunk=>{stdout+=chunk.toString();if(Buffer.byteLength(stdout)>maxOutput){failure=Error('PROCESS_OUTPUT_LIMIT');killOwned(child);}});
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString()).slice(-4096);});
    child.once('error',error=>{failure=error;});
    child.once('close',code=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(failure)reject(Object.assign(failure,{diagnostic:stderr.slice(-1500)}));else if(code!==0)reject(Object.assign(Error('PROCESS_FAILED'),{diagnostic:stderr.slice(-1500)}));else resolve(stdout);});
  });
}
