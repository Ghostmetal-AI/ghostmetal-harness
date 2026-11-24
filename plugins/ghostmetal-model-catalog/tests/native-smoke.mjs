// Offline qualification against an already staged, pinned native DSH runtime.
// No installation, credential lookup, model dispatch, user profile or chat access.
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {CatalogController,CatalogRpc} from '../index.mjs';
import {normalizeCatalog} from '../catalog.mjs';

export async function verifyNativeCatalog(runtimeRoot){
  const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
  const [{Context},{LlmRuntime},pi,{TypertRegistry},{TypertGatewayService}]=await Promise.all(['@deepseek-ai/cordis','@deepseek-ai/dsh-llm','@deepseek-ai/dsh-llm-pi-ai','@deepseek-ai/dsh-typert-registry','@deepseek-ai/dsh-api-gateway'].map(name=>import(pathToFileURL(require.resolve(name)).href)));
  const ctx=new Context();let revision=0,updates=0;
  let providers={ghostmetal:{api:'openai-completions',baseURL:'https://api.ghostmetal.io/v1',models:[{id:'synthetic-existing',contextWindow:32000,maxTokens:32768,input:['text']}],defaultMaxTokens:8192}};
  ctx.provide('credentials',{async resolve(){return {value:'synthetic-local-fixture'};}});
  ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
  // Real native pi-ai owns catalog materialization and immutable prepared calls.
  // The test settings carrier supplies validated values, like the loader volatile field.
  const config={providers:{get:()=>providers}};
  ctx.provide('settings',{writable:true,configure(){return()=>{};},describe(){return [{ns:'llm-pi-ai',value:{providers},revision}];},async mutate(ns,ops,expected){
    assert.equal(ns,'llm-pi-ai');assert.equal(expected,revision);
    const next=structuredClone(providers);next.ghostmetal.models=ops[0].value;
    pi.Config({providers:next});providers=next;revision++;updates++;ctx.emit('loader/volatile-update');
  }});
  let controller;
  try{
    await ctx.plugin(LlmRuntime);
    await ctx.plugin({name:'synthetic-pi',inject:['llm'],apply(child){pi.apply(child,config);}});
    const before=await ctx.llm.prepareCall({provider:'ghostmetal',model:'synthetic-existing'});
    assert.equal(before.context.contextWindow,32000);assert.equal(before.config.maxTokens,32768);
    controller=new CatalogController(ctx);await controller.catalog.ready;
    controller.catalog.snapshot={digest:'synthetic-native',models:normalizeCatalog({data:[
      {id:'synthetic-existing',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:128000,top_provider:{max_completion_tokens:65536},availability:{state:'available'}},
      {id:'synthetic-new',architecture:{input_modalities:['text'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:16000},supported_parameters:['reasoning_effort'],reasoning:{supported_efforts:['low','high','max']},availability:{state:'available'}},
      {id:'synthetic-image',kind:'image_generation',availability:{state:'available'}},
    ]})};
    await controller.sync();assert.equal(controller.integration,'applied');assert.equal(updates,1);
    assert.deepEqual((await ctx.llm.listModels('ghostmetal')).map(m=>m.id),['synthetic-existing','synthetic-new']);
    const after=await ctx.llm.prepareCall({provider:'ghostmetal',model:'synthetic-existing'});
    assert.equal(after.context.contextWindow,128000);assert.equal(after.config.maxTokens,32768);assert.deepEqual(after.inputModalities,['text','image']);
    assert.equal(before.context.contextWindow,32000);assert.deepEqual(before.inputModalities,['text']);
    assert.equal((await ctx.llm.prepareCall({provider:'ghostmetal',model:'synthetic-new'})).config.maxTokens,6400);
    for(const effort of ['low','high','max'])
      assert.equal((await ctx.llm.prepareCall({provider:'ghostmetal',model:'synthetic-new',reasoningEffort:effort})).config.reasoningEffort,effort);
    await assert.rejects(ctx.llm.prepareCall({provider:'ghostmetal',model:'synthetic-new',reasoningEffort:'medium'}),/does not support reasoning effort/);
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    await ctx.plugin({name:'native-catalog-rpc-fixture',inject:['typert'],apply(child){new CatalogRpc(child,controller);}});
    const peer={id:'catalog-fixture',ctx,principal:{kind:'fixture-remote'},interactions:'none',signal:new AbortController().signal};
    let refreshes=0;controller.catalog.refresh=async()=>{refreshes++;};
    for(const method of ['status','refresh'])await assert.rejects(ctx.typertGateway.invoke({namespace:'gmModelCatalog',method,args:{},peer}),/OWNER_REQUIRED/);
    assert.equal(refreshes,0);
    const owner={...peer,id:'catalog-owner',principal:{kind:'owner'}};
    for(const method of ['status','refresh'])assert.equal((await ctx.typertGateway.invoke({namespace:'gmModelCatalog',method,args:{},peer:owner})).integration,'applied');
    assert.equal(refreshes,1);
    return {status:'NATIVE_CATALOG_ADAPTER_PASSED',newModelsVisible:true,metadataUpdated:true,preparedCallPreserved:true,requestDefaultPreserved:true,
      nonOwnerDenied:true,ownerRpcPreserved:true,nativeSettingsPersistence:false,paidRequests:0,historyAccess:false};
  }finally{await controller?.close();await ctx.fiber.dispose();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyNativeCatalog(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
