import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Catalog,normalizeCatalog,readCatalog,imageModels,mergeNativeModels,CATALOG_URL,MAX_BYTES} from './catalog.mjs';
import {routeImage} from '../ghostmetal-images/router.js';
export const fixture={data:[
  {id:'synthetic-chat',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:8000},supported_parameters:['tools'],availability:{state:'available'}},
  {id:'synthetic-image',kind:'image_generation',capabilities:{image_generation:true,image_editing:true},image_formats:[{size:'1024x1024'}],availability:{state:'available'}},
  {id:'synthetic-unknown'},
]};
test('normalization is deterministic, metadata-only, and unknown capabilities are not Auto eligible',()=>{
  const a=normalizeCatalog(fixture),b=normalizeCatalog({data:[...fixture.data].reverse()});
  assert.deepEqual(a,b);assert.deepEqual(normalizeCatalog({data:a}),a);
  const unknown=a.find(m=>m.id==='synthetic-unknown');assert.equal(unknown.kind,'unknown');assert.equal(unknown.capabilities.image_editing,null);
  assert.equal(routeImage({},imageModels(a)).args.model,'synthetic-image');
  assert.throws(()=>routeImage({},[{id:'unknown-image',image_formats:[{size:'1024x1024'}],capabilities:{}}]),{code:'IMAGE_NO_COMPATIBLE_MODEL'});
  const secret='private-prompt-never-store';
  const clean=normalizeCatalog({data:fixture.data.map(m=>({...m,description:secret,prompt:secret,headers:{Authorization:secret},name:secret}))});
  assert(!JSON.stringify(clean).includes(secret));
  assert.throws(()=>normalizeCatalog({data:[...fixture.data,fixture.data[0]]}),/CATALOG_INVALID_RESPONSE/);
});
test('refresh joins concurrent requests, caches atomically and reopens offline without provider calls',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');let calls=0;
  const catalog=new Catalog({filename,getKey:async()=>undefined,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,CATALOG_URL);assert.equal(options.method,'GET');assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,undefined);
    await new Promise(r=>setTimeout(r,10));return Response.json(fixture);
  }});
  await Promise.all([catalog.refresh(),catalog.refresh(),catalog.refresh()]);assert.equal(calls,1);
  const bytes=await fs.readFile(filename,'utf8');assert.equal(catalog.status().models.length,3);
  await catalog.close();
  const offline=new Catalog({filename,fetchImpl:async()=>{throw Error('private-request-data');}});await offline.ready;
  assert.deepEqual(offline.status().models,normalizeCatalog(fixture));await offline.refresh();
  assert.equal(offline.status().error,'CATALOG_UNAVAILABLE');assert.equal(await fs.readFile(filename,'utf8'),bytes);
  assert(!JSON.stringify(offline.status()).includes('private-request-data'));await offline.close();
});
test('corrupt cache and invalid responses preserve saved bytes and report explicit status',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-invalid-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');await fs.writeFile(filename,'not-json');
  await assert.rejects(readCatalog(filename),/CATALOG_CACHE_INVALID/);
  const catalog=new Catalog({filename,fetchImpl:async()=>Response.json({data:[]})});await catalog.ready;
  assert.equal(catalog.status().error,'CATALOG_CACHE_INVALID');await catalog.refresh();assert.equal(catalog.status().ready,false);
  assert.equal(await fs.readFile(filename,'utf8'),'not-json');await catalog.close();
});
test('credential wait and a stalled response are bounded, never logged or automatically retried',async()=>{
  let calls=0;const catalog=new Catalog({filename:null,timeoutMs:25,getKey:()=>new Promise(()=>{}),fetchImpl:async()=>{calls++;return Response.json(fixture);}});
  const began=Date.now();await catalog.refresh();assert(Date.now()-began<1000);assert.equal(catalog.status().error,'CATALOG_TIMEOUT');assert.equal(calls,0);await catalog.close();
});
test('native merge prunes retired models, updates known metadata, and marks unavailable catalog models',()=>{
  const withUnavailable={data:[...fixture.data,{...fixture.data[0],id:'down-chat',availability:{state:'unavailable'}}]};
  const current=[{id:'synthetic-chat',contextWindow:32000,maxTokens:4000,input:['text'],reasoningEfforts:{low:'low'}},{id:'historical-choice',maxTokens:4096}];
  const models=mergeNativeModels(current,normalizeCatalog(withUnavailable));
  assert.equal(models.length,2);
  assert(!models.some(m=>m.id==='historical-choice'),'retired models absent from /v1/models must be removed');
  const synth=models.find(m=>m.id==='synthetic-chat');
  const down=models.find(m=>m.id==='down-chat');
  assert.equal(synth.contextWindow,64000);assert.deepEqual(synth.input,['text','image']);
  assert.equal(synth.reasoningEfforts,false);
  assert.match(down.name,/недоступна/);
  assert.deepEqual(current[0].input,['text']);
});
test('raising advertised output capability does not raise the configured request default',()=>{
  const models=normalizeCatalog({data:[{...fixture.data[0],top_provider:{max_completion_tokens:65536}}]});
  assert.equal(models[0].top_provider.max_completion_tokens,65536);
  assert.equal(mergeNativeModels([{id:'synthetic-chat',maxTokens:32768}],models)[0].maxTokens,32768);
  assert.equal(mergeNativeModels([],models)[0].maxTokens,6400);
  const lower=normalizeCatalog({data:[{...fixture.data[0],top_provider:{max_completion_tokens:4096}}]});
  assert.equal(mergeNativeModels([{id:'synthetic-chat',maxTokens:32768}],lower)[0].maxTokens,4096);
});
test('new routes reserve at most ten percent of context while tiny unqualified contexts remain catalog-only',()=>{
  const source=[8192,32768,65536,128000,4096].map(context=>({...fixture.data[0],id:'context-'+context,context_length:context,top_provider:{max_completion_tokens:65536}}));
  const catalog=normalizeCatalog({data:source}),routes=mergeNativeModels([],catalog);
  assert.equal(catalog.length,5);assert.equal(routes.length,4);
  for(const route of routes)assert(route.maxTokens<=Math.floor(route.contextWindow*.1));
  assert(!routes.some(m=>m.id==='context-4096'));
  const existing=mergeNativeModels([{id:'context-32768',maxTokens:4096}],catalog).find(m=>m.id==='context-32768');
  assert.equal(existing.maxTokens,4096); // Explicit existing settings are not silently lowered.
});
test('late response after timeout/disposal cannot publish or replace saved metadata',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-late-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');let respond,updates=0;
  const catalog=new Catalog({filename,timeoutMs:25,fetchImpl:async()=>new Promise(resolve=>{respond=resolve;}),onUpdate:async()=>{updates++;}});
  await catalog.refresh();assert.equal(catalog.status().error,'CATALOG_TIMEOUT');await catalog.close();
  respond(Response.json(fixture));await new Promise(r=>setTimeout(r,10));
  assert.equal(catalog.status().ready,false);assert.equal(updates,0);assert.deepEqual(await fs.readdir(directory),[]);
});
test('oversized response and tampered cache fail closed without destroying last good bytes',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-bounds-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');let oversized=false;
  const catalog=new Catalog({filename,fetchImpl:async()=>oversized?new Response(' '.repeat(MAX_BYTES+1)):Response.json(fixture)});
  await catalog.refresh();const bytes=await fs.readFile(filename,'utf8');oversized=true;
  await catalog.refresh();assert.equal(catalog.status().error,'CATALOG_INVALID_RESPONSE');assert.equal(await fs.readFile(filename,'utf8'),bytes);
  const corrupted=JSON.parse(bytes);corrupted.models[0].context_length=12345;await fs.writeFile(filename,JSON.stringify(corrupted));
  await assert.rejects(readCatalog(filename),/CATALOG_CACHE_INVALID/);await catalog.close();
});

test('new routes use api_default_max_tokens when advertised and preserve explicit existing limits',()=>{
  const source={...fixture.data[0],id:'deepseek-4.1',context_length:1048576,top_provider:{max_completion_tokens:65536},api_default_max_tokens:16384};
  const catalog=normalizeCatalog({data:[source]});
  assert.equal(catalog[0].api_default_max_tokens,16384);
  assert.deepEqual(normalizeCatalog({data:catalog}),catalog);
  assert.equal(mergeNativeModels([],catalog)[0].maxTokens,16384);
  assert.equal(mergeNativeModels([{id:'deepseek-4.1',maxTokens:8192}],catalog)[0].maxTokens,16384);
  assert.equal(mergeNativeModels([{id:'deepseek-4.1',maxTokens:4096}],catalog)[0].maxTokens,4096);
  assert.equal(mergeNativeModels([{id:'deepseek-4.1',maxTokens:65536}],catalog)[0].maxTokens,65536);
  const capped=normalizeCatalog({data:[{...source,api_default_max_tokens:99999,top_provider:{max_completion_tokens:32768}}]});
  assert.equal(mergeNativeModels([],capped)[0].maxTokens,32768);
});

test('catalog sync updates reasoning levels from API on new and existing routes without inventing missing ones',()=>{
  const source={...fixture.data[0],id:'deepseek-4.1',supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['low','medium','high','none','unrecognised','low'],default_effort:'medium'}};
  const catalog=normalizeCatalog({data:[source]});
  assert.deepEqual(catalog[0].reasoning.supported_efforts,['high','low','medium','none']);
  assert.equal(catalog[0].reasoning.default_effort,'medium');
  assert.deepEqual(normalizeCatalog({data:catalog}),catalog);
  const expected={high:'high',low:'low',medium:'medium',off:'none'};
  assert.deepEqual(mergeNativeModels([],catalog)[0].reasoningEfforts,expected);
  assert.deepEqual(mergeNativeModels([{id:source.id,reasoningEfforts:false}],catalog)[0].reasoningEfforts,expected);
  const stale={low:'low',medium:'medium',high:'high',max:'max',xhigh:'xhigh'};
  assert.deepEqual(mergeNativeModels([{id:source.id,reasoningEfforts:stale}],catalog)[0].reasoningEfforts,expected);
  const missing=normalizeCatalog({data:[{...source,reasoning:undefined}]});
  assert.equal(mergeNativeModels([],missing)[0].reasoningEfforts,false);
  const denied=normalizeCatalog({data:[{...source,supported_parameters:['tools']}]});
  assert.equal(mergeNativeModels([{id:source.id,reasoningEfforts:stale}],denied)[0].reasoningEfforts,false);
});

test('speech and transcription models are classified as speech and excluded from chat and image routes',()=>{
  const speech={id:'piper',kind:'speech',architecture:{input_modalities:['text'],output_modalities:['audio']},capabilities:{text_to_speech:true}};
  const stt={id:'gigaam-v4',kind:'transcription',architecture:{input_modalities:['audio'],output_modalities:['text']},capabilities:{speech_to_text:true}};
  const normalized=normalizeCatalog({data:[...fixture.data,speech,stt]});
  assert.equal(normalized.find(m=>m.id==='piper')?.kind,'speech');
  assert.equal(normalized.find(m=>m.id==='gigaam-v4')?.kind,'speech');
  assert(!mergeNativeModels([],normalized).some(m=>m.id==='piper'||m.id==='gigaam-v4'));
  assert(!imageModels(normalized).some(m=>m.id==='piper'||m.id==='gigaam-v4'));
});

test('aliases, site_sort ordering, and default_effort survive normalization and native merge',()=>{
  const list=normalizeCatalog({data:[
    {...fixture.data[0],id:'qwen-4.0',site_sort:20,site_badge:'fast',supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['none','low','medium','high'],default_effort:'medium'}},
    {...fixture.data[0],id:'gmh-agent',alias_of:'glm-5.3',site_sort:5,site_badge:'flagship',supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['low','medium','high'],default_effort:'high'}},
    {...fixture.data[0],id:'glm-5.3',site_sort:15,site_badge:'flagship',supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['none','low','medium','high'],default_effort:'medium'}},
  ]});
  assert.equal(list.find(m=>m.id==='gmh-agent').alias_target,'glm-5.3');
  const routes=mergeNativeModels([],list);
  assert.deepEqual(routes.map(m=>m.id),['gmh-agent','glm-5.3','qwen-4.0']);
  assert.equal(routes[0].name,'gmh-agent → glm-5.3');
  assert.equal(routes[1].name,'glm-5.3');
});

test('explicit reasoning metadata survives catalog cache reload',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-reasoning-cache-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');
  const response={data:[{...fixture.data[0],supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['low','high','max']}}]};
  const catalog=new Catalog({filename,fetchImpl:async()=>Response.json(response)});
  await catalog.refresh(); await catalog.close();
  const offline=await readCatalog(filename);
  assert.deepEqual(offline.models,normalizeCatalog(response));
  assert.deepEqual(mergeNativeModels([],offline.models)[0].reasoningEfforts,{high:'high',low:'low',max:'max'});
});

test('context_window takes precedence over context_length and output_reserve flows into native maxTokens and survives cache reload',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-context-window-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const filename=path.join(directory,'catalog.json');
  const response={data:[
    {id:'deepseek-4.1',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_window:1048576,context_length:131072,top_provider:{max_completion_tokens:65536},output_reserve:16384,availability:{state:'available'}},
    {id:'nested-cw',architecture:{input_modalities:['text'],output_modalities:['text']},context_length:65536,top_provider:{context_window:262144,max_completion_tokens:12000,output_reserve:32768},availability:{state:'available'}},
  ]};
  const catalog=new Catalog({filename,fetchImpl:async()=>Response.json(response)});
  await catalog.refresh();await catalog.close();
  const offline=await readCatalog(filename);
  const routes=mergeNativeModels([{id:'deepseek-4.1',maxTokens:8192}],offline.models);
  const ds=routes.find(m=>m.id==='deepseek-4.1');
  const nested=routes.find(m=>m.id==='nested-cw');
  assert.equal(ds.contextWindow,1048576);
  assert.equal(ds.maxTokens,16384);
  assert.equal(offline.models.find(m=>m.id==='deepseek-4.1').output_reserve,16384);
  assert.equal(nested.contextWindow,262144);
  assert.equal(nested.maxTokens,12000);
});