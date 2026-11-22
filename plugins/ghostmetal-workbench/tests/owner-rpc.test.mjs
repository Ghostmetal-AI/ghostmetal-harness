import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {verifyOwnerRpc} from './owner-rpc.mjs';

test('Workbench and next-prompt reject remote principals before any backend under a permissive gateway',async()=>{
  const result=await verifyOwnerRpc(fileURLToPath(new URL('../../../',import.meta.url)));
  assert.equal(result.nonOwnerDenied,19);
  assert.equal(result.ownerAllowed,19);
  assert.equal(result.positionalInternalRankPreserved,true);
});
