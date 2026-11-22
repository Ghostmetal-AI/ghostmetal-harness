import {AsyncLocalStorage} from 'node:async_hooks';
import {createWireObserver} from './wire.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createLosslessOptimizer} from './lossless.mjs';
import {createLineageKeys,legacyKey} from './lineage.mjs';
export const name='ghostmetal-cache-affinity-v4';
export const inject=['attachments','sessions'];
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
  const key=body.prompt_cache_key??options.resolveAffinityKey?.(active.sessionId)??legacyKey(active.sessionId);
  const headers=new Headers(init.headers);
  for(const name of ['x-session-affinity','session_id']){
   const existing=headers.get(name);
   if(!existing||existing===String(active.sessionId)||existing===legacyKey(active.sessionId))headers.set(name,key);
  }
  if(body.prompt_cache_key===undefined)headers.delete('content-length');
  const requestedEffort=body.reasoning_effort;
  counters.routed++;
  try{options.onRoute?.({key,sessionId:active.sessionId,affinityHeader:headers.get('x-session-affinity'),requestedEffort,effectiveEffort:body.reasoning_effort,originalBytes:Buffer.byteLength(init.body),at:new Date().toISOString()});}catch{}
  // Only routing metadata changes. No TTL request, message rewriting or image resizing.
  const wire=body.prompt_cache_key===undefined?JSON.stringify({...body,prompt_cache_key:key}):init.body;
  let finish;try{finish=options.observeWire?.(wire,key);}catch{}
  try{const response=await fetch.call(this,input,{...init,headers,body:wire});finish?.(response);return response;}catch(error){finish?.(null,error);throw error;}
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
 let readerInstalled=false;
 const record=value=>{try{fs.mkdirSync(path.dirname(receipt),{recursive:true});const tmp=receipt+'.next';fs.writeFileSync(tmp,JSON.stringify({version:4,enabled:true,readerInstalled,routed:++count,...value}));fs.renameSync(tmp,receipt);}catch{}};
 const attachments=ctx.get?.('attachments')??ctx.root?.get?.('attachments');let restoreImages;
 if(config.requireReader&&!attachments?.readImageRequest)throw Error('Required attachment reader is unavailable');
 const lineage=createLineageKeys({file:config.lineagePath??path.join(path.dirname(receipt),'cache-lineage.json'),lookupHeader:id=>ctx.sessions?.get(id)?.header});
 const previous=globalThis.fetch,affinity=createAffinity(previous,{...config,resolveAffinityKey:id=>lineage.keyFor(id),onRoute:record,observeWire:createWireObserver(path.join(path.dirname(receipt),'wire-cache'))});globalThis.fetch=affinity.fetch;
 const optimizer=createLosslessOptimizer(config.imageCacheRoot??path.join(process.env.DSH_HOME??path.dirname(receipt),'performance/lossless-images'));
 if(attachments?.readImageRequest){
  const prior=attachments.readImageRequest;
  const wrapped=async function(ref,target,signal){const base=await prior.call(this,ref,target,signal),active=affinity.current();if(active?.provider==='ghostmetal'&&['glm-5.3','glm-5.3-long'].includes(active.model))return optimizer.optimize(base,signal);return base;};
  attachments.readImageRequest=wrapped;readerInstalled=true;restoreImages=()=>{if(attachments.readImageRequest===wrapped)attachments.readImageRequest=prior;};
 }
 record({phase:'ready'});count=0;
 const off=ctx.on('llm/stream',(options,next)=>affinity.stream(options,next));
 ctx.effect(()=>()=>{off();restoreImages?.();if(globalThis.fetch===affinity.fetch)globalThis.fetch=previous;},'ghostmetal-cache-affinity:dispose');
 return{status:()=>({...affinity.status(),images:optimizer.status()})};
}
