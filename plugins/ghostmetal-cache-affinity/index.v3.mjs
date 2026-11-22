import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {createLosslessOptimizer} from './lossless.mjs';
export const name='ghostmetal-cache-affinity';
const ENDPOINT='https://api.ghostmetal.io/v1/chat/completions';
export function createAffinity(fetch,options={}){
 const context=new AsyncLocalStorage();
 const models=new Set(options.models??['glm-5.3','glm-5.3-long']);
 const counters={routed:0,skipped:0};
 async function routedFetch(input,init){
  const active=context.getStore(),url=typeof input==='string'?input:input instanceof URL?input.href:input?.url;
  if(!active||active.provider!=='ghostmetal'||!models.has(active.model)||url!==ENDPOINT||typeof init?.body!=='string')return fetch.call(this,input,init);
  let body;try{body=JSON.parse(init.body);}catch{counters.skipped++;return fetch.call(this,input,init);}
  if(!models.has(body.model)||!active.sessionId){counters.skipped++;return fetch.call(this,input,init);}
  const key=body.prompt_cache_key??('gm-'+createHash('sha256').update(String(active.sessionId)).digest('hex').slice(0,40));
  const headers=new Headers(init.headers);
  if(!headers.has('x-session-affinity'))headers.set('x-session-affinity',key);
  if(!headers.has('session_id'))headers.set('session_id',key);
  if(body.prompt_cache_key===undefined)headers.delete('content-length');
  const requestedEffort=body.reasoning_effort;
  const normalized=requestedEffort==='medium'?{...body,reasoning_effort:'high'}:body;
  if(normalized!==body)headers.delete('content-length');
  counters.routed++;
  try{options.onRoute?.({key,requestedEffort,effectiveEffort:normalized.reasoning_effort,originalBytes:Buffer.byteLength(init.body),at:new Date().toISOString()});}catch{}
  // Only routing metadata changes. No TTL request, message rewriting or image resizing.
  return fetch.call(this,input,{...init,headers,body:body.prompt_cache_key===undefined||normalized!==body?JSON.stringify({...normalized,prompt_cache_key:key}):init.body});
 }
 function stream(options,next){return(async function*(){
  const active={provider:options.provider,model:options.model,sessionId:options.sessionId};
  const source=context.run(active,next),iterator=source[Symbol.asyncIterator]();let done=false;
  try{while(true){const item=await context.run(active,()=>iterator.next());if(item.done){done=true;return item.value;}yield item.value;}}
  finally{if(!done&&iterator.return)await context.run(active,()=>iterator.return());}
 })();}
 return{fetch:routedFetch,stream,current:()=>context.getStore(),status:()=>({...counters})};
}
export function apply(ctx,config={}){
 const receipt=config.statusPath??path.join(process.env.DSH_HOME,'performance/cache-affinity.json');let count=0;
 const record=value=>{try{fs.mkdirSync(path.dirname(receipt),{recursive:true});const tmp=receipt+'.next';fs.writeFileSync(tmp,JSON.stringify({enabled:true,routed:++count,...value}));fs.renameSync(tmp,receipt);}catch{}};
 const previous=globalThis.fetch,affinity=createAffinity(previous,{...config,onRoute:record});globalThis.fetch=affinity.fetch;
 const attachments=ctx.get?.('attachments')??ctx.root?.get?.('attachments');let restoreImages;
 const optimizer=createLosslessOptimizer(config.imageCacheRoot??path.join(process.env.DSH_HOME??path.dirname(receipt),'performance/lossless-images'));
 if(attachments?.readImageRequest){
  const prior=attachments.readImageRequest;
  const wrapped=async function(ref,target,signal){const base=await prior.call(this,ref,target,signal),active=affinity.current();if(active?.provider==='ghostmetal'&&['glm-5.3','glm-5.3-long'].includes(active.model))return optimizer.optimize(base,signal);return base;};
  attachments.readImageRequest=wrapped;restoreImages=()=>{if(attachments.readImageRequest===wrapped)attachments.readImageRequest=prior;};
 }
 const off=ctx.on('llm/stream',(options,next)=>affinity.stream(options,next));
 ctx.effect(()=>()=>{off();restoreImages?.();if(globalThis.fetch===affinity.fetch)globalThis.fetch=previous;},'ghostmetal-cache-affinity:dispose');
 return{status:()=>({...affinity.status(),images:optimizer.status()})};
}
