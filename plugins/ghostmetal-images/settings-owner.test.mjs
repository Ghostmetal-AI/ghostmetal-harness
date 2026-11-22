import test from 'node:test';
import assert from 'node:assert/strict';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {registerImageSettings} from './settings-service.js';

test('native image settings reject other principals before preference access or catalog fetch', async t => {
  const ctx = new Context(), calls = [];
  t.after(() => ctx.fiber.dispose());
  ctx.provide('remoteAccess', {decide: () => ({kind:'allow'})});
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({name:'image-owner-fixture', inject:['typert'], apply(child) {
    registerImageSettings(child, {
      status: async id => {calls.push(['status',id]);return {model:'auto'};},
      set: async args => {calls.push(['set',args]);return args;},
    }, async () => {calls.push(['catalog']);return [];});
  }});
  const peer = {id:'image-test',ctx,principal:{kind:'fixture-remote'},interactions:'none',signal:new AbortController().signal};
  for (const method of ['status','set','catalog']) {
    await assert.rejects(ctx.typertGateway.invoke({namespace:'gmImageSettings',method,
      args:method==='catalog'?{}:{args:{model:'auto',sessionId:'session-synthetic'}},peer}), /OWNER_REQUIRED/);
  }
  assert.deepEqual(calls, []);
  const owner = {...peer,principal:{kind:'owner'}};
  for (const method of ['status','set','catalog']) await ctx.typertGateway.invoke({namespace:'gmImageSettings',method,
    args:method==='catalog'?{}:{args:{model:'auto',sessionId:'session-synthetic'}},peer:owner});
  assert.deepEqual(calls.map(c => c[0]), ['status','set','catalog']);
});
