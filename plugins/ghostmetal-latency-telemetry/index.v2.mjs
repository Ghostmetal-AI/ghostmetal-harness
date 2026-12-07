import fs from 'node:fs';import path from 'node:path';import dc from 'node:diagnostics_channel';import crypto from 'node:crypto';import {AsyncLocalStorage} from 'node:async_hooks';
export const name='ghostmetal-latency-telemetry-v2';
export function affinityFromHeaders(headers){
 let value=null;
 if(typeof headers==='string') value=headers.match(/^x-session-affinity:\s*([^\r\n]+)$/im)?.[1]?.trim();
 else if(typeof headers?.get==='function') value=headers.get('x-session-affinity');
 else {const values=Array.isArray(headers)?headers:Object.entries(headers??{}).flat();for(let i=0;i<values.length;i+=2)if(String(values[i]).toLowerCase()==='x-session-affinity')value=String(values[i+1]);}
 return /^gm-[a-f0-9]{40}$/.test(value??'')?value:null;
}
// Transport completion and a model's typed finish are different observations.
// Context groups are opaque objects; neither chunks nor request text are retained.
const SUCCESS_FINISH = new Set(['stop', 'tool-calls', 'max-tokens']);
const KNOWN_FINISH = new Set([...SUCCESS_FINISH, 'error', 'aborted']);
const errorCode = error => {
 const code=error?.code??error?.cause?.code??error?.name;
 return typeof code==='number'&&Number.isFinite(code)?code:typeof code==='string'&&/^[A-Za-z0-9_:.-]{1,80}$/.test(code)?code:'UNKNOWN';
};
const abortLike = error => {
 const code=error?.code??error?.cause?.code;
 return code===20||code==='ABORT_ERR'||(code===undefined&&error?.name==='AbortError');
};
export function startTelemetry({outputPath,limit=32,readContext=()=>undefined}={}){
 const requests=new WeakMap(),groups=new WeakMap(),records=[],subs=[];let stopped=false,lastWrite=0;
 const write=(force=false)=>{if(!outputPath||stopped||(!force&&performance.now()-lastWrite<1000))return;try{fs.mkdirSync(path.dirname(outputPath),{recursive:true});fs.writeFileSync(outputPath+'.next',JSON.stringify({version:2,at:new Date().toISOString(),records},null,2));fs.renameSync(outputPath+'.next',outputPath);lastWrite=performance.now();}catch{}};
 const listen=(channel,fn)=>{const cb=p=>{try{fn(p);}catch{}};dc.subscribe(channel,cb);subs.push([channel,cb]);};
 const settle=meta=>{
  const r=meta.row,completed=r.semanticStatus==='completed'&&!meta.signal?.aborted;
  r.transportCleanupAfterFinish=completed&&r.transportStatus==='error'&&meta.abortLike===true;
  if(meta.signal?.aborted&&r.semanticStatus==='completed')r.semanticStatus='aborted';
  if(['error','aborted','interrupted'].includes(r.semanticStatus))r.status=r.semanticStatus;
  else if(r.transportStatus==='error'&&!r.transportCleanupAfterFinish)r.status='error';
  else if(completed)r.status='completed';
  else if(r.transportStatus==='completed'&&meta.scoped)r.status='unknown';
  else r.status=r.transportStatus;
 };
 const isGhostMetalApiOrigin = origin => {
  try {
    const parsed = new URL(String(origin ?? ''));
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname.toLowerCase() === 'api.ghostmetal.io';
  } catch {
    return false;
  }
 };
 const create=p=>{
  if(!p.request||p.request.method!=='POST'||!isGhostMetalApiOrigin(p.request.origin)||!String(p.request.path).startsWith('/v1/chat/completions'))return;
  const scope=readContext(),scoped=scope!==null&&typeof scope==='object';
  let group=scoped?groups.get(scope):undefined;
  if(scoped&&!group){group={id:crypto.randomUUID(),attempt:0,current:null,finish:null};groups.set(scope,group);}
  const row={id:crypto.randomUUID(),sessionId:scope?.sessionId??null,model:scope?.model??null,at:new Date().toISOString(),bodyBytes:p.request.contentLength??null,affinity:affinityFromHeaders(p.request.headers),status:'running',transportStatus:'running',semanticStatus:'unknown',transportCleanupAfterFinish:false,queuedBytes:0,receivedBytes:0};
  const meta={row,t0:performance.now(),scoped,signal:scope?.signal,abortLike:false};requests.set(p.request,meta);
  if(group){row.streamId=group.id;row.attempt=++group.attempt;group.current=meta;group.finish=null;}
  records.push(row);if(records.length>limit)records.shift();write(true);
 };
 listen('undici:request:create',create);
 const stage=(name,key,extra)=>listen(name,p=>{const m=requests.get(p.request);if(!m)return;const r=m.row;r[key]??=performance.now()-m.t0;extra?.(r,p,m);write(key==='elapsedMs');});
 stage('undici:client:sendHeaders','sendHeadersMs',(r,p)=>{r.alpn=p.socket?.alpnProtocol??null;r.peerAddress=p.socket?.remoteAddress??null;r.peerPort=p.socket?.remotePort??null;});
 stage('undici:request:bodyChunkSent','firstQueuedMs',(r,p,m)=>{r.queuedBytes+=p.chunk?.length??0;r.lastQueuedMs=performance.now()-m.t0;});
 stage('undici:request:bodySent','bodySentMs');
 stage('undici:request:headers','headersMs',(r,p)=>{r.http=p.response?.statusCode;});
 stage('undici:request:bodyChunkReceived','firstDataMs',(r,p,m)=>{r.receivedBytes+=p.chunk?.length??0;r.lastDataMs=performance.now()-m.t0;});
 stage('undici:request:trailers','elapsedMs',(r,p,m)=>{if(r.transportStatus!=='error')r.transportStatus='completed';settle(m);});
 stage('undici:request:error','elapsedMs',(r,p,m)=>{r.transportStatus='error';r.code=r.transportErrorCode=errorCode(p.error);m.abortLike=abortLike(p.error);settle(m);});
 const timer=setInterval(()=>write(),1500);timer.unref();
 return{records,
  chunk(scope,chunk){
   const group=groups.get(scope),m=group?.current;if(!m||chunk?.type!=='finish')return;
   const kind=chunk.reason?.kind;group.finish={meta:m,kind:KNOWN_FINISH.has(kind)?kind:'unknown',valid:SUCCESS_FINISH.has(kind)&&chunk.reason.failure===undefined};
   m.row.finishReason=group.finish.kind;
  },
  end(scope,{done,error,failed=false,interrupted}={}){
   const group=groups.get(scope),m=group?.current;if(!m)return;
   const finish=group.finish?.meta===m?group.finish:undefined,r=m.row;
   r.semanticElapsedMs=performance.now()-m.t0;
   if(scope.signal?.aborted||finish?.kind==='aborted')r.semanticStatus='aborted';
   else if(failed||error){r.semanticStatus='error';r.semanticErrorCode=errorCode(error);}
   else if(interrupted||!done)r.semanticStatus='interrupted';
   else if(finish?.kind==='error')r.semanticStatus='error';
   else if(finish?.valid)r.semanticStatus='completed';
   else r.semanticStatus='unknown';
   settle(m);write(true);
  },
  dispose(){write(true);stopped=true;clearInterval(timer);for(const [c,f]of subs)dc.unsubscribe(c,f);}
 };
}
export function scopedStream(context,options,next,observer){return(async function*(){
 let iterator,done=false,failed=false,failure;
 const observe=(method,...args)=>{try{observer?.[method](options,...args);}catch{/* Metrics must never alter the stream. */}};
 try{
  const source=context.run(options,next);iterator=source[Symbol.asyncIterator]();
  while(true){const item=await context.run(options,()=>iterator.next());if(item.done){done=true;return item.value;}observe('chunk',item.value);yield item.value;}
 }catch(error){failed=true;failure=error;throw error;}
 finally{
  try{if(!done&&iterator?.return)await context.run(options,()=>iterator.return());}
  catch(error){failed=true;failure=error;throw error;}
  finally{observe('end',{done,error:failure,failed,interrupted:!done&&!failed});}
 }
})();}
export function apply(ctx,config={}){const context=new AsyncLocalStorage(),t=startTelemetry({...config,readContext:()=>context.getStore()}),off=ctx.on('llm/stream',(o,n)=>scopedStream(context,{sessionId:o.sessionId,model:o.model,signal:o.signal},n,t));ctx.effect(()=>()=>{off();t.dispose();});return t;}
