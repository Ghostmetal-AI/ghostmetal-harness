import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Dispatcher,ProxyAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {callRustRpc,isRustRpcAvailable} from '../ghostmetal-account/rust-rpc.mjs';
import {createTransportAttemptObserver} from './transport-attempt.mjs';
import {sanitizedChildEnv} from '../ghostmetal-assurance/security.mjs';
import {createSocks5Agent} from './socks5.mjs';
import {ProxySettingsStore,buildCustomProxyUrl,parseBypassList} from './settings.mjs';
import {registerNetworkSettings} from './settings-service.js';

export const name='ghostmetal-network-route';
const run=promisify(execFile);
const explicit=['http_proxy','HTTP_PROXY','https_proxy','HTTPS_PROXY','all_proxy','ALL_PROXY'];
function address(value){
 if(!value)return null;
 try{const u=new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value)?value:'http://'+value);return ['http:','https:','socks5:','socks5h:'].includes(u.protocol)&&u.hostname?u.href:null;}catch{return null;}
}
function createProxyAgentFor(url,bodyTimeoutMs=600000){
 const u=new URL(url);
 if(u.protocol==='socks5:'||u.protocol==='socks5h:')return createSocks5Agent(url,{bodyTimeout:bodyTimeoutMs,headersTimeout:bodyTimeoutMs});
 return new ProxyAgent({uri:url,bodyTimeout:bodyTimeoutMs,headersTimeout:bodyTimeoutMs});
}
function matches(host,pattern){
 if(pattern.startsWith('.'))return host.toLowerCase()===pattern.slice(1).toLowerCase()||host.toLowerCase().endsWith(pattern.toLowerCase());
 if(pattern==='<local>')return !host.includes('.');
 const escaped=pattern.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');
 return new RegExp('^'+escaped+'$','i').test(host);
}
function envBypass(env){return String(env.no_proxy??env.NO_PROXY??'').split(/[,\s]+/).map(x=>x.trim()).filter(Boolean);}
function isLoopbackHost(hostname){const h=String(hostname??'').toLowerCase().replace(/^\[|\]$/g,'');return h==='localhost'||h==='127.0.0.1'||h==='::1'||h.endsWith('.localhost');}
export function resolvePolicy(settings,env=process.env,userSettings=null){
 if(userSettings?.mode==='direct')return {mode:'user_direct',http:null,https:null,bypass:[]};
 if(userSettings?.mode==='custom'){
  const custom=address(buildCustomProxyUrl(userSettings));
  return {mode:custom?'user_custom':'invalid_user_proxy',http:custom,https:custom,bypass:[...parseBypassList(userSettings.bypass),...envBypass(env)]};
 }
 if(explicit.some(k=>typeof env[k]==='string'&&env[k].trim())){
  const all=address(env.all_proxy||env.ALL_PROXY);
  const http=address(env.http_proxy||env.HTTP_PROXY)||all;
  const https=address(env.https_proxy||env.HTTPS_PROXY)||all||http;
  return {mode:'explicit_environment',http,https,bypass:envBypass(env)};
 }
 if(!settings?.ProxyEnable)return {mode:settings?.AutoConfigURL?'pac_not_supported':'direct',http:null,https:null,bypass:[]};
 const raw=String(settings.ProxyServer??'').trim();let http=null,https=null;
 if(raw.includes('=')){for(const entry of raw.split(';')){const split=entry.indexOf('=');const scheme=entry.slice(0,split).trim().toLowerCase(),value=address(entry.slice(split+1).trim());if(split>0&&scheme==='http')http=value;if(split>0&&scheme==='https')https=value;if(split>0&&scheme==='socks')http=https=address('socks5://'+entry.slice(split+1).trim().replace(/^socks5?h?:\/\//i,''));}}
 else http=https=address(raw);
 return {mode:http||https?'windows_proxy':'invalid_windows_proxy',http,https,bypass:[...String(settings.ProxyOverride??'').split(';').map(x=>x.trim()).filter(Boolean),...envBypass(env)]};
}
export function proxyFor(policy,url,hosts){
 const u=new URL(url),host=u.hostname.toLowerCase();
 const hostMatched=hosts.includes(host)||(hosts.includes('*')&&!isLoopbackHost(host));
 const activeMode=policy.mode==='windows_proxy'||policy.mode==='explicit_environment'||policy.mode==='user_custom';
 if(!hostMatched||!activeMode||policy.bypass.some(p=>{const m=p.match(/^(.*):(\d+)$/);return m ? (u.port||(u.protocol==='https:'?'443':'80'))===m[2]&&matches(u.hostname,m[1]) : matches(u.hostname,p);}))return null;
 return u.protocol==='https:'?policy.https:u.protocol==='http:'?policy.http:null;
}
function visibleProxy(value){if(!value)return null;const u=new URL(value);return u.protocol+'//'+u.hostname+(u.port?':'+u.port:'');}
const brokenConnectionCodes=new Set(['ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH','EPIPE','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT']);
function connectionFailure(error){
 for(let e=error,depth=0;e&&depth<5;e=e.cause,depth++)if(brokenConnectionCodes.has(e.code))return e.code;
 return null;
}
export async function readWindowsProxy(){
 if(process.platform!=='win32')return {};
 const ps=path.join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
 const script="$p=Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';[pscustomobject]@{ProxyEnable=$p.ProxyEnable;ProxyServer=$p.ProxyServer;ProxyOverride=$p.ProxyOverride;AutoConfigURL=$p.AutoConfigURL}|ConvertTo-Json -Compress";
 const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:4000,maxBuffer:65536,encoding:'utf8',env:sanitizedChildEnv({},{includeUserDirs:true})});
 return JSON.parse(stdout.replace(/^\uFEFF/,''));
}
export function parseScutilProxy(text){
 const map=new Map(),exceptions=[];let inExceptions=false;
 for(const raw of String(text??'').split(/\r?\n/)){
  const line=raw.trim();
  if(/^ExceptionsList\s*:\s*<array>/i.test(line)){inExceptions=true;continue;}
  if(inExceptions){if(line==='}'){inExceptions=false;continue;}const m=line.match(/^\d+\s*:\s*(.+)$/);if(m)exceptions.push(m[1].trim());continue;}
  const m=line.match(/^([A-Za-z0-9_]+)\s*:\s*(.+)$/);if(m)map.set(m[1],m[2].trim());
 }
 const parts=[];
 if(map.get('HTTPEnable')==='1'&&map.get('HTTPProxy'))parts.push(`http=${map.get('HTTPProxy')}:${map.get('HTTPPort')||'80'}`);
 if(map.get('HTTPSEnable')==='1'&&map.get('HTTPSProxy'))parts.push(`https=${map.get('HTTPSProxy')}:${map.get('HTTPSPort')||'443'}`);
 if(map.get('SOCKSEnable')==='1'&&map.get('SOCKSProxy'))parts.push(`socks=${map.get('SOCKSProxy')}:${map.get('SOCKSPort')||'1080'}`);
 const pac=map.get('ProxyAutoConfigEnable')==='1'?map.get('ProxyAutoConfigURLString'):'';
 if(!parts.length)return pac?{ProxyEnable:0,AutoConfigURL:pac}:{};
 return {ProxyEnable:1,ProxyServer:parts.join(';'),ProxyOverride:exceptions.join(';'),AutoConfigURL:pac||undefined};
}
export async function readMacOsProxy(){
 if(process.platform!=='darwin')return {};
 try{const {stdout}=await run('/usr/sbin/scutil',['--proxy'],{timeout:4000,maxBuffer:65536,encoding:'utf8',env:sanitizedChildEnv()});return parseScutilProxy(stdout);}catch{return {};}
}
export async function readLinuxProxy(){
 if(process.platform!=='linux')return {};
 const gget=async(schema,key)=>{const {stdout}=await run('gsettings',['get',schema,key],{timeout:2500,maxBuffer:16384,encoding:'utf8',env:sanitizedChildEnv({},{includeUserDirs:true})});return stdout.trim().replace(/^'|'$/g,'');};
 try{
  const mode=await gget('org.gnome.system.proxy','mode');
  if(mode==='auto'){const url=await gget('org.gnome.system.proxy','autoconfig-url').catch(()=>'');return url?{ProxyEnable:0,AutoConfigURL:url}:{};}
  if(mode!=='manual')return {};
  const parts=[];
  const httpH=await gget('org.gnome.system.proxy.http','host').catch(()=>''),httpP=await gget('org.gnome.system.proxy.http','port').catch(()=>'0');
  if(httpH&&Number(httpP)>0)parts.push(`http=${httpH}:${httpP}`);
  const httpsH=await gget('org.gnome.system.proxy.https','host').catch(()=>''),httpsP=await gget('org.gnome.system.proxy.https','port').catch(()=>'0');
  if(httpsH&&Number(httpsP)>0)parts.push(`https=${httpsH}:${httpsP}`);
  const socksH=await gget('org.gnome.system.proxy.socks','host').catch(()=>''),socksP=await gget('org.gnome.system.proxy.socks','port').catch(()=>'0');
  if(socksH&&Number(socksP)>0)parts.push(`socks=${socksH}:${socksP}`);
  if(!parts.length)return {};
  const ignoreRaw=await gget('org.gnome.system.proxy','ignore-hosts').catch(()=>'');
  const bypass=[...ignoreRaw.matchAll(/'([^']+)'/g)].map(m=>m[1]).join(';');
  return {ProxyEnable:1,ProxyServer:parts.join(';'),ProxyOverride:bypass};
 }catch{return {};}
}
export function rustProxyToWindowsSettings(settings){
 if(!settings||typeof settings!=='object')return {};
 if(settings.mode==='explicit_environment')return {};
 const bypass=Array.isArray(settings.bypass)?settings.bypass.filter(x=>typeof x==='string'&&x.trim()).join(';'):'';
 const autoConfigUrl=typeof settings.autoConfigUrl==='string'&&settings.autoConfigUrl.trim()?settings.autoConfigUrl.trim():undefined;
 if(settings.mode==='invalid_windows_proxy'){
  return {ProxyEnable:1,ProxyServer:typeof settings.rawProxyServer==='string'?settings.rawProxyServer:'',ProxyOverride:bypass,...(autoConfigUrl?{AutoConfigURL:autoConfigUrl}:{})};
 }
 if(!settings.enabled){
  return autoConfigUrl?{ProxyEnable:0,AutoConfigURL:autoConfigUrl}:{ProxyEnable:0};
 }
 let proxyServer=typeof settings.rawProxyServer==='string'&&settings.rawProxyServer.trim()?settings.rawProxyServer.trim():'';
 if(!proxyServer){
  if(settings.socks){
   const socksAddr=String(settings.socks).trim().replace(/^socks5?h?:\/\//i,'');
   if(socksAddr)proxyServer='socks='+socksAddr;
  }
  if(!proxyServer){
   const parts=[];
   if(settings.http)parts.push('http='+String(settings.http).trim());
   if(settings.https)parts.push('https='+String(settings.https).trim());
   proxyServer=parts.join(';');
  }
 }
 return {ProxyEnable:1,ProxyServer:proxyServer,ProxyOverride:bypass,...(autoConfigUrl?{AutoConfigURL:autoConfigUrl}:{})};
}
export async function readSystemProxy(options={}){
 const explicitRpc=options&&typeof options==='object'&&options.rustRpc&&typeof options.rustRpc==='object';
 const shouldUseRust=options?.rustRpc!==false&&(explicitRpc||process.platform==='win32')&&isRustRpcAvailable(options?.rustRpc);
 if(shouldUseRust){
  try{
   const settings=await callRustRpc('/rpc/proxy/system',undefined,{method:'GET',timeoutMs:2500,rpc:explicitRpc?options.rustRpc:undefined});
   return rustProxyToWindowsSettings(settings);
  }catch{}
 }
 if(process.platform==='win32')return readWindowsProxy();
 if(process.platform==='darwin')return readMacOsProxy();
 if(process.platform==='linux')return readLinuxProxy();
 return {};
}
export class ScopedProxyDispatcher extends Dispatcher{
 constructor(previous,policy,hosts,{agentFactory,preferDirect=false,fallbackTtlMs=120000,bodyTimeoutMs=600000}={}){
  super();this.previous=previous;this.policy=policy;this.hosts=hosts;this.agents=new Map();this.retired=new Map();this.agentFactory=agentFactory??(url=>createProxyAgentFor(url,bodyTimeoutMs));
  this.recovery={rotations:0,lastCode:null,lastAt:null};
  this.preferDirect=preferDirect;this.fallbackTtlMs=fallbackTtlMs;this.routes=new Map();this.directCalls=0;this.proxyCalls=0;this.routeSwitches=0;
  this.bodyTimeoutMs=bodyTimeoutMs;
 }
 retire(selected,agent,error){
  const code=connectionFailure(error);
  if(!code||this.agents.get(selected)!==agent)return;
  // Detach the failed pool before handing the error back to the agent retry loop.
  // close() drains other in-flight requests; it does not replay any request.
  this.agents.delete(selected);this.recovery={rotations:this.recovery.rotations+1,lastCode:code,lastAt:new Date().toISOString()};
  const closing=Promise.resolve().then(()=>agent.close()).catch(()=>{}).finally(()=>this.retired.delete(agent));
  this.retired.set(agent,closing);
 }
 status(){return {...this.recovery,activePools:this.agents.size,drainingPools:this.retired.size,preferDirect:this.preferDirect,directCalls:this.directCalls,proxyCalls:this.proxyCalls,routeSwitches:this.routeSwitches};}
 dispatch(options,handler){
  // Native fetch's hidden 300s idle timer must not preempt the configured
  // 600s SDK deadline while a long-context GM request is still prefilling.
  // Keep explicit shorter transport budgets and all non-chat requests intact.
  const origin=new URL(String(options.origin));
  const chatHost=this.hosts.includes(origin.hostname.toLowerCase())||(this.hosts.includes('*')&&origin.hostname.toLowerCase()==='api.ghostmetal.io');
  const isChatStream=(chatHost&&options.path==='/v1/chat/completions')||(isLoopbackHost(origin.hostname)&&options.path==='/rpc/transport/chat-stream');
  if(isChatStream){
   const patch={};
   if(options.bodyTimeout==null||options.bodyTimeout===300000)patch.bodyTimeout=this.bodyTimeoutMs;
   if(options.headersTimeout==null||options.headersTimeout===300000)patch.headersTimeout=this.bodyTimeoutMs;
   if(Object.keys(patch).length)options={...options,...patch};
  }
  const policy={...this.policy,bypass:[...this.policy.bypass,...envBypass(process.env)]};const selected=proxyFor(policy,String(options.origin),this.hosts);
  if(!selected)return this.previous.dispatch(options,handler);
  // A route is changed only for the next dispatch, never by replaying a request here.
  // Explicit proxy environment variables retain their existing ownership of routing.
  const headers=Array.isArray(options.headers)?options.headers:Object.entries(options.headers??{}).flat();
  let affinity='';for(let i=0;i<headers.length;i+=2)if(String(headers[i]).toLowerCase()==='x-session-affinity')affinity=String(headers[i+1]);
  const key=String(options.origin)+'|'+affinity,now=Date.now();
  for(const [k,v]of this.routes)if(v.until<=now)this.routes.delete(k);
  const direct=this.preferDirect&&(this.routes.get(key)?.route??'direct')==='direct';
  let agent;if(direct){agent=this.previous;this.directCalls++;}else{agent=this.agents.get(selected);if(!agent){agent=this.agentFactory(selected);this.agents.set(selected,agent);}this.proxyCalls++;}
  const fail=error=>{const code=connectionFailure(error);if(!direct)this.retire(selected,agent,error);if(code&&this.preferDirect){this.routes.delete(key);this.routes.set(key,{route:direct?'proxy':'direct',until:Date.now()+this.fallbackTtlMs});if(this.routes.size>128)this.routes.delete(this.routes.keys().next().value);this.routeSwitches++;}},bindings=new Map();
  const wrapped=new Proxy(handler,{get(target,key){
   if(bindings.has(key))return bindings.get(key);
   const value=Reflect.get(target,key,target);if(typeof value!=='function')return value;
   const bound=key==='onError'?function(error){fail(error);return value.call(target,error);}:key==='onResponseError'?function(controller,error){fail(error);return value.call(target,controller,error);}:value.bind(target);
   bindings.set(key,bound);return bound;
  },set(target,key,value){bindings.delete(key);return Reflect.set(target,key,value,target);}});
  try{return agent.dispatch(options,wrapped);}catch(error){fail(error);throw error;}
 }
 close(callback){const done=Promise.all([...this.agents.values()].map(a=>a.close()).concat([...this.retired.values()]));if(typeof callback==='function'){done.then(()=>callback(null),callback);return;}return done;}
 destroy(error,callback){if(typeof error==='function'){callback=error;error=undefined;}const done=Promise.all([...this.agents.values(),...this.retired.keys()].map(a=>a.destroy(error)));if(typeof callback==='function'){done.then(()=>callback(null),callback);return;}return done;}
}

// Bind only eligible API requests to this route. Other plugins can replace the
// process default dispatcher later without silently disabling this recovery.
export function createRouteFetch(previousFetch, wrapper, dispatcher, hosts) {
 const observer=createTransportAttemptObserver();
 function routedFetch(input, init) {
  const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
  let selected = false, tracked = false;
  try { const parsed=new URL(url);selected = proxyFor(wrapper.policy, url, hosts) !== null;
   const trackedHost=hosts.includes(parsed.hostname.toLowerCase())||(hosts.includes('*')&&parsed.hostname.toLowerCase()==='api.ghostmetal.io');
   tracked=trackedHost&&parsed.pathname==='/v1/chat/completions'; } catch {}
  const invoke=()=>previousFetch.call(this,input,!selected||init?.dispatcher?init:{...init,dispatcher});
  return tracked?observer.run(invoke):invoke();
 }
 routedFetch.dispose=()=>observer.dispose();
 return routedFetch;
}

export async function installNetworkRoute(config={}){
 const hosts=(config.hosts??['api.ghostmetal.io']).map(h=>h.toLowerCase());
 const settingsPath=config.settingsPath??(config.statusPath?path.join(path.dirname(config.statusPath),'network-proxy.json'):null);
 const store=new ProxySettingsStore(settingsPath);
 const previous=getGlobalDispatcher(),wrapper=new ScopedProxyDispatcher(previous,{mode:'direct',http:null,https:null,bypass:[]},hosts,{preferDirect:config.preferDirect===true,bodyTimeoutMs:config.bodyTimeoutMs??600000});
 let stopped=false,refreshing=false,status={mode:'initializing'},timer;
 const refresh=async()=>{if(stopped||refreshing)return;refreshing=true;try{
   const userSettings=store.get();
   const systemSettings=userSettings.mode==='system'?await readSystemProxy({rustRpc:config.rustRpc}):{};
   const next=resolvePolicy(systemSettings,process.env,userSettings);if(stopped)return;wrapper.policy=next;
   status={mode:next.mode,settings:store.publicView(),hosts,httpProxy:visibleProxy(next.http),httpsProxy:visibleProxy(next.https),checkedAt:new Date().toISOString(),scope:'All external hosts (loopback direct); in-flight requests are preserved',recovery:wrapper.status(),globalDispatcherActive:getGlobalDispatcher()===wrapper};
   if(config.statusPath){fs.mkdirSync(path.dirname(config.statusPath),{recursive:true});fs.writeFileSync(config.statusPath,JSON.stringify(status,null,2)+'\n');}
  }catch(error){status={mode:'registry_check_failed',settings:store.publicView(),errorCode:error.code??'READ_FAILED',checkedAt:new Date().toISOString()};}finally{refreshing=false;}};
 const configure=async(patch={})=>{
  store.update(patch);
  await wrapper.close().catch(()=>{});
  wrapper.agents.clear();
  await refresh();
  return {...status,settings:store.publicView(),recovery:wrapper.status(),globalDispatcherActive:getGlobalDispatcher()===wrapper,fetchActive:globalThis.fetch===routedFetch};
 };
 await refresh();setGlobalDispatcher(wrapper);
 // undici supplies this compatibility bridge for Node's built-in fetch.
 // It accepts both legacy and current handler protocols.
 const dispatcher=globalThis[Symbol.for("undici.globalDispatcher.1")]??wrapper;
 const previousFetch=globalThis.fetch,routedFetch=createRouteFetch(previousFetch,wrapper,dispatcher,hosts);
 globalThis.fetch=routedFetch;
 timer=setInterval(()=>{void refresh();},Math.max(5000,config.pollIntervalMs??30000));timer.unref();
 return {status:()=>({...status,settings:store.publicView(),recovery:wrapper.status(),globalDispatcherActive:getGlobalDispatcher()===wrapper,fetchActive:globalThis.fetch===routedFetch}),configure,refresh,async dispose(){stopped=true;clearInterval(timer);routedFetch.dispose();if(globalThis.fetch===routedFetch)globalThis.fetch=previousFetch;if(getGlobalDispatcher()===wrapper)setGlobalDispatcher(previous);await wrapper.close();}};
}
export async function apply(ctx,config={}){
 const route=await installNetworkRoute(config);
 if(typeof ctx.inject==='function')ctx.inject(['typert'],ui=>{registerNetworkSettings(ui,route);});
 ctx.effect(()=>()=>route.dispose());
 ctx.logger?.info?.('GhostMetal network route: '+route.status().mode);
}
