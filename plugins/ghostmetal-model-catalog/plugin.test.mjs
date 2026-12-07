import test from 'node:test';
import assert from 'node:assert/strict';
import {Context} from '@deepseek-ai/cordis';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import * as plugin from './index.mjs';
import {normalizeCatalog,CATALOG_URL} from './catalog.mjs';

const data=[{id:'synthetic-chat',architecture:{input_modalities:['text'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:8000},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['low','high','max']},availability:{state:'available'}}];
async function eventually(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Lifecycle did not settle');}
test('actual Cordis lifecycle and SRC RPC register without UI, update only native models and preserve selection',async()=>{
  const ctx=new Context();let active=true,changes=0,modelEvents=0;
  ctx.provide('credentials',{async resolve(){return undefined;}});
  ctx.provide('remoteAccess',{decide(){return {kind:'allow'};}});
  const config={providers:{ghostmetal:{baseURL:'https://api.ghostmetal.io/v1',api:'openai-completions',models:[{id:'historical-choice',contextWindow:32000,maxTokens:4096}]}}};
  let revision=7;
  try{
    const fiber=await ctx.plugin(plugin,{startup:false});assert.equal(fiber.state,2);
    const controller=ctx.get('gmCatalog');await controller.catalog.ready;
    controller.catalog.snapshot={schema:1,source:CATALOG_URL,fetchedAt:Date.now(),digest:'synthetic',models:normalizeCatalog({data})};
    ctx.provide('agents',{list(){return [{status:active?'running':'idle'}];}});
    ctx.provide('llm',{});
    ctx.provide('settings',{writable:true,describe(){return [{ns:'llm-pi-ai',value:config,revision}];},async mutate(ns,ops,expected){
      assert.equal(ns,'llm-pi-ai');assert.equal(expected,revision);assert.deepEqual(ops[0].path,['providers','ghostmetal','models']);
      config.providers.ghostmetal.models=ops[0].value;revision++;changes++;
    }});
    ctx.on('llm/models-updated',provider=>{assert.equal(provider,'ghostmetal');modelEvents++;});
    await eventually(()=>controller.integration==='deferred_until_idle');assert.equal(changes,0);
    active=false;await controller.sync();assert.equal(changes,1);assert.equal(modelEvents,1);
    assert.deepEqual(config.providers.ghostmetal.models.map(m=>m.id),['historical-choice','synthetic-chat']);
    assert.equal(controller.available('historical-choice'),false);assert.equal(controller.available('synthetic-chat'),true);
    assert.deepEqual(config.providers.ghostmetal.models.find(m=>m.id==='synthetic-chat').reasoningEfforts,{high:'high',low:'low',max:'max'});
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});await eventually(()=>!!ctx.get('gmModelCatalog'));
    const peer={id:'catalog-test',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
    const result=await ctx.typertGateway.invoke({namespace:'gmModelCatalog',method:'status',args:{},peer});
    assert.equal(result.integration,'applied');assert.equal(result.models.length,1);
    assert.deepEqual(result.configuredModels,[{id:'historical-choice',contextWindow:32000,maxTokens:4096},{id:'synthetic-chat',contextWindow:64000,maxTokens:6400}]);
    assert.equal(result.defaultModel,null);
    await controller.sync();assert.equal(changes,1,'stable snapshots do not rewrite profile');
    assert.equal(modelEvents,1,'stable metadata does not repeatedly refresh native selectors');
    let refreshes=0;controller.catalog.refresh=async()=>{refreshes++;};
    const outsider={...peer,id:'remote-fixture',principal:{kind:'fixture-remote'}};
    for(const method of ['status','refresh']){
      await assert.rejects(ctx.typertGateway.invoke({namespace:'gmModelCatalog',method,args:{},peer:outsider}),/OWNER_REQUIRED/);
    }
    assert.equal(refreshes,0,'non-owner must not trigger catalog requests');
    await ctx.typertGateway.invoke({namespace:'gmModelCatalog',method:'refresh',args:{},peer});
    assert.equal(refreshes,1);refreshes=0;
    ctx.emit('credentials/reference-updated','OTHER_KEY');assert.equal(refreshes,0);
    ctx.emit('credentials/reference-updated','GHOSTMETAL_API_KEY');assert.equal(refreshes,1);
  }finally{await ctx.fiber.dispose();}
});
test('revision conflicts leave native state unchanged and advertise pending integration',async()=>{
  const ctx=new Context();ctx.provide('credentials',{});ctx.provide('llm',{});
  ctx.provide('settings',{writable:true,describe(){return [{ns:'llm-pi-ai',revision:1,value:{providers:{ghostmetal:{baseURL:'https://api.ghostmetal.io/v1',api:'openai-completions',models:[]}}}}];},async mutate(){throw Object.assign(Error('conflict'),{code:'SETTINGS_CONFLICT'});}});
  const controller=new plugin.CatalogController(ctx);await controller.catalog.ready;
  controller.catalog.snapshot={digest:'changed',models:normalizeCatalog({data})};await controller.sync();
  assert.equal(controller.integration,'revision_conflict');assert.equal(controller.applied,null);await controller.close();await ctx.fiber.dispose();
});
