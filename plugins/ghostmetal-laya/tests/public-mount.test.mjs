import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {verifyNativeLayaMount} from './native-smoke.mjs';

test('public Laya plugin stays mounted and serves the gateway transport route without downloads',async()=>{
  await verifyNativeLayaMount(fileURLToPath(new URL('../../../',import.meta.url)));
});
