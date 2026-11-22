import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {ToolsService} from '@deepseek-ai/dsh-tools';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import * as plugin from '../index.js';

async function fixture(t){
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-assurance-lifecycle-')));
  const ctx=new Context(),routes=[];
  t.after(async()=>{await ctx.fiber.dispose();assert(path.basename(root).startsWith('gm-assurance-lifecycle-'));await fs.rm(root,{recursive:true,force:true});});
  ctx.provide('llm',{});ctx.provide('remoteAccess',{decide:()=>({kind:'allow'})});
  ctx.provide('connection',{rpc:{intercept(prefix,matches,dispatch){routes.push({prefix,matches,dispatch});}}});
  await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);
  return {ctx,root,routes,config:{mode:'active',stateDir:root,traceDir:path.join(root,'trace')}};
}
async function status(ctx,principal={kind:'owner'}){
  return ctx.typertGateway.invoke({namespace:'gmTerraphimSettings',method:'status',args:{},
    peer:{id:'synthetic-lifecycle-owner',ctx,principal,interactions:'none',signal:new AbortController().signal}});
}

test('actual assurance plugin keeps Terraphim settings RPC mounted and disposes it with its parent',async t=>{
  const {ctx,root,routes,config}=await fixture(t);
  await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
  const route=routes.find(value=>value.prefix==='/api'),endpoint='gmTerraphimSettings/status';
  assert(route);assert.equal(route.matches(endpoint),false);
  const fiber=ctx.plugin(plugin,config);await fiber;
  assert.equal(fiber.state,2,'The loader entrypoint must reach ACTIVE');
  assert.equal(route.matches(endpoint),true,'The transport route must exist immediately after mount, without sleeps or retries');
  assert(ctx.tools.get('workspace_search_secondary'));assert(ctx.tools.get('assurance_status'));
  await assert.rejects(status(ctx,{kind:'synthetic-remote'}),/OWNER_REQUIRED/);
  const signal=new AbortController().signal;
  const reply=await route.dispatch(endpoint,{args:{}},signal,{id:'fixture-owner',ctx,principal:{kind:'owner'},interactions:'none',signal});
  assert.equal(reply.ok,true);const value=reply.value;assert.equal(value.installed,false);assert.equal(value.enabled,true);
  assert.equal(value.active,false);assert.equal(value.nativeQualified,false);
  await assert.rejects(fs.stat(path.join(root,'terraphim')),error=>error.code==='ENOENT');
  await fiber.dispose();assert.equal(ctx.get('gmTerraphimSettings'),undefined);
  assert.equal(route.matches(endpoint),false);
  await assert.rejects(status(ctx));assert.equal(ctx.tools.get('workspace_search_secondary'),undefined);
});

test('actual assurance plugin exposes a functional settings RPC when Typert arrives after it',async t=>{
  const {ctx,config}=await fixture(t),fiber=ctx.plugin(plugin,config);await fiber;
  assert.equal(fiber.state,2);assert.equal(ctx.get('gmTerraphimSettings'),undefined);
  await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
  const value=await status(ctx);assert.equal(value.installed,false);assert.equal(value.enabled,true);
  await fiber.dispose();assert.equal(ctx.get('gmTerraphimSettings'),undefined);
});

test('actual observe-mode entrypoint remains mounted without adding solver tools',async t=>{
  const {ctx,config}=await fixture(t),fiber=ctx.plugin(plugin,{...config,mode:'observe'});await fiber;
  assert.equal(fiber.state,2);assert.equal(ctx.tools.get('workspace_search_secondary'),undefined);
  assert.equal(ctx.tools.get('assurance_status'),undefined);await fiber.dispose();
});
