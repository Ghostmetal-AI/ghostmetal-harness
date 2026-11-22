import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import {ImagePreferences} from '../../../plugins/ghostmetal-images/preferences.js';
import {runRequest, selectSize, bridgeError} from '../scripts/gm_image_bridge.mjs';

const formats = [{size: '1024x1024'}, {size: '1280x720'}, {size: '1920x1080'}, {size: '720x1280'}];
const outputDir = path.resolve('work', 'mock-gm-images');
const catalog = [{id: 'qwen-image-2.1', image_formats: formats,capabilities:{image_generation:true,image_editing:true}}];

function mockClient() {
  const calls = [];
  const client = {};
  for (const name of ['listImageModels', 'generateImages', 'editImages', 'quoteImages', 'recoverImages']) {
    client[name] = async (...args) => {
      calls.push({name, args});
      return name === 'listImageModels' ? catalog : {operation: name};
    };
  }
  return {client, calls};
}

test('auto size comes from live supported formats, preferring 16:9 then resolution', () => {
  assert.equal(selectSize(formats), '1920x1080');
  assert.equal(selectSize([{size: '1024x1024'}, {size: '1600x900'}]), '1600x900');
  assert.equal(selectSize([{size: 'invalid'}, {size: '768x1024'}]), '768x1024');
  assert.throws(() => selectSize([]), /no supported output sizes/);
  assert.equal(selectSize(formats, '1280x720'), '1280x720');
});

test('generation forwards only supported image fields; secrets and OpenAI options are excluded', async () => {
  const {client, calls} = mockClient();
  const result = await runRequest({action: 'generate', prompt: 'A microbial cell', outputDir,
    negative_prompt: 'blur', seed: 7, num_inference_steps: 28, true_cfg_scale: 2,
    api_key: 'must-not-forward', OPENAI_API_KEY: 'must-not-forward', quality: 'high',
    background: 'transparent', n: 4}, client);
  assert.deepEqual(result, {operation: 'generateImages'});
  assert.deepEqual(calls, [{name: 'listImageModels', args: [{timeoutMs:30000}]}, {name: 'generateImages', args: [{
    model: 'qwen-image-2.1', size: '1920x1080', n: 1, prompt: 'A microbial cell',
    negative_prompt: 'blur', seed: 7, num_inference_steps: 28, true_cfg_scale: 2,
  }, {outputDir}]}]);
  assert.ok(!JSON.stringify(calls).includes('must-not-forward'));
});

test('edit forwards its source file and explicit supported size to editImages only', async () => {
  const {client, calls} = mockClient();
  const imagePath = path.resolve('work', 'reference.png');
  await runRequest({action: 'edit', prompt: 'Clarify the membrane', imagePath, outputDir, size: '1280x720'}, client);
  assert.deepEqual(calls.at(-1), {name: 'editImages', args: [{
    model: 'qwen-image-2.1', size: '1280x720', n: 1, prompt: 'Clarify the membrane', imagePath,
  }, {outputDir}]});
  assert.equal(calls.filter(call => call.name === 'generateImages').length, 0);
});

test('quote uses live size without output directory or a generation call', async () => {
  const {client, calls} = mockClient();
  assert.deepEqual(await runRequest({action: 'quote'}, client), {operation: 'quoteImages'});
  assert.deepEqual(calls.at(-1), {name: 'quoteImages', args: [{model: 'qwen-image-2.1', size: '1920x1080', n: 1}]});
  assert.equal(calls.length, 2);
});

test('models action only lists models', async () => {
  const {client, calls} = mockClient();
  assert.deepEqual(await runRequest({action: 'models'}, client), {models: catalog});
  assert.deepEqual(calls, [{name: 'listImageModels', args: [{timeoutMs:30000}]}]);
});

test('unknown model and nonabsolute output fail before generation', async () => {
  for (const request of [
    {action: 'generate', model: 'absent', outputDir},
    {action: 'generate', outputDir: 'relative-folder'},
  ]) {
    const {client, calls} = mockClient();
    await assert.rejects(runRequest(request, client));
    assert.deepEqual(calls.map(call => call.name), ['listImageModels']);
  }
});

test('generation failures propagate once, without paid retries', async () => {
  const {client, calls} = mockClient();
  const failure = new Error('Ambiguous network timeout');
  client.generateImages = async (...args) => {calls.push({name: 'generateImages', args}); throw failure;};
  await assert.rejects(runRequest({action: 'generate', prompt: 'Cell', outputDir}, client), error => error === failure);
  assert.equal(calls.filter(call => call.name === 'generateImages').length, 1);
});

test('recovery bypasses catalog and reuses only the completed response in the output directory', async () => {
  const {client,calls} = mockClient();
  const requestId = '7af91e40-4816-4c3c-958b-f91ab36d12ef';
  assert.deepEqual(await runRequest({action:'recover',requestId,outputDir},client), {operation:'recoverImages'});
  assert.deepEqual(calls,[{name:'recoverImages',args:[requestId,{outputDir}]}]);
  await assert.rejects(runRequest({action:'recover',requestId,outputDir:'relative'},client), /absolute image output/);
  assert.equal(calls.length,1);
});

test('only structured image errors expose a valid completed-response recovery ID', () => {
  const error = Object.assign(new Error('Download interrupted'),{name:'ImageApiError',code:'IMAGE_API_CONNECTION_FAILED',
    recoveryId:'7af91e40-4816-4c3c-958b-f91ab36d12ef',outcomeUnknown:false});
  assert.deepEqual(bridgeError(error),{message:'Download interrupted',code:'IMAGE_API_CONNECTION_FAILED',retryable:false,
    outcomeUnknown:false,recoveryId:error.recoveryId});
  error.recoveryId='../unsafe';
  assert.equal(bridgeError(error).recoveryId,undefined);
  assert.ok(!JSON.stringify(bridgeError(new Error('SECRET_SENTINEL'))).includes('SECRET_SENTINEL'));
});

test('CLI rejects malformed input without exposing request contents or credentials', () => {
  const bridge = fileURLToPath(new URL('../scripts/gm_image_bridge.mjs', import.meta.url));
  const sentinel = 'SECRET_SENTINEL_NOT_A_REAL_KEY';
  const result = spawnSync(process.execPath, [bridge], {input: '{' + sentinel,
    encoding: 'utf8', env: {...process.env, GHOSTMETAL_API_KEY: sentinel}, timeout: 10000});
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).error.outcomeUnknown, true);
  assert.match(result.stderr, /No generation was repeated/);
  assert.ok(!result.stdout.includes(sentinel));
  assert.ok(!result.stderr.includes(sentinel));
});

test('presentation bridge honors the same durable global and per-chat manual choice',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'gm-bridge-route-')),previous=process.env.GM_STATE_DIR;
  process.env.GM_STATE_DIR=root;
  try{
    const preferences=new ImagePreferences(path.join(root,'image-settings','preferences.json'));
    await preferences.set({model:'moss-image'});
    await preferences.set({model:'qwen-image-2.1',sessionId:'session-a'});
    const {client,calls}=mockClient();
    client.listImageModels=async()=>[...catalog,{id:'moss-image',image_formats:formats,capabilities:{image_generation:true,image_editing:false}}];
    await runRequest({action:'generate',prompt:'Cell',outputDir},client);
    assert.equal(calls.at(-1).args[0].model,'moss-image');
    await assert.rejects(runRequest({action:'edit',prompt:'Edit',imagePath:path.resolve('source.png'),outputDir},client),{code:'IMAGE_MANUAL_MODEL_UNAVAILABLE'});
    await assert.rejects(runRequest({action:'generate',model:'qwen-image-2.1',prompt:'Cell',outputDir},client),{code:'IMAGE_MANUAL_SELECTION_CONFLICT'});
    assert.equal(calls.length,1);
    await runRequest({action:'edit',prompt:'Edit',sessionId:'session-a',imagePath:path.resolve('source.png'),outputDir},client);
    assert.equal(calls.at(-1).args[0].model,'qwen-image-2.1');
    assert.equal(calls.at(-1).args[1].sessionId,'session-a');
  }finally{if(previous===undefined)delete process.env.GM_STATE_DIR;else process.env.GM_STATE_DIR=previous;await rm(root,{recursive:true,force:true});}
});
