import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Dispatcher,ProxyAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {sanitizedChildEnv} from '../ghostmetal-assurance/security.mjs';

export const name='ghostmetal-network-route';
const run=promisify(execFile);
const explicit=['http_proxy','HTTP_PROXY','https_proxy','HTTPS_PROXY','all_proxy','ALL_PROXY'];
function address(value){
 if(!value)return null;
 try{const u=new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value)?value:'http://'+value);return ['http:','https:'].includes(u.protocol)&&u.hostname?u.href:null;}catch{return null;}
}
function matches(host,pattern){
 if(pattern.startsWith('.'))return host.toLowerCase()===pattern.slice(1).toLowerCase()||host.toLowerCase().endsWith(pattern.toLowerCase());
 if(pattern==='<local>')return !host.includes('.');
 const escaped=pattern.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*');
 return new RegExp('^'+escaped+'$','i').test(host);
}
function envBypass(env){return String(env.no_proxy??env.NO_PROXY??'').split(/[,\s]+/).map(x=>x.trim()).filter(Boolean);}
export function resolvePolicy(settings,env=process.env){
 if(explicit.some(k=>typeof env[k]==='string'&&env[k].trim()))return {mode:'explicit_environment',http:null,https:null,bypass:[]};
 if(!settings?.ProxyEnable)return {mode:settings?.AutoConfigURL?'pac_not_supported':'direct',http:null,https:null,bypass:[]};
 const raw=String(settings.ProxyServer??'').trim();let http=null,https=null;
 if(raw.includes('=')){for(const entry of raw.split(';')){const split=entry.indexOf('=');const scheme=entry.slice(0,split).trim().toLowerCase(),value=address(entry.slice(split+1).trim());if(split>0&&scheme==='http')http=value;if(split>0&&scheme==='https')https=value;}}
 else http=https=address(raw);
 return {mode:http||https?'windows_proxy':'invalid_windows_proxy',http,https,bypass:[...String(settings.ProxyOverride??'').split(';').map(x=>x.trim()).filter(Boolean),...envBypass(env)]};
}
export function proxyFor(policy,url,hosts){
 const u=new URL(url);if(!hosts.includes(u.hostname.toLowerCase())||policy.mode!=='windows_proxy'||policy.bypass.some(p=>{const m=p.match(/^(.*):(\d+)$/);return m ? (u.port||(u.protocol==='https:'?'443':'80'))===m[2]&&matches(u.hostname,m[1]) : matches(u.hostname,p);}))return null;
 return u.protocol==='https:'?policy.https:u.protocol==='http:'?policy.http:null;
}
function visibleProxy(value){if(!value)return null;const u=new URL(value);return u.protocol+'//'+u.hostname+(u.port?':'+u.port:'');}
const brokenConnectionCodes=new Set(['ECONNRESET','ECONNREFUSED','EPIPE','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT']);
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
export class ScopedProxyDispatcher extends Dispatcher{
 constructor(previous,policy,hosts,{agentFactory=url=>new ProxyAgent(url)}={}){
  super();this.previous=previous;this.policy=policy;this.hosts=hosts;this.agents=new Map();this.retired=new Map();this.agentFactory=agentFactory;
  this.recovery={rotations:0,lastCode:null,lastAt:null};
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
 status(){return {...this.recovery,activePools:this.agents.size,drainingPools:this.retired.size};}
 dispatch(options,handler){
  const policy={...this.policy,bypass:[...this.policy.bypass,...envBypass(process.env)]};const selected=proxyFor(policy,String(options.origin),this.hosts);
  if(!selected)return this.previous.dispatch(options,handler);
  let agent=this.agents.get(selected);if(!agent){agent=this.agentFactory(selected);this.agents.set(selected,agent);}
  const fail=error=>this.retire(selected,agent,error),bindings=new Map();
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
export async function installNetworkRoute(config={}){
 const hosts=(config.hosts??['api.ghostmetal.io']).map(h=>h.toLowerCase());
 const previous=getGlobalDispatcher(),wrapper=new ScopedProxyDispatcher(previous,{mode:'direct',http:null,https:null,bypass:[]},hosts);
 let stopped=false,refreshing=false,status={mode:'initializing'},timer;
 const refresh=async()=>{if(stopped||refreshing)return;refreshing=true;try{
   const next=resolvePolicy(await readWindowsProxy(),process.env);if(stopped)return;wrapper.policy=next;
   status={mode:next.mode,hosts,httpProxy:visibleProxy(next.http),httpsProxy:visibleProxy(next.https),checkedAt:new Date().toISOString(),scope:'GhostMetal API only; other routes and in-flight requests are preserved',recovery:wrapper.status()};
   if(config.statusPath){fs.mkdirSync(path.dirname(config.statusPath),{recursive:true});fs.writeFileSync(config.statusPath,JSON.stringify(status,null,2)+'\n');}
  }catch(error){status={mode:'registry_check_failed',errorCode:error.code??'READ_FAILED',checkedAt:new Date().toISOString()};}finally{refreshing=false;}};
 await refresh();setGlobalDispatcher(wrapper);
 timer=setInterval(()=>{void refresh();},Math.max(5000,config.pollIntervalMs??30000));timer.unref();
 return {status:()=>({...status,recovery:wrapper.status()}),refresh,async dispose(){stopped=true;clearInterval(timer);if(getGlobalDispatcher()===wrapper)setGlobalDispatcher(previous);await wrapper.close();}};
}
export async function apply(ctx,config={}){
 const route=await installNetworkRoute(config);
 ctx.effect(()=>()=>route.dispose());
 ctx.logger?.info?.('GhostMetal network route: '+route.status().mode);
}
