import test from 'node:test';
import assert from 'node:assert/strict';
import {verifySidebarClient} from './sidebar-client.mjs';

test('sidebar uses current chat, ignores stale search/poll results, and states actual index capabilities', async () => {
  const result = await verifySidebarClient();
  assert.equal(result.status, 'SIDEBAR_DOM_PASSED');
  assert.equal(result.lateSearchAndPollIgnored, true);
});
