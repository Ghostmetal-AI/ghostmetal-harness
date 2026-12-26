import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import http from 'node:http';
import diagnostics from 'node:diagnostics_channel';
import {Agent as DispatcherAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {Session} from '@deepseek-ai/dsh-session';
import * as llm from '@deepseek-ai/dsh-llm';
import {isContextOverflow} from '@earendil-works/pi-ai/utils/overflow';
import {getSupportedThinkingLevels} from '@earendil-works/pi-ai';
import {createHash} from 'node:crypto';
import {idleWatchdog,timeoutOf} from '@deepseek-ai/dsh-timeout';
import {applyPatch,sha256} from '../../scripts/runtime/overlay.mjs';
import {createRouteFetch} from '../../plugins/ghostmetal-network-route/index.v2.mjs';
import {createTransportAttemptObserver} from '../../plugins/ghostmetal-network-route/transport-attempt.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const manifest=JSON.parse(await fs.readFile(path.join(root,'patches/runtime-overlay.json'),'utf8'));
await fs.mkdir(path.join(root,'.build'),{recursive:true});
const temporary=await fs.mkdtemp(path.join(root,'.build/transport-regression-'));
after(()=>fs.rm(temporary,{recursive:true,force:true}));
async function source(name,file){
 const entry=manifest.packages.find(p=>p.name===name).files.find(f=>f.path===file);
 const pristine=await fs.readFile(path.join(root,'node_modules',name,file));
 assert.equal(sha256(pristine),entry.beforeSha256);
 const bytes=await fs.readFile(path.join(root,'patches',entry.patch));assert.equal(sha256(bytes),entry.patchSha256);
 const patched=applyPatch(pristine,JSON.parse(bytes));assert.equal(sha256(patched),entry.afterSha256);
 return {pristine:pristine.toString(),patched:patched.toString(),filename:path.join(root,'node_modules',name,file)};
}
const api=await source('@earendil-works/pi-ai','dist/api/openai-completions.js');
const errors=await source('@earendil-works/pi-ai','dist/utils/error-body.js');
const adapter=await source('@deepseek-ai/dsh-llm-pi-ai','lib/index.js');
const loop=await source('@deepseek-ai/dsh-agent-loop','lib/index.js');
const retry=await source('@deepseek-ai/dsh-llm-retry','lib/index.js');
async function moduleFrom(name,text,filename,replacements={}){
 // Preserve all real npm helpers. Only relocate module references; do not replace
 // parser, SDK, request loop, accumulator, or retry implementation with mocks.
 const rewritten=text.replace(/(from\s+["'])(\.[^"']+)(["'])/g,(_all,left,relative,right)=>left+(replacements[relative]??pathToFileURL(path.resolve(path.dirname(filename),relative)).href)+right);
 const output=path.join(temporary,name+'.mjs');await fs.writeFile(output,rewritten);return import(pathToFileURL(output).href);
}
const errorModule=await moduleFrom('errors',errors.patched,errors.filename);
const streams={
 patched:await moduleFrom('api-patched',api.patched,api.filename,{'../utils/error-body.js':pathToFileURL(path.join(temporary,'errors.mjs')).href}),
 pristine:await moduleFrom('api-pristine',api.pristine,api.filename)
};
const retries={patched:await moduleFrom('retry-patched',retry.patched,retry.filename),pristine:await moduleFrom('retry-pristine',retry.pristine,retry.filename)};
function region(text,name){const start=text.indexOf('//#region '+name),end=text.indexOf('//#endregion',start);assert(start>=0&&end>start);return text.slice(start,end);}
function nativeTypes(version){
 const sandbox=vm.createContext({...llm,Symbol,AbortController,AbortSignal,Error,AggregateError,Promise,Date,Set,Map,Headers,createHash,idleWatchdog,timeoutOf,
  ...errorModule,isContextOverflow,getSupportedThinkingLevels,brandString:x=>x,
  conversationUpdates:()=>({}),toPiContext:()=>({messages:[{role:'user',content:'Synthetic request',timestamp:1}]}),
  renderPrompt:()=>'',renderContextSections:()=>[],joinContextSections:()=>'',assembleContextFor:()=>({})});
 vm.runInContext(region(adapter[version],'lib/types/replay.js'),sandbox);
 vm.runInContext(region(adapter[version],'lib/types/prefix-binding.js'),sandbox);
 const convert=vm.runInContext(region(adapter[version],'lib/types/stream.js')+'\ntoStreamChunks;',sandbox);
 const Adapter=vm.runInContext(region(adapter[version],'lib/types/adapter.js')+'\nPiAiAdapter;',sandbox);
 vm.runInContext(region(loop.patched,'lib/types/assistant-stream.js'),sandbox);
 const Agent=vm.runInContext(region(loop.patched,'lib/types/agent.js')+'\nReactLoopAgent;',sandbox);
 return {convert,Agent,Adapter};
}
const types={patched:nativeTypes('patched'),pristine:nativeTypes('pristine')};
const delta=text=>'data: '+JSON.stringify({choices:[{delta:{content:text},finish_reason:null}]})+'\n\n';
const completed=delta('Complete')+'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
const normal={mode:'normal',maxRetries:1,retryableCodes:['TRANSPORT','SERVER','RATE_LIMIT','EMPTY_RESPONSE'],initialDelayMs:1,maxDelayMs:1,jitterRatio:0};

async function fixture(t,behavior,{lookupFailureOnce=false}={}){
 let posts=0,bodyBytes=0,lookups=0;const sockets=new Set(),responses=new Set();
 const server=http.createServer((req,res)=>{posts++;responses.add(res);req.on('data',chunk=>{bodyBytes+=chunk.length;});
  req.on('end',()=>behavior(req,res,posts));req.resume();});
 server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const dispatcher=new DispatcherAgent({connect:{lookup(host,options,callback){
  lookups++;if(host==='missing.fixture.invalid'||lookupFailureOnce&&lookups===1){callback(Object.assign(new Error('synthetic lookup failure'),{code:'ENOTFOUND',syscall:'getaddrinfo'}));return;}
  assert.equal(host,'model.fixture.invalid');callback(null,options.all?[{address:'127.0.0.1',family:4}]:'127.0.0.1',4);
 }}});
 const prior=getGlobalDispatcher();setGlobalDispatcher(dispatcher);
 const bridge=globalThis[Symbol.for('undici.globalDispatcher.1')]??dispatcher;setGlobalDispatcher(prior);
 const route=createRouteFetch((input,init)=>fetch(input,{...init,dispatcher:bridge}),{policy:{mode:'direct',bypass:[]}},bridge,['model.fixture.invalid']);
 t.after(async()=>{route.dispose();await dispatcher.destroy();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));});
 const baseUrl=`http://model.fixture.invalid:${server.address().port}/v1`;
 return {route,baseUrl,get posts(){return posts;},get bodyBytes(){return bodyBytes;},get lookups(){return lookups;},responses};
}

async function runNative(t,f,{version='patched',policy=normal,controller=new AbortController(),onChunk=()=>{},idleTimeoutMs=3000}={}){
 const session=Session.create('transport-synthetic');
 session.append('user/message',llm.createUserMessage({content:[{type:'text',text:'Synthetic original history, never truncate.'}],source:{kind:'user',rpcId:'original'}}),{surfaceOp:'append'});
 const original=JSON.stringify(session.snapshotEvents()),frames=[],cleanup=[];let listener,definition;
 await retries[version].apply({fiber:{uid:1},logger:{warn(){}},sessionProjections:{register(value){definition=value;return Promise.resolve({stateOf(current){let state=definition.init();for(const event of current.snapshotEvents())state=definition.apply(state,event);return state;}});}},on(name,callback){assert.equal(name,'agent/request-error');listener=callback;return()=>{};},effect(register){cleanup.push(register());}}, {},{random:()=>0});
 t.after(async()=>{for(const dispose of cleanup)await dispose();});
 const model={id:'synthetic',name:'Synthetic',api:'openai-completions',provider:'synthetic',baseUrl:f.baseUrl,reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:8192,maxTokens:512};
 const rawStream=request=>types[version].Adapter.prototype.streamWithSnapshot.call({profileOf:()=>({timeoutMs:3000,streamIdleTimeoutMs:idleTimeoutMs}),modelOf:()=>model,config:{resolveApiKey:async()=> 'synthetic-not-a-key'}},request,{models:{streamSimple(actualModel,context,options){return streams[version].stream(actualModel,context,{...options,fetch:f.route});}}});
 const stream=request=>llm.LlmRuntime.prototype.adapterStream.call({forAdapter:options=>options},request,{registration:{adapter:{}},modelInfo:{inputModalities:['text']},config:{provider:'synthetic',model:'synthetic'},dispatch:rawStream});
 const agent={id:session.id,session,phase:{kind:'running',turn:1,step:1,abort:controller},assistantAttemptCounter:0,assistantStreamRevision:0,requestSurfaceGeneration:session.surface.contentGeneration,
  loopCtx:{systemPrompt:{refreshContext:()=>[]}},runtimeContext:{project:()=>undefined},systemPrompt:{project:()=>[]},toolsChanged:()=>false,
  prepareRequest:async()=>({config:{},preparedCall:{stream,retryPolicy:policy}}),buildRequest:()=>({provider:'synthetic',model:'synthetic',messages:[{role:'user',content:[{type:'text',text:'Synthetic request'}]}],signal:controller.signal}),
  dispatch:{emit(name,{frame}){frames.push(frame);if(frame.type==='chunk')onChunk(frame.chunk);},waterfall(name,payload,next){assert.equal(name,'agent/request-error');return listener({...payload,agent},next);}}
 };
 let result,error;try{result=await types[version].Agent.prototype.step.call(agent,{assembly:{tools:[]},messages:[],selection:{}});}catch(caught){error=caught;}
 const events=session.snapshotEvents();assert.equal(JSON.stringify(events.slice(0,JSON.parse(original).length)),original);
 // Actual native loader must retain the same serialized attempt and exact prefix.
 const restored=Session.create(session.id,JSON.parse(JSON.stringify(events)),session.header,0);
 assert.equal(JSON.stringify(restored.snapshotEvents().slice(0,events.length)),JSON.stringify(events));
 assert.deepEqual(restored.snapshotEvents().slice(events.length).map(e=>e.type),['session/end-seed']);
 return {result,error,events,frames,controller};
}
function assertUncertain(run,f,posts=1){
 assert.equal(f.posts,posts);assert.equal(run.result,undefined);assert.equal(run.error?.code,'TRANSPORT_OUTCOME_UNKNOWN');
 assert.match(run.error.message,/автоматический повтор не выполнен/i);
 assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);
 assert.equal(run.events.filter(e=>e.type==='assistant/message').length,0);
 assert.equal(run.events.filter(e=>e.type==='assistant/attempt').length,1);
}

test('native baseline repeats a fully accepted POST after reset; fixed recovery sends it once',{timeout:10000},async t=>{
 for(const version of ['pristine','patched']){
  const f=await fixture(t,(_req,res)=>res.socket.destroy());
  const run=await runNative(t,f,{version});assert(f.bodyBytes>0);
  if(version==='pristine'){assert.equal(f.posts,2);assert.equal(run.error.code,'TRANSPORT');assert.equal(run.events.filter(e=>e.type==='llm/retry').length,1);}
  else assertUncertain(run,f);
 }
});
test('HTTP 200 and no SSE data is unknown, even with always policy',{timeout:10000},async t=>{
 const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();setTimeout(()=>res.socket?.destroy(),30);});
 assertUncertain(await runNative(t,f,{policy:{mode:'always',initialDelayMs:1,maxDelayMs:1,jitterRatio:0}}),f);
});
test('partial SSE reset preserves exact text in native durable attempt without replay',{timeout:10000},async t=>{
 const prefix='Сохранённая часть';const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta(prefix));});
 const run=await runNative(t,f,{onChunk(chunk){if(chunk.type==='text-delta')for(const response of f.responses)response.socket?.destroy();}});
 assertUncertain(run,f);const attempt=run.events.find(e=>e.type==='assistant/attempt');
 assert.equal(llm.expandAssistantStream(attempt.data.stream).filter(x=>x.chunk.type==='text-delta').map(x=>x.chunk.text).join(''),prefix);
 assert.match(run.error.message,/transport:/);
});
test('clean EOF without finish_reason is not success and never replays',{timeout:10000},async t=>{
 const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end(delta('Partial before EOF'));});
 const run=await runNative(t,f);assertUncertain(run,f);assert.match(run.error.message,/without finish_reason/);
});
test('accepted POST then redirect then DNS failure is unknown, not proven pre-send',{timeout:10000},async t=>{
 const f=await fixture(t,(_req,res)=>{res.writeHead(307,{location:'http://missing.fixture.invalid/v1/chat/completions'});res.end();});
 const run=await runNative(t,f);assertUncertain(run,f);assert.equal(f.lookups,2);assert.match(run.error.message,/ENOTFOUND/);
});
test('one observed pre-send lookup failure permits bounded recovery and only one real POST',{timeout:10000},async t=>{
 const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.end(completed);},{lookupFailureOnce:true});
 const run=await runNative(t,f);assert.equal(run.error,undefined);assert.equal(run.result.kind,'completed');assert.equal(f.posts,1);assert.equal(f.lookups,2);
 assert.equal(run.events.filter(e=>e.type==='llm/retry').length,1);assert.equal(run.events.filter(e=>e.type==='assistant/message').length,1);
});
test('real cancellation after partial SSE preserves partial message and never retries',{timeout:10000},async t=>{
 const controller=new AbortController();const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta('Canceled prefix'));});
 const run=await runNative(t,f,{controller,onChunk(chunk){if(chunk.type==='text-delta')controller.abort();}});
 assert.equal(f.posts,1);assert(run.error);assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);
 const message=run.events.find(e=>e.type==='assistant/message');assert.equal(message.data.interrupted,true);assert.equal(message.data.message.content[0].text,'Canceled prefix');
});
test('stop-generation aborts a stalled SSE stream immediately without waiting for streamIdleTimeoutMs',{timeout:10000},async t=>{
 const controller=new AbortController();
 const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta('Mid-stream prefix'));});
 let abortAt=0;
 const run=await runNative(t,f,{controller,idleTimeoutMs:30000,onChunk(chunk){
  if(chunk.type==='text-delta'){
   setTimeout(()=>{abortAt=Date.now();controller.abort({kind:'user'});},40);
  }
 }});
 const elapsed=Date.now()-abortAt;
 assert.ok(abortAt>0&&elapsed<1500,`expected immediate abort (<1500ms), took ${elapsed}ms`);
 assert.equal(f.posts,1);assert(run.error);assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);
 const message=run.events.find(e=>e.type==='assistant/message');assert.equal(message.data.interrupted,true);assert.equal(message.data.message.content[0].text,'Mid-stream prefix');
});
test('stop-generation aborts a hanging pre-header POST immediately without waiting for timeout',{timeout:10000},async t=>{
 const controller=new AbortController();
 const f=await fixture(t,(_req,_res)=>{/* intentionally stall before writing response headers */});
 let abortAt=0;
 setTimeout(()=>{abortAt=Date.now();controller.abort({kind:'user'});},80);
 const run=await runNative(t,f,{controller,idleTimeoutMs:30000});
 const elapsed=Date.now()-abortAt;
 assert.ok(abortAt>0&&elapsed<1500,`expected immediate pre-header abort (<1500ms), took ${elapsed}ms`);
 assert(run.error);assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);
});
test('dsh-tools pre-dispatch cancellation message clearly identifies user/steering cancellation',async()=>{
 const tools=await source('@deepseek-ai/dsh-tools','lib/pipeline.js');
 assert.ok(tools.patched.includes('Cancelled by user/steering before dispatch'));
 assert.ok(tools.patched.includes('message: "cancelled by user/steering before dispatch"'));
 assert.ok(!tools.patched.includes('tool call aborted before dispatch'));
 assert.ok(tools.patched.includes('code: TOOL_ABORTED_BEFORE_DISPATCH'));
});
test('native semantic-idle timeout after HTTP 200 heartbeats is not retried by always policy',{timeout:10000},async t=>{
 let heartbeats=0;const f=await fixture(t,(_req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();
  const timer=setInterval(()=>{heartbeats++;res.write(': heartbeat\n\n');},10);res.on('close',()=>clearInterval(timer));});
 const run=await runNative(t,f,{idleTimeoutMs:150,policy:{mode:'always',initialDelayMs:1,maxDelayMs:1,jitterRatio:0}});
 assert.equal(run.error.code,'TIMEOUT');assert.match(run.error.message,/stream idle timeout/);assert(heartbeats>1);
 assert.equal(f.posts,1);assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);assert.equal(run.events.filter(e=>e.type==='assistant/message').length,0);
});
test('native always recovery cannot override timeout, stream-closed, or abort guards',async t=>{
 let listener;const disposers=[];
 await retries.patched.apply({fiber:{uid:1},sessionProjections:{register:()=>Promise.resolve({stateOf:()=>({})})},
  on(_name,callback){listener=callback;return()=>{};},effect(register){disposers.push(register());}},{});
 t.after(async()=>{for(const dispose of disposers)await dispose();});
 for(const code of ['TIMEOUT','STREAM_CLOSED','ABORTED','TRANSPORT_OUTCOME_UNKNOWN']){
  let downstream=0;const result=await listener({failure:{code,message:'Synthetic failure'},retryPolicy:{mode:'always'},signal:new AbortController().signal},()=>{downstream++;return {kind:'retry'};});
  assert.equal(result,undefined);assert.equal(downstream,0);
 }
});
test('missing observation, mixed attempts, and disposed observer are never not-sent proof',async()=>{
 const observer=createTransportAttemptObserver(),make=()=>Object.assign(new Error('lookup'),{code:'ENOTFOUND',syscall:'getaddrinfo'});
 const verify=async operation=>{const error=make();await assert.rejects(observer.run(async()=>{operation();throw error;}),caught=>caught===error);
  assert.equal(errorModule.transportRequestOutcome(error),'unknown');assert.equal(JSON.stringify(error).includes('ghostmetal'),false);};
 try{
  await verify(()=>{});
  await verify(()=>{const channel=diagnostics.channel('undici:request:create');channel.publish({request:{}});channel.publish({request:{}});});
  await verify(()=>{diagnostics.channel('undici:request:create').publish({request:{}});observer.dispose();});
 }finally{observer.dispose();}
});
test('overlapping tracked attempts cannot borrow another request pre-send proof',async()=>{
 const observer=createTransportAttemptObserver(),one=Promise.withResolvers(),two=Promise.withResolvers();
 const send=async(which,sent)=>{
  const request={},error=Object.assign(new Error('lookup'),{code:'ENOTFOUND',syscall:'getaddrinfo'});
  await assert.rejects(observer.run(async()=>{diagnostics.channel('undici:request:create').publish({request});
   if(sent)diagnostics.channel('undici:client:sendHeaders').publish({request});which.resolve();await Promise.all([one.promise,two.promise]);throw error;}),caught=>caught===error);
  return errorModule.transportRequestOutcome(error);
 };
 try{assert.deepEqual(await Promise.all([send(one,true),send(two,false)]),['unknown','not_sent']);}finally{observer.dispose();}
});
test('HTTP 400 with X-Ghostmetal-State: context_length_exceeded or context window exceeded text maps to CONTEXT_WINDOW_EXCEEDED',{timeout:10000},async t=>{
 for(const tc of [
  {headers:{'content-type':'application/json','x-ghostmetal-state':'context_length_exceeded'},body:JSON.stringify({error:{message:'bad request'}})},
  {headers:{'content-type':'application/json'},body:JSON.stringify({error:{message:'context window exceeded for this model'}})},
 ]){
  const f=await fixture(t,(_req,res)=>{res.writeHead(400,tc.headers);res.end(tc.body);});
  const run=await runNative(t,f,{policy:{mode:'normal',maxRetries:1,retryableCodes:['TRANSPORT','SERVER'],initialDelayMs:1,maxDelayMs:1,jitterRatio:0}});
  assert.equal(f.posts,1);
  assert.equal(run.error?.code,'CONTEXT_WINDOW_EXCEEDED');
  assert.equal(run.events.filter(e=>e.type==='llm/retry').length,0);
 }
});
test('compaction request forces reasoning_effort none, clamps max_tokens, and maps finish_reason length',{timeout:10000},async t=>{
 let receivedBody=null;
 const server=http.createServer((req,res)=>{
  const chunks=[];req.on('data',c=>chunks.push(c));
  req.on('end',()=>{
   receivedBody=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   res.writeHead(200,{'content-type':'text/event-stream'});
   res.end(delta('partial')+'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'length'}]})+'\n\ndata: [DONE]\n\n');
  });
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const model={
  id:'deepseek-4.1',name:'DeepSeek 4.1',api:'openai-completions',provider:'ghostmetal',
  baseUrl:`http://127.0.0.1:${server.address().port}/v1`,
  reasoning:true,thinkingLevelMap:{off:'none',medium:'medium'},
  compat:{supportsReasoningEffort:true,maxTokensField:'max_tokens'},
  input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:1048576,maxTokens:8192,
 };
 const chunks=[];
 const iter=types.patched.Adapter.prototype.streamWithSnapshot.call(
  {profileOf:()=>({timeoutMs:3000,streamIdleTimeoutMs:3000,reasoning:'medium'}),modelOf:()=>model,config:{resolveApiKey:async()=>'synthetic-not-a-key'}},
  {provider:'ghostmetal',model:'deepseek-4.1',purpose:'compaction',maxTokens:16384,messages:[{role:'user',content:[{type:'text',text:'Compact'}]}]},
  {models:{streamSimple:(actualModel,context,options)=>streams.patched.streamSimple(actualModel,context,options)}},
 );
 for await(const chunk of iter)chunks.push(chunk);
 assert.ok(receivedBody);
 assert.equal(receivedBody.reasoning_effort,'none');
 assert.equal(receivedBody.max_tokens,8192);
 assert.equal(chunks.find(c=>c.type==='finish')?.reason?.kind,'max-tokens');
});
