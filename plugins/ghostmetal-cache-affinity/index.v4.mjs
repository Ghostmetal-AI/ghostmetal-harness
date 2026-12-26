import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {createWireObserver} from './wire.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createLosslessOptimizer} from './lossless.mjs';
import {createLineageKeys,legacyKey} from './lineage.mjs';
import {classifyMedia409,createMediaUuidStore} from './media-uuid.mjs';
import {callRustRpc,isRustRpcAvailable,streamRustTransport} from '../ghostmetal-account/rust-rpc.mjs';
export const name='ghostmetal-cache-affinity-v4';
export const inject=['attachments','sessions'];
const ENDPOINT='https://api.ghostmetal.io/v1/chat/completions';
function createModelMatcher(models) {
 const explicitModels = Array.isArray(models) && !models.includes('*')
  ? new Set(models)
  : null;
 return {
  explicitModels,
  matches: (model) => typeof model === 'string' && model.length > 0
   && (explicitModels === null || explicitModels.has(model)),
 };
}
export function createAffinity(fetch,options={}){
 const context=new AsyncLocalStorage();
 const {explicitModels,matches:matchesModel}=createModelMatcher(options.models);
 const mediaStore=options.mediaStore??createMediaUuidStore();
 const counters={routed:0,skipped:0};
 async function routedFetch(input,init){
  const active=context.getStore(),url=typeof input==='string'?input:input instanceof URL?input.href:input?.url;
  if(!active||active.provider!=='ghostmetal'||!matchesModel(active.model)||url!==ENDPOINT||typeof init?.body!=='string')return fetch.call(this,input,init);
  let body;try{body=JSON.parse(init.body);}catch{counters.skipped++;return fetch.call(this,input,init);}
  if(!matchesModel(body.model)||!active.sessionId){counters.skipped++;return fetch.call(this,input,init);}
  const sessionId=String(active.sessionId);
  const key=body.prompt_cache_key??options.resolveAffinityKey?.(active.sessionId)??legacyKey(active.sessionId);
  const baseHeaders=new Headers(init.headers);
  for(const name of ['x-session-affinity','session_id']){
   const existing=baseHeaders.get(name);
   if(!existing||existing===sessionId||existing===legacyKey(active.sessionId))baseHeaders.set(name,key);
  }
  const requestedEffort=body.reasoning_effort;
  counters.routed++;
  try{options.onRoute?.({key,sessionId:active.sessionId,affinityHeader:baseHeaders.get('x-session-affinity'),requestedEffort,effectiveEffort:body.reasoning_effort,originalBytes:Buffer.byteLength(init.body),at:new Date().toISOString()});}catch{}
  // Only routing metadata and wire-only media UUID references change. No TTL request or image resizing.
  const baseWireBody=body.prompt_cache_key===undefined?{...body,prompt_cache_key:key}:body;
  const rpcConfig=typeof options.rustRpc==='object'?options.rustRpc:undefined;
  const shouldUseRust=options.rustRpc!==false&&options.useRustTransport!==false&&isRustRpcAvailable(options.rustRpc)&&body.stream===true;
  let forceFullUuids=null;
  let disableNullRefs=false;

  for(let mediaAttempt=0;mediaAttempt<2;mediaAttempt++){
   const prep=mediaStore.prepareRequest(baseWireBody,{sessionId,model:body.model,forceFullUuids,disableNullRefs});
   const wireBody=prep.body;
   const headers=new Headers(baseHeaders);
   const wire=(body.prompt_cache_key===undefined||prep.changed)?JSON.stringify(wireBody):init.body;
   if(wire!==init.body)headers.delete('content-length');
   let finish;try{finish=options.observeWire?.(wire,key);}catch{}

   if(shouldUseRust){
    if(init?.signal?.aborted)throw init.signal.reason??Object.assign(new Error('Aborted'),{name:'AbortError',code:'ABORTED'});
    const requestId=randomUUID();
    const authHeader=headers.get('authorization')||'';
    const apiKeyMatch=/^Bearer\s+(.+)$/i.exec(authHeader);
    const apiKey=apiKeyMatch?apiKeyMatch[1].trim():'';
    const headersObj={};
    for(const [headerName,headerValue] of headers.entries()){
     const lower=headerName.toLowerCase();
     if(lower==='authorization'||lower==='content-length')continue;
     headersObj[headerName]=headerValue;
    }
    const transportRequest={
     requestId,
     endpoint:url,
     apiKey,
     model:body.model,
     bodyJson:wireBody,
     headers:headersObj,
     timeoutMs:options.timeoutMs??600000,
     streamIdleTimeoutMs:options.streamIdleTimeoutMs??600000,
     retryPolicy:options.retryPolicy??{mode:'normal',maxRetries:1,initialDelayMs:150,maxDelayMs:2000},
     proxy:options.proxy??{mode:'system',bypass:[]},
     affinity:{enabled:true,models:explicitModels?[...explicitModels]:['*'],sessionId,promptCacheKey:key},
    };
    let cancelSent=false;
    const sendCancel=()=>{
     if(cancelSent)return;
     cancelSent=true;
     callRustRpc('/rpc/transport/cancel',{requestId},{rpc:rpcConfig}).catch(()=>{});
    };
    const onAbort=()=>sendCancel();
    init?.signal?.addEventListener?.('abort',onAbort,{once:true});
    let rustRes;
    try{
     rustRes=await streamRustTransport(transportRequest,{signal:init?.signal,rpc:rpcConfig});
    }catch(error){
     init?.signal?.removeEventListener?.('abort',onAbort);
     finish?.(null,error);
     throw error;
    }
    const encoder=new TextEncoder();
    const decoder=new TextDecoder('utf-8');
    const reader=rustRes.body?.getReader?.();
    let rawBuf='';
    let dataLines=[];
    const pendingEvents=[];
    const dispatchBuffered=()=>{
     if(!dataLines.length)return;
     const payload=dataLines.join('\n').trim();
     dataLines=[];
     if(!payload||payload==='[DONE]')return;
     try{pendingEvents.push(JSON.parse(payload));}catch{}
    };
    const parseLineInto=(line)=>{
     if(!line){dispatchBuffered();return;}
     if(line.startsWith(':'))return;
     if(line.startsWith('data:')){
      const value=line.slice(5);
      dataLines.push(value.startsWith(' ')?value.slice(1):value);
     }else if(line.startsWith('{')&&!dataLines.length){
      try{pendingEvents.push(JSON.parse(line));}catch{}
     }
    };
    const parseTextInto=(text)=>{
     rawBuf+=text;
     let nl;
     while((nl=rawBuf.indexOf('\n'))!==-1){
      const line=rawBuf.slice(0,nl).replace(/\r$/,'');
      rawBuf=rawBuf.slice(nl+1);
      parseLineInto(line);
     }
    };
    let readerDone=false;
    try{
     while(reader&&pendingEvents.length===0&&!readerDone){
      const {done,value}=await reader.read();
      if(done){
       readerDone=true;
       rawBuf+=decoder.decode();
       if(rawBuf){
        parseLineInto(rawBuf.replace(/\r$/,''));
        rawBuf='';
       }
       dispatchBuffered();
       break;
      }
      parseTextInto(decoder.decode(value,{stream:true}));
     }
    }catch(error){
     init?.signal?.removeEventListener?.('abort',onAbort);
     finish?.(null,error);
     throw error;
    }

    const firstEvt=pendingEvents.length>0?pendingEvents[0]:null;
    const firstType=firstEvt&&typeof firstEvt.type==='string'&&firstEvt.type
     ? firstEvt.type[0].toLowerCase()+firstEvt.type.slice(1)
     : '';
    if(firstEvt&&firstType==='error'&&typeof firstEvt.status==='number'&&firstEvt.status>=400){
     if(firstEvt.status===409&&mediaAttempt===0&&prep.sentUuids.size>0){
      const mediaErr=classifyMedia409(409,{'x-ghostmetal-state':firstEvt.ghostmetalState},firstEvt.rawBody??firstEvt.message);
      if(mediaErr?.kind==='media_cache_miss'){
       const missing=mediaErr.missingUuids.size>0?mediaErr.missingUuids:prep.nullRefUuids;
       mediaStore.markMiss(sessionId,body.model,missing);
       forceFullUuids=missing;
       init?.signal?.removeEventListener?.('abort',onAbort);
       await reader?.cancel?.().catch(()=>{});
       continue;
      }
      if(mediaErr?.kind==='media_uuid_unsupported'){
       mediaStore.markUnsupported(sessionId,body.model);
       disableNullRefs=true;
       init?.signal?.removeEventListener?.('abort',onAbort);
       await reader?.cancel?.().catch(()=>{});
       continue;
      }
     }
     init?.signal?.removeEventListener?.('abort',onAbort);
     await reader?.cancel?.().catch(()=>{});
     const respHeaders={'Content-Type':'application/json'};
     if(firstEvt.ghostmetalState)respHeaders['X-Ghostmetal-State']=firstEvt.ghostmetalState;
     const errBody=firstEvt.rawBody||JSON.stringify({error:{message:firstEvt.message||'Upstream error'}});
     const errResponse=new Response(errBody,{status:firstEvt.status,headers:respHeaders});
     finish?.(errResponse);
     return errResponse;
    }
    if(firstEvt&&firstType!=='error'&&firstType!=='interrupted'){
     mediaStore.markWarmed(sessionId,body.model,prep.sentUuids);
    }

    const readable=new ReadableStream({
     async start(controller){
      let stopped=false;
      const emitChunk=payload=>{
       controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };
      const handleEvent=evt=>{
       if(!evt||typeof evt!=='object'||stopped)return;
       const eventType=typeof evt.type==='string'&&evt.type?evt.type[0].toLowerCase()+evt.type.slice(1):'';
       if(eventType==='responseStarted'){
        return;
       }else if(eventType==='textDelta'){
        emitChunk({id:requestId,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{content:evt.text},finish_reason:null}]});
       }else if(eventType==='reasoningDelta'){
        emitChunk({id:requestId,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{reasoning_content:evt.text},finish_reason:null}]});
       }else if(eventType==='toolCallDelta'){
        const tc={
         index:evt.index??0,
         ...(evt.id?{id:evt.id,type:'function'}:{}),
         function:{
          ...(evt.name?{name:evt.name}:{}),
          ...(evt.argumentsDelta!==undefined?{arguments:evt.argumentsDelta}:{}),
         },
        };
        emitChunk({id:requestId,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{tool_calls:[tc]},finish_reason:null}]});
       }else if(eventType==='usage'){
        emitChunk({id:requestId,object:'chat.completion.chunk',model:body.model,choices:[],usage:evt.usage});
       }else if(eventType==='finish'){
        emitChunk({id:requestId,object:'chat.completion.chunk',model:body.model,choices:[{index:0,delta:{},finish_reason:evt.finishReason}]});
       }else if(eventType==='interrupted'){
        stopped=true;
        init?.signal?.removeEventListener?.('abort',onAbort);
        controller.error(Object.assign(new Error('Stream interrupted'),{name:'AbortError',code:'ABORTED',partialText:evt.partialText,partialReasoning:evt.partialReasoning}));
       }else if(eventType==='error'){
        stopped=true;
        init?.signal?.removeEventListener?.('abort',onAbort);
        controller.error(Object.assign(new Error(evt.message||'Transport error'),{code:evt.code||'TRANSPORT_ERROR',outcomeUnknown:Boolean(evt.outcomeUnknown),partialText:evt.partialText,partialReasoning:evt.partialReasoning}));
       }
      };
      const flushPending=()=>{
       while(!stopped&&pendingEvents.length>0){
        handleEvent(pendingEvents.shift());
       }
      };
      try{
       flushPending();
       while(!stopped&&reader&&!readerDone){
        const {done,value}=await reader.read();
        if(done){readerDone=true;break;}
        parseTextInto(decoder.decode(value,{stream:true}));
        flushPending();
       }
       if(!stopped&&readerDone){
        rawBuf+=decoder.decode();
        if(rawBuf){
         parseLineInto(rawBuf.replace(/\r$/,''));
         rawBuf='';
        }
        dispatchBuffered();
        flushPending();
       }
       if(!stopped){
        init?.signal?.removeEventListener?.('abort',onAbort);
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
       }
      }catch(error){
       init?.signal?.removeEventListener?.('abort',onAbort);
       if(!stopped){
        controller.error(error);
       }
      }
     },
     async cancel(){
      init?.signal?.removeEventListener?.('abort',onAbort);
      sendCancel();
      await reader?.cancel?.().catch(()=>{});
     },
    });
    const response=new Response(readable,{status:200,headers:{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache'}});
    finish?.(response);
    return response;
   }

   let response;
   try{response=await fetch.call(this,input,{...init,headers,body:wire});}catch(error){finish?.(null,error);throw error;}
   if(response.status===200){
    mediaStore.markWarmed(sessionId,body.model,prep.sentUuids);
    finish?.(response);
    return response;
   }
   if(response.status===409&&mediaAttempt===0&&prep.sentUuids.size>0){
    const rawBody=await response.text();
    const mediaErr=classifyMedia409(409,response.headers,rawBody);
    if(mediaErr?.kind==='media_cache_miss'){
     const missing=mediaErr.missingUuids.size>0?mediaErr.missingUuids:prep.nullRefUuids;
     mediaStore.markMiss(sessionId,body.model,missing);
     forceFullUuids=missing;
     continue;
    }
    if(mediaErr?.kind==='media_uuid_unsupported'){
     mediaStore.markUnsupported(sessionId,body.model);
     disableNullRefs=true;
     continue;
    }
    const reconstructed=new Response(rawBody,{status:response.status,statusText:response.statusText,headers:response.headers});
    finish?.(reconstructed);
    return reconstructed;
   }
   finish?.(response);
   return response;
  }
 }
 function stream(options,next){return(async function*(){
  const active={provider:options.provider,model:options.model,sessionId:options.sessionId};
  const source=context.run(active,next),iterator=source[Symbol.asyncIterator]();let done=false;
  try{while(true){const item=await context.run(active,()=>iterator.next());if(item.done){done=true;return item.value;}yield item.value;}}
  finally{if(!done&&iterator.return)await context.run(active,()=>iterator.return());}
 })();}
 return{fetch:routedFetch,stream,current:()=>context.getStore(),status:()=>({...counters,media:mediaStore.status()})};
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
  const {matches:matchesImageModel}=createModelMatcher(config.models);
  const wrapped=async function(ref,target,signal){const base=await prior.call(this,ref,target,signal),active=affinity.current();if(active?.provider==='ghostmetal'&&matchesImageModel(active.model))return optimizer.optimize(base,signal);return base;};
  attachments.readImageRequest=wrapped;readerInstalled=true;restoreImages=()=>{if(attachments.readImageRequest===wrapped)attachments.readImageRequest=prior;};
 }
 record({phase:'ready'});count=0;
 const off=ctx.on('llm/stream',(options,next)=>affinity.stream(options,next));
 ctx.effect(()=>()=>{off();restoreImages?.();if(globalThis.fetch===affinity.fetch)globalThis.fetch=previous;},'ghostmetal-cache-affinity:dispose');
 return{status:()=>({...affinity.status(),images:optimizer.status()})};
}
