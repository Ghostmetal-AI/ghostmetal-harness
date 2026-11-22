import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Context} from '@deepseek-ai/cordis';
import {Session} from '@deepseek-ai/dsh-session';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import * as imagePlugin from './index.js';

async function until(predicate){
  for(let i=0;i<100;i++){
    if(predicate())return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Native Cordis service did not reach the expected lifecycle state');
}

test('actual Cordis plugin loads tools without UI and attaches optional services when available',{timeout:3000},async t=>{
  const stateDir=await mkdtemp(path.join(os.tmpdir(),'gm-image-lifecycle-'));
  t.after(()=>rm(stateDir,{recursive:true,force:true}));
  const ctx=new Context(),tools=new Map();
  ctx.provide('tools',{register:definition=>tools.set(definition.name,definition)});
  ctx.provide('attachments',{});
  ctx.provide('systemPrompt',{section(){}});
  ctx.provide('fs',{});
  try{
    const imageFiber=await ctx.plugin(imagePlugin,{stateDir});
    assert.equal(imageFiber.state,2);
    assert.deepEqual([...tools.keys()],['generate_image','edit_image','recover_image','image_quote','image_models']);
    assert.equal(ctx.get('gmImageSettings'),undefined);

    const projectionFiber=await ctx.plugin(SessionProjectionRegistry);
    const session=Session.create('image-lifecycle-test');
    await until(()=>{
      try{return ctx.sessionProjections.stateOf(session,'gmImageSource')?.latest===null;}
      catch{return false;}
    });
    const removeTypert=ctx.provide('typert',{});
    await until(()=>Boolean(ctx.get('gmImageSettings')));
    assert.equal((await ctx.get('gmImageSettings').status()).effectiveModel,'auto');
    removeTypert();
    await until(()=>ctx.get('gmImageSettings')===undefined);
    await projectionFiber.dispose();
    assert.equal(imageFiber.state,2,'Removing optional services must leave image tools available');
  }finally{await ctx.fiber.dispose();}
});
