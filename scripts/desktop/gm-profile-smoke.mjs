import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';

// This subprocess runs with Electron's real ASAR-aware filesystem. It cannot
// use a substitute unpacked tree when validating an installer.
async function prepare(root,home,profile){
 const {prepareDesktopProfile}=await import(pathToFileURL(path.join(root,'gm/distribution.mjs')).href);
 await prepareDesktopProfile({runtimeRoot:root,home,profileDir:profile});
}
export async function smokeGmProfile({source,root,node,resourcesRuntime,environment=process.env}){
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'gm-desktop-profile-smoke-'));
 const profile=path.join(home,'profiles/desktop');
 const {createPluginProfile}=await import(pathToFileURL(path.join(source,'apps/desktop/src/project-manager.ts')).href);
 const {DesktopHostProcess}=await import(pathToFileURL(path.join(source,'apps/desktop/src/host-process.ts')).href);
 const env={...environment,DSH_HOME:home,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
  XDG_CONFIG_HOME:home,XDG_STATE_HOME:home,XDG_CACHE_HOME:home,DSH_TELEMETRY_DISABLED:'1',NODE_OPTIONS:''};
 for(const key of Object.keys(env))if(/(?:API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key))delete env[key];
 const host=new DesktopHostProcess(node,root,profile,undefined,env,undefined,path.join(resourcesRuntime,'primary-runtime'),
  {pnpm:path.join(resourcesRuntime,'primary-runtime/dependencies/pnpm/bin/pnpm.mjs'),nodeBin:path.join(resourcesRuntime,'bin')});
 let timer;
 try{
  createPluginProfile(profile);
  if(process.platform==='darwin'&&environment.GM_QUALIFICATION_MACOS_PLIST){
   const plistTarget=path.join(home,'Library','Preferences','com.apple.security.plist');
   await fs.mkdir(path.dirname(plistTarget),{recursive:true});
   await fs.mkdir(path.join(home,'Library','Keychains'),{recursive:true});
   await fs.copyFile(environment.GM_QUALIFICATION_MACOS_PLIST,plistTarget);
  }
  await promisify(execFile)(node,[fileURLToPath(import.meta.url),'--prepare',root,home,profile],{
   windowsHide:true,timeout:60000,env:{...env,ELECTRON_RUN_AS_NODE:'1'}});
  await fs.writeFile(path.join(profile,'cordis.patch.yml'),'- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n');
  const ready=await Promise.race([host.start(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('GM_PROFILE_HOST_TIMEOUT')),120000);})]);
  clearTimeout(timer);
  const login=await fetch(ready.url,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  await login.body?.cancel();
  const cookie=login.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  if(!cookie)throw Error('GM_PROFILE_AUTH_COOKIE_MISSING');
  const rpc=async(namespace,method,args={})=>{
   const rpcId=randomUUID(),name=namespace+'/'+method;
   const response=await fetch(new URL('/api/'+name,ready.url),{method:'POST',headers:{cookie,'content-type':'application/json'},
    body:JSON.stringify({type:'client-request',rpcId,method:name,payload:{args}}),signal:AbortSignal.timeout(15000)});
   if(!response.ok){await response.body?.cancel();throw Error('GM_PROFILE_RPC_FAILED: '+name+' HTTP '+response.status);}
   const result=await response.json();
   if(result.rpcId!==rpcId||result.result?.ok!==true)throw Error('GM_PROFILE_RPC_FAILED: '+name);
   return result.result.value;
  };
  const [account,settings,laya,connectors,terraphim]=await Promise.all([
   rpc('gmAccount','status'),rpc('settings','describe'),
   rpc('gmLayaSettings','status'),rpc('gmConnectors','status'),
   rpc('gmTerraphimSettings','status'),
  ]);
  if(laya?.phase!=='uninstalled'||laya.error!==null||!laya.settings||typeof laya.settings!=='object'||
    laya.workerRunning!==false||laya.installed!==false)throw Error('GM_PROFILE_LAYA_STATUS_INVALID');
  if(!Array.isArray(connectors?.presets)||!connectors.presets.length||
    !Array.isArray(connectors.connections)||connectors.connections.length||connectors.error!==null)
   throw Error('GM_PROFILE_CONNECTORS_STATUS_INVALID: '+JSON.stringify({presets:connectors?.presets?.length??null,connections:connectors?.connections?.length??null,error:connectors?.error??null,accountError:account?.error??null}));
  if(terraphim?.phase!=='uninstalled'||terraphim.error!==null||terraphim.installed!==false||
    terraphim.active!==false||!terraphim.settings)throw Error('GM_PROFILE_TERRAPHIM_STATUS_INVALID');
  if(!Array.isArray(settings.namespaces))throw Error('GM_PROFILE_SETTINGS_MISSING');
  const names=settings.namespaces.map(x=>x.ns);
  for(const name of ['deepseek-account','llm-deepseek','llm-deepseek-account'])if(names.includes(name))throw Error('GM_PROFILE_LEGACY_ACCOUNT_ENABLED');
  const uiTheme=settings.namespaces.find(x=>x.ns==='ui-theme');
  if(uiTheme?.value?.preference!=='dark')throw Error('GM_PROFILE_DEFAULT_THEME_NOT_DARK: '+JSON.stringify(uiTheme?.value??null));
  const credentials=await rpc('credentials','describe',{refs:['GHOSTMETAL_API_KEY']});
  if(credentials.GHOSTMETAL_API_KEY?.configured!==false)throw Error('GM_PROFILE_MUST_START_WITHOUT_CREDENTIAL');
  const html=await fetch(new URL('/',ready.url),{headers:{cookie},signal:AbortSignal.timeout(15000)});
  if(!html.ok||!(await html.text()).includes('<html'))throw Error('GM_PROFILE_FRONTEND_MISSING');
  return {schema:1,status:'GM_FRESH_PROFILE_HOST_PASSED',accountStatus:account.status??account.state??null,
   gmAccountRpc:true,gmLayaSettingsRpc:true,gmConnectorsRpc:true,gmTerraphimSettingsRpc:true,
   defaultTheme:uiTheme.value.preference,
   optionalModelDownloaded:false,connectorConfigured:false,
   credentialConfigured:false,legacyAccountDisabled:true,frontendServed:true,
   rootKind:root.includes('app.asar')?'packaged-asar':'prepared',interactiveGuiVerified:false};
 }finally{
  clearTimeout(timer);try{await host.stop();}finally{
   const actual=await fs.realpath(home),temp=await fs.realpath(os.tmpdir());
   if(path.dirname(actual)!==temp||!path.basename(actual).startsWith('gm-desktop-profile-smoke-'))throw Error('SMOKE_CLEANUP_PATH_MISMATCH');
   await fs.rm(actual,{recursive:true,force:true,maxRetries:20,retryDelay:100});
  }
 }
}
if(process.argv[2]==='--prepare')await prepare(process.argv[3],process.argv[4],process.argv[5]);
