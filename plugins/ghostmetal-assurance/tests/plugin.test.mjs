import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { apply } from '../index.js';
import { createRedactor, TraceRecorder } from '../trace.mjs';

const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
async function fixture(t,mode='observe',team=true) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-assurance-plugin-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-assurance-plugin-'));await fs.rm(root,{recursive:true,force:true});});
  const workspace=path.join(root,'workspace');await fs.mkdir(workspace);
  const tools=new Map(), hooks=new Map(), sections=[], errors=[], effects=[];
  const agent={id:'worker-id',session:{id:'session-id',header:{cwd:workspace}}};
  const board={id:'task-1',revision:1,status:'in_progress',ownerName:'worker-name'};
  const service={membership(caller){assert.equal(caller,agent);return{id:'team-1',name:'worker-name',role:'teammate'};},getTask(caller,id){assert.equal(caller,agent);assert.equal(id,'task-1');return {...board};}};
  const ctx={tools:{register(tool){tools.set(tool.name,tool);}},systemPrompt:{section(value){sections.push(value);}},
    on(name,fn){hooks.set(name,fn);},get(name){return name==='agentTeams' && team ? service : undefined;},
    logger:{error(msg){errors.push(msg);}},effect(fn){effects.push(fn);}};
  const config={mode,stateDir:path.join(root,'state'),traceDir:path.join(root,'trace'),evidenceRoot:path.join(root,'evidence'),validationRoot:path.join(root,'validation')};
  const api=apply(ctx,config);
  const call=async(name,args={})=>JSON.parse((await tools.get(name).execute(args,{agent,signal:new AbortController().signal})).text);
  return{root,workspace,tools,hooks,sections,errors,effects,api,config,agent,board,call};
}

test('observe mode changes neither tool registry nor system prompt and yields identical chunks',async t=>{
  const f=await fixture(t);
  assert.equal(f.tools.size,0);assert.equal(f.sections.length,0);
  assert.equal(f.tools.has('workspace_search_secondary'),false);
  const chunks=[{type:'block-start',index:0,blockType:'text'},{type:'text-delta',index:0,text:'Ответ'},
    {type:'block-end',index:0,block:{type:'text',text:'Ответ'}},{type:'usage',usage:{inputTokens:2,outputTokens:1}},{type:'finish',reason:{kind:'stop'}}];
  const options={provider:'ghostmetal',model:'fixture-model',sessionId:'session-id',system:'system text',messages:[{role:'user',source:{kind:'user'},content:[{type:'text',text:'Задание'}]}]};
  const original=JSON.stringify(options);
  const received=[];for await(const c of f.hooks.get('llm/stream')(options,()=>({async *[Symbol.asyncIterator](){yield*chunks;}})))received.push(c);
  assert.equal(JSON.stringify(options),original);assert.equal(received.length,chunks.length);
  received.forEach((c,i)=>assert.equal(c,chunks[i]));
  const requestDirs=await fs.readdir(path.join(f.api.trace.instanceDir,'requests'));
  const dir=path.join(f.api.trace.instanceDir,'requests',requestDirs[0]);
  assert.equal(await fs.readFile(path.join(dir,'response.txt'),'utf8'),'Ответ');
  assert.equal(await fs.readFile(path.join(dir,'mission.txt'),'utf8'),'Задание');
  const meta=JSON.parse(await fs.readFile(path.join(dir,'meta.json'),'utf8'));
  assert.equal(meta.status,'completed');assert.equal(meta.outputTruncated,false);assert.equal(meta.responseSha256,hash('Ответ'));
});

test('trace removes actual environment secrets and private reasoning while retaining full visible text',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-assurance-plugin-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-assurance-plugin-'));await fs.rm(root,{recursive:true,force:true});});
  const trace=new TraceRecorder({root,environment:{GHOSTMETAL_API_KEY:'fixture-secret-value'}});
  const options={model:'model',system:'Authorization: Bearer fixture-secret-value',messages:[{role:'user',content:[{type:'text',text:'keep visible'},{type:'reasoning',text:'private reasoning'}]}],apiKey:'fixture-secret-value'};
  const request=trace.startRequest(options);
  trace.chunk(request,{type:'reasoning-delta',index:1,text:'private thought'});
  trace.chunk(request,{type:'text-delta',index:0,text:'Full '.repeat(10000)+'fixture-secret-value'});
  trace.chunk(request,{type:'block-end',index:1,block:{type:'reasoning',text:'private thought'}});
  trace.chunk(request,{type:'finish',reason:{kind:'max-tokens'}});
  trace.finishRequest(request);
  const files=await Promise.all((await fs.readdir(request.dir)).map(name=>fs.readFile(path.join(request.dir,name),'utf8')));
  const all=files.join('\n');assert.ok(!all.includes('fixture-secret-value'));assert.ok(!all.includes('private thought'));assert.ok(!all.includes('private reasoning'));
  const meta=JSON.parse(await fs.readFile(path.join(request.dir,'meta.json'),'utf8'));
  assert.equal(meta.outputTruncated,true);assert.equal(meta.traceTruncated,false);
  assert.ok((await fs.readFile(path.join(request.dir,'response.txt'),'utf8')).length>50000);
});

test('tool trace retains gate/outcome and hash chained append-only event order',async t=>{
  const f=await fixture(t);
  const exec=Object.freeze({callId:'call-1',rootCallId:'call-1',name:'test-tool',arguments:{api_key:'some-secret',value:42},agent:f.agent});
  const gate=Object.freeze({kind:'block',reason:'test'});
  assert.equal(await f.hooks.get('tools/pre-execute')(exec,async()=>gate),gate);
  f.hooks.get('tools/result')(exec,Object.freeze({isError:true,content:[{type:'text',text:'blocked'}]}));
  const rows=(await fs.readFile(path.join(f.api.trace.instanceDir,'events.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(r=>r.type),['trace_started','tool_requested','tool_gate','tool_result']);
  let previous=null;for(const row of rows){const {hash:actual,...payload}=row;assert.equal(payload.previousHash,previous);assert.equal(hash(JSON.stringify(payload)),actual);previous=actual;}
  assert.equal(rows[1].payload.arguments.api_key,'[REDACTED]');
});

test('strict trace startup failure is surfaced rather than silently continuing',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-assurance-plugin-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-assurance-plugin-'));await fs.rm(root,{recursive:true,force:true});});
  const file=path.join(root,'not-directory');await fs.writeFile(file,'x');
  assert.throws(()=>new TraceRecorder({root:file}),e=>e.code==='TRACE_UNAVAILABLE');
  const nonstrict=new TraceRecorder({root:file,strict:false});assert.equal(nonstrict.status().degraded,true);
});

test('active tools use actual native Team owner and revision, with no duplicate task board',async t=>{
  const f=await fixture(t,'active');
  assert.ok(f.tools.has('artifact_bind'));assert.ok(f.sections.length===1);
  assert.equal(f.tools.has('workspace_search_secondary'),true);
  const health=await f.call('assurance_status');
  assert.deepEqual(health.team,{id:'team-1',name:'worker-name',role:'teammate'});
  assert.deepEqual(health.lessons,{total:0,candidate:0,validated:0,deprecated:0,byDomain:{},byKind:{INV:0,DOM:0,unclassified:0}});
  assert.equal(await fs.stat(path.join(f.config.stateDir,'lessons','events')).catch(()=>null),null);
  assert.match(f.sections[0].text,/gvs5h-hard-task/);
  assert.match(f.sections[0].text,/deliverable-select/);
  for(const name of f.tools.keys()) assert.ok(!/promot|validat|reassign|create_task/.test(name));
  await fs.writeFile(path.join(f.workspace,'artifact.txt'),'base');
  const task={teamId:'team-1',taskId:'task-1',revision:1};
  const artifact=await f.call('artifact_bind',{task,relativePath:'artifact.txt',expectedHash:hash('base')});
  const candidate=await f.call('artifact_stage',{task,artifactId:artifact.id,expectedBaseHash:hash('base'),content:'candidate'});
  assert.equal(await fs.readFile(path.join(f.workspace,'artifact.txt'),'utf8'),'base');
  await f.call('artifact_publish',{task,artifactId:artifact.id,candidateHash:candidate.candidateHash,expectedBaseHash:hash('base')});
  assert.equal(await fs.readFile(path.join(f.workspace,'artifact.txt'),'utf8'),'candidate');assert.equal(f.board.status,'in_progress');
  f.board.revision=2;
  await assert.rejects(f.call('artifact_handoff',{task,artifactId:artifact.id,summary:'done'}),e=>e.code==='TASK_STALE');
  await assert.rejects(f.call('artifact_bind',{task:{...task,teamId:'other'},relativePath:'new.txt',expectedHash:null}),e=>e.code==='TEAM_MISMATCH');
});

test('missing Team service cannot authorize synthetic writes',async t=>{
  const f=await fixture(t,'active',false);
  const status=await f.call('artifact_status');assert.equal(status.available,false);
  const health=await f.call('assurance_status');assert.equal(health.team,null);assert.equal(health.teamError.code,'TEAM_UNAVAILABLE');
  await assert.rejects(f.call('artifact_bind',{task:{teamId:'team-1',taskId:'task-1',revision:1},relativePath:'artifact.txt',expectedHash:null}),e=>e.code==='TEAM_UNAVAILABLE');
  assert.equal(await fs.stat(path.join(f.workspace,'artifact.txt')).catch(()=>null),null);
});

test('ownerName mismatch is not replaced by a caller-provided owner',async t=>{
  const f=await fixture(t,'active');f.board.ownerName='different-worker';
  await assert.rejects(f.call('artifact_bind',{task:{teamId:'team-1',taskId:'task-1',revision:1},relativePath:'artifact.txt',expectedHash:null}),e=>e.code==='TASK_STALE');
  await assert.rejects(f.call('artifact_bind',{task:{teamId:'team-1',taskId:'task-1',revision:1},owner:'different-worker',relativePath:'artifact.txt',expectedHash:null}),e=>e.code==='INVALID_ARGS');
});

test('rc.5 subagents tree resolves Team identity and enforces authoritative ownerId',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-assurance-subagents-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));await fs.rm(root,{recursive:true,force:true});});
  const workspace=path.join(root,'workspace');await fs.mkdir(workspace);
  await fs.writeFile(path.join(workspace,'artifact.txt'),'base');
  const tools=new Map();
  const lead={id:'root-session-id',session:{id:'root-session-id',header:{cwd:workspace}}};
  const worker={id:'worker-session-id',session:{id:'worker-session-id',header:{cwd:workspace}}};
  const board={id:'task-1',revision:1,status:'in_progress',ownerId:'worker-session-id',ownerName:'worker-1'};
  const agentTeams={getTask(caller,id){assert.equal(id,'task-1');return {...board};}};
  const subagents={
    rootOf(caller){return caller===lead||caller===worker?lead:null;},
    namesOf(caller){return caller===lead?{self:'lead'}:{self:'worker-1'};},
  };
  const ctx={tools:{register(tool){tools.set(tool.name,tool);}},systemPrompt:{section(){}},on(){},
    get(name){if(name==='agentTeams')return agentTeams;if(name==='subagents')return subagents;return undefined;},
    logger:{error(){}},effect(){}};
  apply(ctx,{mode:'active',stateDir:path.join(root,'state'),traceDir:path.join(root,'trace'),evidenceRoot:path.join(root,'evidence'),validationRoot:path.join(root,'validation')});
  const call=(agent,name,args={})=>tools.get(name).execute(args,{agent,signal:new AbortController().signal}).then(r=>JSON.parse(r.text));

  assert.deepEqual((await call(lead,'assurance_status')).team,{id:'root-session-id',name:'lead',role:'lead'});
  assert.deepEqual((await call(worker,'assurance_status')).team,{id:'root-session-id',name:'worker-1',role:'teammate'});
  const task={teamId:'root-session-id',taskId:'task-1',revision:1};
  const bound=await call(worker,'artifact_bind',{task,relativePath:'artifact.txt',expectedHash:hash('base')});
  assert.ok(bound.id);
  // Even if ownerName matches, mismatched authoritative ownerId must reject
  board.ownerId='other-session-id';
  await assert.rejects(call(worker,'artifact_stage',{task,artifactId:bound.id,expectedBaseHash:hash('base'),content:'x'}),e=>e.code==='TASK_STALE');
});

test('system prompt fallback extracts role=system messages and records provenance',async t=>{
  const f=await fixture(t);
  const options={model:'fixture',messages:[{role:'system',content:[{type:'text',text:'System part A'}]},{role:'system',content:'System part B'},{role:'user',content:[{type:'text',text:'Task'}]}]};
  for await(const chunk of f.hooks.get('llm/stream')(options,()=>({async *[Symbol.asyncIterator](){yield {type:'finish',reason:{kind:'stop'}};}}))){}
  const id=(await fs.readdir(path.join(f.api.trace.instanceDir,'requests')))[0];
  const dir=path.join(f.api.trace.instanceDir,'requests',id);
  assert.equal(await fs.readFile(path.join(dir,'system.txt'),'utf8'),'System part A\n\nSystem part B');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'meta.json'),'utf8')).systemSource,'messages.system');
});

test('all published schemas pass the installed DSH parser; bounds are still enforced',async t=>{
  const f=await fixture(t,'active');
  const runtime=process.env.DSH_TOOLS_MODULE?pathToFileURL(path.resolve(process.env.DSH_TOOLS_MODULE)).href:import.meta.resolve('@deepseek-ai/dsh-tools');
  const {assertSupportedJsonSchema}=await import(runtime);
  for(const tool of f.tools.values()){
    assert.doesNotThrow(()=>assertSupportedJsonSchema(tool.parameters),tool.name+' inputs');
    assert.doesNotThrow(()=>assertSupportedJsonSchema(tool.output.schema),tool.name+' outputs');
  }
  await assert.rejects(f.call('lessons_search',{domain:'science',query:'x',limit:100}),e=>e.code==='INVALID_ARGS');
  await assert.rejects(f.call('lessons_search',{domain:'science',query:'x',kind:'OTHER'}),e=>e.code==='INVALID_ARGS');
  await assert.rejects(f.call('lessons_propose',{domain:'code',roundId:'r1',kind:'OTHER',cue:'c',lesson:'l',component:'x',evidence:[{runId:'r',taskKey:'k',role:'check',relativePath:'a.txt',sha256:hash('a')}]}),e=>e.code==='INVALID_ARGS');
  const proposed=await f.call('lessons_propose',{domain:'code',roundId:'r1',kind:'INV',cue:'build check',lesson:'Run unit tests before claiming done.',component:'tests',evidence:[{runId:'r',taskKey:'k',role:'check',relativePath:'a.txt',sha256:hash('a')}]});
  assert.equal(proposed.kind,'INV');assert.equal(proposed.status,'candidate');
  const afterPropose=await f.call('assurance_status');
  assert.equal(afterPropose.lessons.candidate,1);assert.equal(afterPropose.lessons.byKind.INV,1);
  await assert.rejects(f.call('artifact_bind',{task:{teamId:'team-1',taskId:'task-1',revision:1},relativePath:'file',expectedHash:'bad'}),e=>e.code==='INVALID_ARGS');
});

test('redactor marks explicit truncation and drops private reasoning blocks',()=>{
  const redactor=createRedactor({environment:{OPENROUTER_API_KEY:'secret-to-remove'},maxContentChars:10});
  const value=redactor.clean({visible:'123456789012345',reasoning_content:'private',content:[{type:'reasoning',text:'private'},{type:'text',text:'ok'}]});
  assert.ok(value.visible.includes('[TRACE_TRUNCATED]'));assert.equal(value.reasoning_content,undefined);assert.equal(value.content.length,1);assert.equal(redactor.wasTruncated(),true);
});
