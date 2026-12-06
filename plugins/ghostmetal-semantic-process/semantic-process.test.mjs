import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from './index.mjs';

test('apply does not throw when DSH_HOME and statusPath are unset', async () => {
  const prevHome = process.env.DSH_HOME;
  delete process.env.DSH_HOME;
  let cleanup;
  const ctx = {
    root: { get: () => null },
    logger: { warn() {} },
    effect(fn) { cleanup = fn(); },
  };
  try {
    const handle = apply(ctx);
    assert.equal(handle.status().enabled, true);
    assert.equal(handle.status().ready, false);
    await cleanup?.();
    assert.equal(handle.status().enabled, false);
  } finally {
    if (prevHome !== undefined) process.env.DSH_HOME = prevHome;
  }
});
