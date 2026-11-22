import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Context} from '@deepseek-ai/cordis';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {ToolsService} from '@deepseek-ai/dsh-tools';
import {ToolExecutionPipeline} from '@deepseek-ai/dsh-tools/pipeline';
import {loadRoles,checkedRole,rolePrompt,sha256} from '../roles.mjs';
import * as plugin from '../index.mjs';

test('all 33 shipped role hashes are checked and only descriptive metadata is listed',async()=>{
  const roles=await loadRoles();assert.equal(roles.length,33);assert.equal(new Set(roles.map(x=>x.id)).size,33);
  const role=roles.find(x=>x.id==='harness-optimizer');assert(role.body.includes('read-only'));
  const prompt=rolePrompt(role,'Review the public fixture only.');assert(prompt.includes(role.sha256));assert(!prompt.includes('allowedTools:'));
  assert.throws(()=>rolePrompt(role,'x'.repeat(12001)),/TASK_INVALID/);
});

test('role loader refuses traversal, changed bytes, duplicate IDs and linked payloads',async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-specialists-')));
  t.after(async()=>{assert.equal(await fs.realpath(root),root);assert(path.basename(root).startsWith('gm-specialists-'));await fs.rm(root,{recursive:true,force:true});});
  await fs.mkdir(path.join(root,'skills'));await fs.mkdir(path.join(root,'agents'));
  const bytes=Buffer.from('---\nname: reviewer\ndescription: Fixture review\nallowedTools:\n  - shell\n---\nPublic synthetic role.\n');
  const file=path.join(root,'agents/reviewer.md'),manifest=path.join(root,'skills/PORTABLE-PACK.json');
  const row={name:'reviewer',path:'agents/reviewer.md',sha256:sha256(bytes)};
  const write=rows=>fs.writeFile(manifest,JSON.stringify({schema:1,personas:rows}));
  await fs.writeFile(file,bytes);await write([row]);const[role]=await loadRoles(root);
  await fs.writeFile(file,'modified');await assert.rejects(checkedRole(role,root),/HASH_MISMATCH/);await assert.rejects(loadRoles(root),/HASH_MISMATCH/);
  await fs.writeFile(file,bytes);await write([{...row,path:'../private.md'}]);await assert.rejects(loadRoles(root),/MANIFEST_INVALID/);
  await write([row,row]);await assert.rejects(loadRoles(root),/MANIFEST_INVALID/);
  await write([row]);await fs.rename(path.join(root,'agents'),path.join(root,'payload'));
  await fs.symlink(path.join(root,'payload'),path.join(root,'agents'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(loadRoles(root),/SYMLINK_REFUSED/);
});

async function fixture(t){
  const ctx=new Context();t.after(()=>ctx.fiber.dispose());
  const lead={id:'synthetic-lead'},teammate={id:'synthetic-child'},calls=[];
  ctx.provide('agentTeams',{membership(agent){if(agent===lead)return{role:'lead'};if(agent===teammate)return{role:'teammate'};throw Error('TEAM_MEMBERSHIP_REQUIRED');}});
  await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);
  const disposeNative=ctx.tools.register({name:'spawn_teammate',description:'Synthetic native boundary, never runs a model.',parameters:{},
    output:{schema:{type:'object',additionalProperties:true},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
    async execute(args,exec){calls.push({args,exec});return{member:{id:'synthetic-child',target:args.name,role:'teammate',status:'inactive'}};}});
  await ctx.plugin(plugin);const pipeline=new ToolExecutionPipeline(ctx);
  const invoke=async(args,{agent=lead,toolSet}={})=>{
    const prepared=await pipeline.prepare({name:'spawn_specialist',arguments:args,agent,toolSet,callId:'outer',signal:new AbortController().signal});
    return pipeline.complete(prepared.exec,prepared.kind==='dispatch'?await pipeline.dispatch(prepared.exec):prepared);
  };
  return{ctx,lead,teammate,calls,invoke,disposeNative};
}

test('specialist delegates through actual native pipeline with role receipt and original policy',async t=>{
  const f=await fixture(t),seen=[];f.ctx.on('tools/pre-execute',async(exec,next)=>{seen.push(exec.name);return next();});
  const result=await f.invoke({role:'code-reviewer',name:'reviewer',task:'Inspect public fixture.'});
  assert.equal(result.isError,false);const value=JSON.parse(result.value.text);
  assert.equal(value.role.id,'code-reviewer');assert.equal(value.member.target,'reviewer');assert.equal(value.context,'fresh');assert.equal(value.guidanceOnly,true);
  assert.deepEqual(seen,['spawn_specialist','spawn_teammate']);assert.equal(f.calls.length,1);
  assert(f.calls[0].args.prompt.includes(value.role.sha256));assert(f.calls[0].args.prompt.includes('Inspect public fixture.'));
  assert.equal(f.calls[0].exec.rootCallId,'outer');assert.equal(typeof f.calls[0].exec.parent,'symbol');
  assert.deepEqual(Object.keys(f.calls[0].args).sort(),['context','description','name','prompt']);
  const roles=JSON.parse((await f.ctx.tools.get('specialist_roles').execute()).text);assert.equal(roles.roles.length,33);assert(!roles.roles.some(x=>'body'in x));
});

test('native denial and non-lead cannot be bypassed through specialist wrapper',async t=>{
  const f=await fixture(t),args={role:'code-reviewer',name:'reviewer',task:'Public fixture.'};
  const remove=f.ctx.tools.guard(exec=>exec.name==='spawn_teammate'?'TEST_NATIVE_DENIED':undefined);
  const denied=await f.invoke(args);assert.equal(denied.isError,true);assert.match(JSON.stringify(denied),/TEST_NATIVE_DENIED/);assert.equal(f.calls.length,0);remove();
  assert.equal((await f.invoke(args,{agent:f.teammate})).isError,true);assert.equal(f.calls.length,0);
  const excluded={view:()=>new Map([['spawn_specialist',f.ctx.tools.get('spawn_specialist')]])};
  assert.equal((await f.invoke(args,{toolSet:excluded})).isError,true);assert.equal(f.calls.length,0);
  f.disposeNative();assert.equal((await f.invoke(args)).isError,true);assert.equal(f.calls.length,0);
});

test('invalid role, task or extra model/policy fields fail before native dispatch',async t=>{
  const f=await fixture(t),base={role:'code-reviewer',name:'reviewer',task:'Public fixture.'};
  for(const args of [{...base,role:'../secret'},{...base,task:''},{...base,model:'other'},{...base,context:'private'},{...base,name:'../reviewer'}]){
    assert.equal((await f.invoke(args)).isError,true);
  }
  assert.equal(f.calls.length,0);
});

async function unifiedFixture(t){
  const ctx=new Context();t.after(()=>ctx.fiber.dispose());
  const root={id:'root-agent'},child={id:'child-agent'},calls=[];
  ctx.provide('agentTeams',{getTask(){return null;}});
  ctx.provide('subagents',{rootOf(agent){return agent===root||agent===child?root:null;}});
  await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);
  for(const toolName of ['subagent','subagent_fork']){
    ctx.tools.register({name:toolName,description:'Synthetic rc.5 subagent boundary.',parameters:{},
      output:{schema:{type:'object',additionalProperties:true},render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
      async execute(args,exec){calls.push({toolName,args,exec});return{kind:'activation',name:args.name};}});
  }
  await ctx.plugin(plugin);const pipeline=new ToolExecutionPipeline(ctx);
  const invoke=async(args,{agent=root,toolSet}={})=>{
    const prepared=await pipeline.prepare({name:'spawn_specialist',arguments:args,agent,toolSet,callId:'outer',signal:new AbortController().signal});
    return pipeline.complete(prepared.exec,prepared.kind==='dispatch'?await pipeline.dispatch(prepared.exec):prepared);
  };
  return{ctx,root,child,calls,invoke};
}

test('rc.5 unified subagents delegates fresh/fork via subagent/subagent_fork and enforces lead and name limits',async t=>{
  const f=await unifiedFixture(t);
  const fresh=await f.invoke({role:'code-reviewer',name:'reviewer-1',task:'Inspect rc.5 fixture.'});
  assert.equal(fresh.isError,false);
  const freshVal=JSON.parse(fresh.value.text);
  assert.equal(freshVal.member.name,'reviewer-1');assert.equal(freshVal.member.target,'reviewer-1');assert.equal(freshVal.context,'fresh');
  assert.equal(f.calls[0].toolName,'subagent');
  assert.deepEqual(Object.keys(f.calls[0].args).sort(),['description','name','prompt']);

  const forked=await f.invoke({role:'architect',name:'arch-1',task:'Forked design review.',context:'fork'});
  assert.equal(forked.isError,false);
  assert.equal(JSON.parse(forked.value.text).context,'fork');
  assert.equal(f.calls[1].toolName,'subagent_fork');

  // Non-root child agent cannot delegate as Lead
  assert.equal((await f.invoke({role:'code-reviewer',name:'sub',task:'Blocked.'},{agent:f.child})).isError,true);
  // Reserved name 'lead' and names > 32 chars are rejected before dispatch
  assert.equal((await f.invoke({role:'code-reviewer',name:'lead',task:'Blocked.'})).isError,true);
  assert.equal((await f.invoke({role:'code-reviewer',name:'a'+'b'.repeat(32),task:'Blocked.'})).isError,true);
  // Native tool guard on subagent cannot be bypassed
  const remove=f.ctx.tools.guard(exec=>exec.name==='subagent'?'SUBAGENT_GUARD_DENIED':undefined);
  const denied=await f.invoke({role:'code-reviewer',name:'reviewer-2',task:'Blocked.'});
  assert.equal(denied.isError,true);assert.match(JSON.stringify(denied),/SUBAGENT_GUARD_DENIED/);remove();
  assert.equal(f.calls.length,2);
});
