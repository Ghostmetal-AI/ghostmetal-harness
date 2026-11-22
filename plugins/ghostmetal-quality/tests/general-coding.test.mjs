import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {ToolsService} from '@deepseek-ai/dsh-tools';
import {ToolExecutionPipeline} from '@deepseek-ai/dsh-tools/pipeline';
import * as quality from '../index.js';

test('general coding shell remains usable without Office runtime while artifact readiness stays unverified',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-coding-qa-')),ctx=new Context();
  t.after(async()=>{await ctx.fiber.dispose();await fs.rm(root,{recursive:true,force:true});});
  let environment;
  ctx.provide('shellEnv',{register(value){environment=value;}});
  await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);
  await ctx.plugin(quality,{stateDir:root,configureShell:false,forbidRuntimeInstalls:false,preflightOnBoot:false,
    runtime:{python:path.join(root,'missing-python'),preflight:path.join(root,'missing-preflight.py')}});
  assert.deepEqual(environment.resolve(),{});
  let calls=0;
  ctx.tools.register({name:'bash',description:'Synthetic code command.',parameters:{type:'object',properties:{command:{type:'string'}},required:['command'],additionalProperties:false},
    output:{schema:{type:'object',properties:{exitCode:{type:'integer'}},required:['exitCode'],additionalProperties:false},render:()=>[{type:'text',text:'ok'}]},
    execute:async args=>{assert.equal(args.command,'node --version');calls++;return{exitCode:0};}});
  const pipe=new ToolExecutionPipeline(ctx),prepared=await pipe.prepare({name:'bash',arguments:{command:'node --version'},agent:{id:'synthetic-agent',ctx,session:{id:'synthetic-session',header:{cwd:root},seq:0,eventAt:()=>undefined}},callId:'code-call',signal:new AbortController().signal});
  assert.equal(prepared.kind,'dispatch',JSON.stringify(prepared.result));const result=await pipe.complete(prepared.exec,await pipe.dispatch(prepared.exec));assert.equal(result.isError,false);assert.equal(calls,1);
  const log=await fs.readFile(path.join(root,'events.jsonl'),'utf8');assert(!log.includes('"status":"passed"'));assert(!log.includes('configured_shell'));
});
