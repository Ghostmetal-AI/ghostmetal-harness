import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {Context} from '@deepseek-ai/cordis';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import * as plugin from './index.mjs';
import {normalizeCatalog,CATALOG_URL} from './catalog.mjs';

const data=[
  {id:'synthetic-chat',site_sort:10,site_badge:'flagship',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:8000},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['low','high','max'],default_effort:'high'},availability:{state:'available'}},
  {id:'synthetic-fast',site_sort:20,site_badge:'fast',architecture:{input_modalities:['text'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:8000},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['none','low','medium'],default_effort:'medium'},availability:{state:'available'}},
  {id:'gmh-agent',alias_of:'synthetic-chat',site_sort:15,site_badge:'flagship',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:8000},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['low','high','max'],default_effort:'high'},availability:{state:'available'}},
];
async function eventually(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Lifecycle did not settle');}

test('actual Cordis lifecycle prunes retired models, migrates retired default model, syncs default effort, and enforces owner RPC',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-plugin-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const ctx=new Context();let active=true,changes=0,modelEvents=0;
  ctx.provide('credentials',{async resolve(){return undefined;}});
  ctx.provide('remoteAccess',{decide(){return {kind:'allow'};}});
  const config={providers:{ghostmetal:{baseURL:'https://api.ghostmetal.io/v1',api:'openai-completions',reasoning:'low',models:[{id:'historical-choice',contextWindow:32000,maxTokens:4096}]}}};
  let defaultSel={provider:'ghostmetal',model:'glm-5.3-long'};
  const savedDefaults=[];
  let revision=7;
  try{
    const fiber=await ctx.plugin(plugin,{startup:false,stateDir:tmp});assert.equal(fiber.state,2);
    const controller=ctx.get('gmCatalog');await Promise.all([controller.catalog.ready,controller.roles.ready]);
    controller.catalog.snapshot={schema:1,source:CATALOG_URL,fetchedAt:Date.now(),digest:'synthetic',models:normalizeCatalog({data})};
    ctx.provide('agents',{list(){return [{status:active?'running':'idle'}];}});
    ctx.provide('llm',{});
    ctx.provide('agentDefaultModel',{
      currentSelection(){return defaultSel;},
      async saveSelection(next){defaultSel=next;savedDefaults.push(next);},
    });
    ctx.provide('settings',{writable:true,describe(){return [{ns:'llm-pi-ai',value:config,revision}];},async mutate(ns,ops,expected){
      assert.equal(ns,'llm-pi-ai');assert.equal(expected,revision);assert.deepEqual(ops[0].path,['providers','ghostmetal','models']);
      for(const op of ops){
        if(op.path.at(-1)==='models')config.providers.ghostmetal.models=op.value;
        if(op.path.at(-1)==='reasoning')config.providers.ghostmetal.reasoning=op.value;
      }
      revision++;changes++;
    }});
    ctx.on('llm/models-updated',provider=>{assert.equal(provider,'ghostmetal');modelEvents++;});
    await eventually(()=>controller.integration==='deferred_until_idle');assert.equal(changes,0);
    active=false;await controller.sync();assert.equal(changes,1);assert.equal(modelEvents,1);
    // Retired model pruned; sorted by site_sort; alias name formatted
    assert.deepEqual(config.providers.ghostmetal.models.map(m=>m.id),['synthetic-chat','gmh-agent','synthetic-fast']);
    assert.equal(config.providers.ghostmetal.models.find(m=>m.id==='gmh-agent').name,'gmh-agent → synthetic-chat');
    assert.equal(config.providers.ghostmetal.reasoning,'high');
    // Retired default model (glm-5.3-long) automatically migrated to online default + default effort
    assert.deepEqual(defaultSel,{provider:'ghostmetal',model:'synthetic-chat',reasoningEffort:'high'});
    assert.equal(controller.available('historical-choice'),false);assert.equal(controller.available('synthetic-chat'),true);
    assert.deepEqual(config.providers.ghostmetal.models.find(m=>m.id==='synthetic-chat').reasoningEfforts,{high:'high',low:'low',max:'max'});

    // Role defaults resolve dynamically online
    assert.equal(controller.resolveRole('memory').model,'synthetic-fast');
    assert.equal(controller.resolveRole('memory').reasoningEffort,'off');
    assert.equal(controller.resolveRole('nextPrompt').model,'synthetic-fast');

    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});await eventually(()=>!!ctx.get('gmModelCatalog'));
    const peer={id:'catalog-test',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
    const result=await ctx.typertGateway.invoke({namespace:'gmModelCatalog',method:'status',args:{},peer});
    assert.equal(result.integration,'applied');assert.equal(result.models.length,3);
    assert.deepEqual(result.defaultModel,{provider:'ghostmetal',model:'synthetic-chat',reasoningEffort:'high'});
    assert.equal(result.roles.resolved.memory.model,'synthetic-fast');

    await controller.sync();assert.equal(changes,1,'stable snapshots do not rewrite profile');
    assert.equal(modelEvents,1,'stable metadata does not repeatedly refresh native selectors');

    // Non-owner rejected on all methods including setRoles
    let refreshes=0;controller.catalog.refresh=async()=>{refreshes++;};
    const outsider={...peer,id:'remote-fixture',principal:{kind:'fixture-remote'}};
    for(const method of plugin.CATALOG_REMOTE_METHODS){
      const args=method==='setRoles'?{args:{roles:{subagent:{model:'gmh-agent',reasoning:'max'}}}}:{};
      await assert.rejects(ctx.typertGateway.invoke({namespace:'gmModelCatalog',method,args,peer:outsider}),/OWNER_REQUIRED/);
    }
    assert.equal(refreshes,0,'non-owner must not trigger catalog requests');

    // Owner updates role settings via setRoles RPC
    const updated=await ctx.typertGateway.invoke({
      namespace:'gmModelCatalog',
      method:'setRoles',
      args:{args:{roles:{
        chat:{model:'synthetic-fast',reasoning:'medium'},
        subagent:{model:'gmh-agent',reasoning:'max'},
        memory:{model:'synthetic-chat',reasoning:'low'},
        nextPrompt:{model:'synthetic-fast',reasoning:'off'},
      }}},
      peer,
    });
    assert.deepEqual(defaultSel,{provider:'ghostmetal',model:'synthetic-fast',reasoningEffort:'medium'});
    assert.equal(updated.roles.resolved.subagent.model,'gmh-agent');
    assert.equal(updated.roles.resolved.subagent.aliasTarget,'synthetic-chat');
    assert.equal(updated.roles.resolved.subagent.reasoningEffort,'max');
    assert.equal(updated.roles.resolved.memory.model,'synthetic-chat');
    assert.equal(updated.roles.resolved.memory.reasoningEffort,'low');

    // Subagent startup applies configured subagent model & reasoning via agent/created
    let subagentSelected=null;
    const subagent={
      session:{header:{origin:'subagent'}},
      model:{current:()=>defaultSel,select:sel=>{subagentSelected=sel;}},
    };
    await ctx.serial('agent/created',{agent:subagent,source:'startup'});
    assert.deepEqual(subagentSelected,{provider:'ghostmetal',model:'gmh-agent',reasoningEffort:'max'});

    await ctx.typertGateway.invoke({namespace:'gmModelCatalog',method:'refresh',args:{},peer});
    assert.equal(refreshes,1);refreshes=0;
    ctx.emit('credentials/reference-updated','OTHER_KEY');assert.equal(refreshes,0);
    ctx.emit('credentials/reference-updated','GHOSTMETAL_API_KEY');assert.equal(refreshes,1);
  }finally{await ctx.fiber.dispose();}
});

test('request/context model switch refreshes catalog metadata when signed in or allowed',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-switch-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const ctx=new Context();
  ctx.provide('credentials',{async resolve(){return {value:'synthetic-test-credential'};}});
  try{
    const fiber=await ctx.plugin(plugin,{startup:false,stateDir:tmp,modelSwitchRefreshMinMs:0});
    assert.equal(fiber.state,2);
    const controller=ctx.get('gmCatalog');
    await controller.ready();
    let refreshes=0;
    controller.catalog.refresh=async()=>{refreshes++;};
    controller.remoteDefaults.refresh=async()=>{};
    ctx.emit('session/event',{}, {type:'request/context',data:{provider:'ghostmetal',model:'deepseek-4.1'}});
    await eventually(()=>refreshes===1);
    ctx.emit('session/event',{}, {type:'request/context',data:{provider:'other',model:'something'}});
    await new Promise(r=>setTimeout(r,20));
    assert.equal(refreshes,1);
  }finally{await ctx.fiber.dispose();}
});

test('revision conflicts leave native state unchanged and advertise pending integration',async()=>{
  const ctx=new Context();ctx.provide('credentials',{});ctx.provide('llm',{});
  ctx.provide('settings',{writable:true,describe(){return [{ns:'llm-pi-ai',revision:1,value:{providers:{ghostmetal:{baseURL:'https://api.ghostmetal.io/v1',api:'openai-completions',models:[]}}}}];},async mutate(){throw Object.assign(Error('conflict'),{code:'SETTINGS_CONFLICT'});}});
  const controller=new plugin.CatalogController(ctx);await Promise.all([controller.catalog.ready,controller.roles.ready]);
  controller.catalog.snapshot={digest:'changed',models:normalizeCatalog({data})};await controller.sync();
  assert.equal(controller.integration,'revision_conflict');assert.equal(controller.applied,null);await controller.close();await ctx.fiber.dispose();
});

test('catalog client renders role model & reasoning settings, alias targets, and saves via setRoles RPC',async()=>{
  let loaded;
  const registrations=[];
  const rpcCalls=[];
  const statusVal={
    ready:true,stale:false,integration:'applied',error:null,
    models:normalizeCatalog({data}),
    configuredModels:[],
    defaultModel:{provider:'ghostmetal',model:'synthetic-chat',reasoningEffort:'high'},
    roles:{
      preferences:{
        chat:{model:'auto',reasoning:'default'},
        subagent:{model:'gmh-agent',reasoning:'max'},
        memory:{model:'auto',reasoning:'off'},
        nextPrompt:{model:'auto',reasoning:'off'},
      },
      resolved:{
        chat:{model:'synthetic-chat',reasoningEffort:'high',aliasTarget:null},
        subagent:{model:'gmh-agent',reasoningEffort:'max',aliasTarget:'synthetic-chat'},
        memory:{model:'synthetic-fast',reasoningEffort:undefined,aliasTarget:null},
        nextPrompt:{model:'synthetic-fast',reasoningEffort:undefined,aliasTarget:null},
      },
    },
  };
  let stateIdx=0;
  const states=[statusVal,statusVal.roles.preferences,true,false,false,'',''];
  const React={
    createElement:(type,props,...children)=>({type,props:props??{},children}),
    useState:init=>[stateIdx<states.length?states[stateIdx++]:(typeof init==='function'?init():init),()=>{}],
    useRef:init=>({current:init}),
    useEffect:()=>{},
    useSyncExternalStore:(_sub,get)=>get(),
  };
  const source=await fs.readFile(new URL('./client.js',import.meta.url),'utf8');
  vm.runInNewContext(source,{
    window:{__ModuleLoader__:{load:v=>{loaded=v;}}},
    document:{documentElement:{lang:'ru'}},
  });
  loaded.factory(()=>React).apply({
    slots:{inject:(_n,fn)=>fn(),register:(options,component)=>registrations.push({options,component})},
    connection:{rpc:{call:async(...args)=>{rpcCalls.push(args);return {ok:true,value:statusVal};}}},
  });
  const entry=registrations.find(r=>r.options.name==='settings.models.footer');
  assert.ok(entry);
  const tree=entry.component();
  const collectText=node=>{
    if(node==null||typeof node==='boolean')return '';
    if(typeof node==='string'||typeof node==='number')return String(node);
    if(Array.isArray(node))return node.map(collectText).join(' ');
    return collectText(node.children??[]);
  };
  const findByProp=(node,key,val)=>{
    if(!node||typeof node!=='object')return null;
    if(node.props?.[key]===val)return node;
    for(const child of (node.children??[]).flat()){
      const hit=findByProp(child,key,val);
      if(hit)return hit;
    }
    return null;
  };
  const text=collectText(tree);
  assert.match(text,/Модели и рассуждение по ролям/);
  assert.match(text,/Агенты и субагенты/);
  assert.match(text,/Сжатие контекста/);
  assert.match(text,/gmh-agent.*→ synthetic-chat/);

  const saveBtn=findByProp(tree,'data-gm-save-roles',true);
  assert.ok(saveBtn);
  await saveBtn.props.onClick();
  assert.equal(rpcCalls.length,1);
  assert.equal(rpcCalls[0][1],'gmModelCatalog/setRoles');
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls[0][2])),{args:{args:{roles:statusVal.roles.preferences}}});
});

test('compaction role resolves options with lifted/clamped maxTokens and reasoning off, and /compact reports explicit length/overflow diagnostics',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gm-catalog-compaction-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const ctx=new Context();
  t.after(()=>ctx.fiber.dispose());
  ctx.provide('credentials',{async resolve(){return undefined;}});
  const models=[
    {id:'deepseek-4.1',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_window:1048576,top_provider:{max_completion_tokens:8192},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['none','low','medium','high'],default_effort:'medium'},availability:{state:'available'}},
    {id:'glm-5.3',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_window:1048576,top_provider:{max_completion_tokens:65536},supported_parameters:['tools','reasoning_effort'],reasoning:{supported_efforts:['none','low','medium','high'],default_effort:'medium'},availability:{state:'available'}},
  ];
  const controller=new plugin.CatalogController(ctx,{stateDir:tmp});
  await controller.ready();
  controller.catalog.snapshot={schema:1,source:CATALOG_URL,fetchedAt:Date.now(),digest:'cmp',models:normalizeCatalog({data:models})};
  controller.applied=controller.catalog.snapshot;

  // Default compaction role inherits active model, disables reasoning, lifts legacy 1024 and clamps to max_completion_tokens (8192)
  const opts={provider:'ghostmetal',model:'deepseek-4.1',purpose:'compaction',maxTokens:1024};
  plugin.resolveCompactionCallOptions(controller,opts);
  assert.equal(opts.model,'deepseek-4.1');
  assert.equal(opts.maxTokens,8192);
  assert.equal(opts.reasoningEffort,'off');

  // Explicit compaction model override routes to selected model and lifts 1024 -> 16384
  await controller.roles.update({compaction:{model:'glm-5.3',reasoning:'off'}});
  const overrideOpts={provider:'ghostmetal',model:'deepseek-4.1',purpose:'compaction',maxTokens:1024};
  plugin.resolveCompactionCallOptions(controller,overrideOpts);
  assert.equal(overrideOpts.model,'glm-5.3');
  assert.equal(overrideOpts.maxTokens,16384);
  assert.equal(overrideOpts.reasoningEffort,'off');

  // /compact diagnostics surface MAX_TOKENS (finish_reason: length) and CONTEXT_WINDOW_EXCEEDED
  let nextCause=null;
  const mockCompaction={
    async compactNow(_agent,_signal,_cmdId){
      const err=new Error('manual compaction could not produce a smaller summary',{cause:nextCause});
      err.code='summary';
      throw err;
    },
  };
  const baseCommandEntry={
    definition:{
      name:'compact',
      handler:async invocation=>{
        try{await mockCompaction.compactNow(invocation.agent,invocation.signal,invocation.commandId);return {kind:'success',text:'ok'};}
        catch{return {kind:'error',text:'Compaction could not produce a useful summary. The attempt is recorded in the session log.'};}
      },
    },
  };
  const mockCommands={view:()=>new Map([['compact',baseCommandEntry]])};
  const diagCtx={get:name=>name==='compaction'?mockCompaction:name==='commands'?mockCommands:undefined};
  const undo=plugin.installCompactionDiagnostics(diagCtx);
  t.after(undo);

  nextCause=Object.assign(new Error('summarization truncated at the token cap (incomplete checkpoint)'),{code:'MAX_TOKENS'});
  const lenRes=await mockCommands.view({}).get('compact').definition.handler({agent:{},signal:new AbortController().signal,commandId:'cmd-1'});
  assert.equal(lenRes.kind,'error');
  assert.match(lenRes.text,/max_tokens.*finish_reason:\s*length/i);

  nextCause=Object.assign(new Error('context_length_exceeded'),{code:'CONTEXT_WINDOW_EXCEEDED'});
  const ctxRes=await mockCommands.view({}).get('compact').definition.handler({agent:{},signal:new AbortController().signal,commandId:'cmd-2'});
  assert.equal(ctxRes.kind,'error');
  assert.match(ctxRes.text,/context_length_exceeded/i);
  await controller.close();
});
