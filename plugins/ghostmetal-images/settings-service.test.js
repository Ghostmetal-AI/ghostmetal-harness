import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {ImagePreferences} from './preferences.js';
import {registerImageSettings} from './settings-service.js';

test('real Typert SRC gateway accepts image settings signatures and named wire arguments',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'gm-image-rpc-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const ctx=new Context();
  const peer={id:'image-rpc-test',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
  ctx.provide('remoteAccess',{decide(){return {kind:'deny',reason:'test-only-owner'};}});
  try{
    await ctx.plugin(TypertRegistry);
    await ctx.plugin(TypertGatewayService,{});
    let catalogCalls=0;
    registerImageSettings(ctx,new ImagePreferences(path.join(directory,'preferences.json')),async()=>{
      catalogCalls++;return [{id:'synthetic-model'}];
    });
    const invoke=(method,args={})=>ctx.typertGateway.invoke({namespace:'gmImageSettings',method,args,peer});
    assert.equal((await invoke('status')).effectiveModel,'auto');
    assert.equal((await invoke('status',{args:{}})).effectiveModel,'auto');
    assert.equal((await invoke('set',{args:{model:'moss-image'}})).effectiveModel,'moss-image');
    assert.equal((await invoke('status')).effectiveModel,'moss-image');
    assert.deepEqual(await invoke('catalog'),{models:[{id:'synthetic-model'}]});
    assert.equal(catalogCalls,1);
    await assert.rejects(invoke('set',{model:'moss-image'}),{code:'gateway/arguments-invalid'});
  }finally{await ctx.fiber.dispose();}
});
