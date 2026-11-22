import test from 'node:test';
import assert from 'node:assert/strict';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {TerraphimSettings, TERRAPHIM_REMOTE_METHODS} from '../terraphim/settings-service.js';

test('native permissive gateway still denies every Terraphim setup RPC to non-owners',async()=>{
  const ctx=new Context(),calls=[];
  ctx.provide('remoteAccess',{decide:()=>({kind:'allow'})});
  const core=Object.fromEntries(TERRAPHIM_REMOTE_METHODS.map(method=>[method,async args=>{calls.push({method,args});return{method,args};}]));
  try{
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    await ctx.plugin({inject:['typert'],apply(child){new TerraphimSettings(child,core);}});
    const peer={id:'synthetic-owner',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
    for(const method of TERRAPHIM_REMOTE_METHODS){await assert.rejects(ctx.typertGateway.invoke({namespace:'gmTerraphimSettings',method,args:method==='configure'?{args:{enabled:false}}:{},peer:{...peer,principal:{kind:'synthetic-remote'}}}),/OWNER_REQUIRED/);}
    assert.equal(calls.length,0);
    for(const method of TERRAPHIM_REMOTE_METHODS)await ctx.typertGateway.invoke({namespace:'gmTerraphimSettings',method,args:method==='configure'?{args:{enabled:false}}:{},peer});
    assert.equal(calls.length,4);assert.deepEqual(calls.find(row=>row.method==='configure').args,{enabled:false});
  }finally{await ctx.fiber.dispose();}
});
