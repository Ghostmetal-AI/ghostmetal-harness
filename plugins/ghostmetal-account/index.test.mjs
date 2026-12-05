import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import * as plugin from './index.js';

test('native account emits only the credential reference after validated login and logout', {skip:process.platform!=='win32'},async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-account-events-'));
  const ctx=new Context(), events=[];const originalFetch=globalThis.fetch,originalKey=process.env.GHOSTMETAL_API_KEY;
  t.after(async()=>{globalThis.fetch=originalFetch;if(originalKey===undefined)delete process.env.GHOSTMETAL_API_KEY;else process.env.GHOSTMETAL_API_KEY=originalKey;
    await ctx.fiber.dispose();await fs.rm(directory,{recursive:true,force:true});});
  ctx.provide('credentials',{resolve:async()=>undefined,describe:async()=>({configured:false}),set:async()=>{},unset:async()=>{}});
  ctx.provide('remoteAccess',{decide(){return {kind:'allow'};}});
  ctx.on('credentials/reference-updated',(...args)=>events.push(args));
  await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});await ctx.plugin(plugin,{keyPath:path.join(directory,'fixture.dpapi')});
  await ctx.gmAccount.status();events.length=0;
  let requests=0;
  globalThis.fetch=async(url)=>{requests++;assert.equal(url,'https://api.ghostmetal.io/v1/account');
    return Response.json({object:'account',state:'authenticated',account_id:'synthetic-fixture'});};
  const peer={id:'account-test',ctx,principal:{kind:'fixture-remote'},interactions:'none',signal:new AbortController().signal};
  for(const method of ['status','refresh','login','logout','startBrowserLogin','pollBrowserLogin','cancelBrowserLogin']){
    await assert.rejects(ctx.typertGateway.invoke({namespace:'gmAccount',method,args:method==='login'?{args:{key:'gm1_SYNTHETIC_NOT_A_REAL_KEY'}}:method==='pollBrowserLogin'?{args:{sessionId:'s1'}}:{},peer}),/OWNER_REQUIRED/);
  }
  assert.equal(requests,0);assert.equal(events.length,0);assert.equal((await ctx.gmAccount.status()).hasKey,false);
  const owner={...peer,id:'account-owner',principal:{kind:'owner'}};
  assert.equal((await ctx.typertGateway.invoke({namespace:'gmAccount',method:'status',args:{},peer:owner})).status,'signed-out');
  await assert.rejects(ctx.gmAccount.login({key:'invalid'}),/INVALID_KEY/);assert.equal(events.length,0);assert.equal(requests,0);
  const key='gm1_SYNTHETIC_NOT_A_REAL_KEY';
  delete process.env.GHOSTMETAL_API_KEY;
  const status=await ctx.gmAccount.login({key});assert.equal(status.status,'ready');assert.equal(requests,1);
  assert.equal(process.env.GHOSTMETAL_API_KEY,undefined);
  assert.deepEqual(await ctx.credentials.resolve('GHOSTMETAL_API_KEY'),{value:key,source:'file'});
  assert.deepEqual(events,[['GHOSTMETAL_API_KEY']]);assert(!JSON.stringify(status).includes(key));
  // The restriction also applies while a real encrypted credential is configured.
  for(const method of ['status','refresh','login','logout','startBrowserLogin','pollBrowserLogin','cancelBrowserLogin']){
    await assert.rejects(ctx.typertGateway.invoke({namespace:'gmAccount',method,args:method==='login'?{args:{key:'gm1_SYNTHETIC_NOT_A_REAL_KEY'}}:method==='pollBrowserLogin'?{args:{sessionId:'s1'}}:{},peer}),/OWNER_REQUIRED/);
  }
  assert.equal(requests,1);assert.equal((await ctx.gmAccount.status()).hasKey,true);
  await ctx.gmAccount.logout();assert.deepEqual(events,[['GHOSTMETAL_API_KEY'],['GHOSTMETAL_API_KEY']]);
});
