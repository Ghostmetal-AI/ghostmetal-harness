import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, guardAssembly } from './index.mjs';

test('apply handles missing config and omitted statusPath without throwing', async () => {
  let disposed = false;
  const original = async () => ['ok'];
  const ctx = {
    tools: {
      resolve: original,
      get: () => true,
    },
    effect(fn) {
      this._dispose = fn();
    },
  };
  assert.doesNotThrow(() => apply(ctx));
  assert.doesNotThrow(() => apply(ctx, { desktopOnly: false, maxWaitMs: 5 }));
  const result = await ctx.tools.resolve({});
  assert.deepEqual(result, ['ok']);
  ctx._dispose?.();
  disposed = ctx.tools.resolve === original;
  assert.equal(disposed, true);
});

test('guardAssembly retries readiness after an initial timeout instead of caching degraded state forever', async () => {
  let toolReady = false;
  const statuses = [];
  const guard = guardAssembly(async () => 'resolved', {
    available: () => toolReady,
    required: ['tool_a'],
    maxWaitMs: 20,
    onStatus: status => statuses.push(status),
  });
  try {
    await guard.assembly({});
    assert.equal(statuses[0].status, 'degraded');

    setTimeout(() => { toolReady = true; }, 10);
    await guard.assembly({});
    assert.equal(statuses[1].status, 'ready');
    assert.deepEqual(statuses[1].missing, []);
  } finally {
    guard.stop();
  }
});
