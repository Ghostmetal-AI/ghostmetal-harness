import fs from 'node:fs';import path from 'node:path';import dc from 'node:diagnostics_channel';import crypto from 'node:crypto';
export const name='ghostmetal-latency-telemetry';
export function startTelemetry({outputPath,limit=32}={}){
 const requests=new WeakMap(),records=[],subs=[];let stopped=false,lastWrite=0;
 const write=(force=false)=>{if(!outputPath||stopped||(!force&&performance.now()-lastWrite<1000))return;try{fs.mkdirSync(path.dirname(outputPath),{recursive:true});fs.writeFileSync(outputPath+'.next',JSON.stringify({version:1,at:new Date().toISOString(),records},null,2));fs.renameSync(outputPath+'.next',outputPath);lastWrite=performance.now();}catch{}};
 const listen=(channel,fn)=>{const cb=p=>{try{fn(p);}catch{}};dc.subscribe(channel,cb);subs.push([channel,cb]);};
 const create=p=>{if(!p.request||p.request.method!=='POST'||!String(p.request.origin).includes('api.ghostmetal.io')||!String(p.request.path).startsWith('/v1/chat/completions'))return;let affinity=null;const h=p.request.headers;if(typeof h==='string'){const m=h.match(/^x-session-affinity:\s*(gm-[a-f0-9]+)\s*$/im);affinity=m?.[1]??null;}
  const row={id:crypto.randomUUID(),at:new Date().toISOString(),t0:performance.now(),bodyBytes:p.request.contentLength??null,affinity,status:'running',queuedBytes:0,receivedBytes:0};requests.set(p.request,row);records.push(row);if(records.length>limit)records.shift();write(true);};
 listen('undici:request:create',create);
 const stage=(name,key,extra)=>listen(name,p=>{const row=requests.get(p.request);if(!row)return;row[key]??=performance.now()-row.t0;extra?.(row,p);write(key==='elapsedMs');});
 stage('undici:client:sendHeaders','sendHeadersMs',(r,p)=>{r.alpn=p.socket?.alpnProtocol??null;});
 stage('undici:request:bodyChunkSent','firstQueuedMs',(r,p)=>{r.queuedBytes+=p.chunk?.length??0;r.lastQueuedMs=performance.now()-r.t0;});
 stage('undici:request:bodySent','bodySentMs');
 stage('undici:request:headers','headersMs',(r,p)=>{r.http=p.response?.statusCode;});
 stage('undici:request:bodyChunkReceived','firstDataMs',(r,p)=>{r.receivedBytes+=p.chunk?.length??0;r.lastDataMs=performance.now()-r.t0;});
 stage('undici:request:trailers','elapsedMs',r=>{r.status='completed';delete r.t0;});
 stage('undici:request:error','elapsedMs',(r,p)=>{r.status='error';r.code=p.error?.code??p.error?.cause?.code??p.error?.name;delete r.t0;});
 const timer=setInterval(()=>write(),1500);timer.unref();
 return{records,dispose(){write(true);stopped=true;clearInterval(timer);for(const [c,f]of subs)dc.unsubscribe(c,f);}};
}
export function apply(ctx,config={}){const t=startTelemetry(config);ctx.effect(()=>()=>t.dispose());return t;}
