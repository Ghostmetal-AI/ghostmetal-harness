import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createImageClient, ImageApiError, validateImageArgs, DEFAULT_TIMEOUT_MS } from './image-api.js';

process.env.GHOSTMETAL_API_KEY = 'mock-image-api-credential';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jDUsAAAAASUVORK5CYII=', 'base64');
const MODEL = { id: 'qwen-image-2.1', kind: 'image_generation', availability: { state: 'available' },
  capabilities: { image_generation: true, image_editing: true },
  image_formats: [{ size: '1024x1024', aspect_ratio: '1:1', resolution: 'standard' }] };
const response = value => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });

function mockClient(handler) {
  const calls = [];
  const client = createImageClient({ sleep: async (_ms, signal) => signal?.throwIfAborted(), random: () => 0.5, fetch: async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.headers.Authorization, 'Bearer mock-image-api-credential');
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/models')) return response({ data: [MODEL] });
    return handler(url, options);
  } });
  return { ...client, calls };
}

async function withOutput(fn) {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'ghostmetal-images-test-'));
  try { await fn(outputDir); } finally { await rm(outputDir, { recursive: true, force: true }); }
}

test('shared catalog is refreshed for every new operation and never fetched separately',async()=>{
  let models=[{...MODEL,availability:'available'}],reads=0,calls=0;
  const client=createImageClient({getCatalog:async()=>{reads++;return models;},getPreference:async()=>MODEL.id,
    fetch:async()=>{calls++;throw Error('unexpected-network');}});
  const prepared=await client.resolveImageRequest({prompt:'Synthetic fixture'});
  assert.equal(prepared.args.model,MODEL.id);assert.equal(reads,1);
  models=[{...MODEL,availability:'unavailable'}];
  await assert.rejects(client.resolveImageRequest({prompt:'Synthetic fixture'}),{code:'IMAGE_MANUAL_MODEL_UNAVAILABLE'});
  assert.equal(reads,2);assert.equal(calls,0);assert.equal(prepared.args.model,MODEL.id);
});

test('shared catalog snapshot remains stable while a request is being prepared',async()=>{
  const models=[{...MODEL,availability:'available'}];let release,reached;
  const entered=new Promise(r=>{reached=r;});
  const client=createImageClient({getCatalog:async()=>models,getPreference:()=>{reached();return new Promise(r=>{release=r;});},
    fetch:async()=>{throw Error('unexpected-network');}});
  const pending=client.resolveImageRequest({prompt:'Synthetic fixture'});await entered;
  models[0].availability='unavailable';models[0].capabilities={image_generation:false};release(MODEL.id);
  const prepared=await pending;assert.equal(prepared.args.model,MODEL.id);
});

test('generation sends PNG/base64 options and saves compact persistent file metadata', async () => {
  await withOutput(async outputDir => {
    const client = mockClient((url, options) => {
      assert.equal(url, 'https://api.ghostmetal.io/v1/images/generations');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), { model: MODEL.id, prompt: 'Watercolor fox', size: '1024x1024', n: 2,
        negative_prompt: 'blur', seed: 42, num_inference_steps: 20, true_cfg_scale: 2,
        response_format: 'b64_json', output_format: 'png' });
      return response({ created: 123, data: [{ b64_json: PNG.toString('base64'), revised_prompt: 'Fox' }, { b64_json: PNG.toString('base64') }], usage: { credits: 2 } });
    });
    const result = await client.generateImages({ prompt: 'Watercolor fox', n: 2, negative_prompt: 'blur', seed: 42, num_inference_steps: 20 }, { outputDir });
    assert.equal(client.calls.length, 2);
    assert.equal(result.files.length, 2);
    assert.notEqual(result.files[0].path, result.files[1].path);
    assert.equal(result.files[0].revised_prompt, 'Fox');
    for (const file of result.files) {
      assert.equal(path.dirname(file.path), await import('node:fs/promises').then(fs => fs.realpath(outputDir)));
      assert.equal(file.bytes, PNG.length);
      assert.equal(file.mediaType, 'image/png');
      assert.equal(file.width, 1);
      assert.equal(file.height, 1);
      assert.deepEqual(await readFile(file.path), PNG);
    }
    assert.equal(JSON.stringify(result).includes(PNG.toString('base64')), false);
  });
});

test('edit uploads a validated byte source as multipart and preserves explicit CFG=1', async () => {
  await withOutput(async outputDir => {
    const client = mockClient(async (url, options) => {
      assert.equal(url, 'https://api.ghostmetal.io/v1/images/edits');
      assert.equal(options.headers['Content-Type'], undefined); // Fetch supplies the multipart boundary.
      assert.equal(options.body instanceof FormData, true);
      assert.equal(options.body.get('prompt'), 'Make it blue');
      assert.equal(options.body.get('true_cfg_scale'), '1');
      assert.equal(options.body.get('negative_prompt'), 'red');
      assert.equal(options.body.get('response_format'), 'b64_json');
      assert.equal(options.body.get('output_format'), 'png');
      const source = options.body.get('image');
      assert.equal(source.name, 'source.png');
      assert.equal(source.type, 'image/png');
      assert.deepEqual(Buffer.from(await source.arrayBuffer()), PNG);
      return response({ data: [{ b64_json: PNG.toString('base64') }] });
    });
    const result = await client.editImages({ prompt: 'Make it blue', imageBytes: PNG, mediaType: 'image/png', filename: 'source.png', negative_prompt: 'red', true_cfg_scale: 1 }, { outputDir });
    assert.equal(result.files.length, 1);
  });
});

test('edit accepts an absolute image path and rejects mislabeled or non-image source bytes before POST', async () => {
  await withOutput(async outputDir => {
    const sourcePath = path.join(outputDir, 'input.png');
    await writeFile(sourcePath, PNG);
    const client = mockClient(() => response({ data: [{ b64_json: PNG.toString('base64') }] }));
    await client.editImages({ prompt: 'Blue', imagePath: sourcePath }, { outputDir });
    const posts = client.calls.filter(call => call.options.method === 'POST').length;
    await assert.rejects(client.editImages({ prompt: 'Blue', imageBytes: PNG, mediaType: 'image/jpeg' }, { outputDir }), { code: 'INVALID_IMAGE_ARGUMENT' });
    await assert.rejects(client.editImages({ prompt: 'Blue', imageBytes: Buffer.from('not an image') }, { outputDir }), { code: 'INVALID_IMAGE_ARGUMENT' });
    await assert.rejects(client.editImages({ prompt: 'Blue', imagePath: 'relative.png' }, { outputDir }), { code: 'INVALID_IMAGE_ARGUMENT' });
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length, posts);
  });
});

test('URL fallback downloads authenticated provider PNG without redirects', async () => {
  await withOutput(async outputDir => {
    const client = mockClient(url => url.endsWith('/images/generations')
      ? response({ data: [{ url: 'https://api.ghostmetal.io/v1/images/files/test-image' }] })
      : new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } }));
    const result = await client.generateImages({ prompt: 'Fox' }, { outputDir });
    assert.equal(client.calls.length, 3);
    assert.equal(client.calls[2].options.headers.Authorization, 'Bearer mock-image-api-credential');
    assert.deepEqual(await readFile(result.files[0].path), PNG);
  });
});

test('URL fallback refuses third-party bearer exfiltration before making a request', async () => {
  await withOutput(async outputDir => {
    const client = mockClient(() => response({ data: [{ url: 'https://example.org/v1/images/files/leak' }] }));
    await assert.rejects(client.generateImages({ prompt: 'Fox' }, { outputDir }), { code: 'IMAGE_API_UNTRUSTED_URL' });
    assert.equal(client.calls.length, 2);
  });
});

test('HTTP and uncertain network errors are secret-safe and never retry generation', async () => {
  await withOutput(async outputDir => {
    for (const mode of ['http', 'network']) {
      const client = mockClient(() => {
        if (mode === 'network') throw new Error('sensitive mock-image-api-credential ' + PNG.toString('base64'));
        return new Response(JSON.stringify({ error: { message: 'sensitive mock-image-api-credential ' + PNG.toString('base64') } }), { status: 503 });
      });
      await assert.rejects(client.generateImages({ prompt: 'Fox' }, { outputDir }), error => {
        assert.equal(error instanceof ImageApiError, true);
        assert.equal(error.message.includes('mock-image-api-credential'), false);
        assert.equal(error.message.includes(PNG.toString('base64')), false);
        assert.match(error.message, /not retried/);
        if (mode === 'network') assert.match(error.message, /outcome may be unknown/);
        return true;
      });
      assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 1);
    }
  });
});

test('interrupted POST reports unknown outcome and does not retry', async () => {
  await withOutput(async outputDir => {
    const abort = new AbortController();
    const client = mockClient(() => {
      abort.abort();
      throw new DOMException('cancelled', 'AbortError');
    });
    await assert.rejects(client.generateImages({ prompt: 'Fox' }, { outputDir, signal: abort.signal }), error => {
      assert.equal(error.code, 'IMAGE_API_INTERRUPTED');
      assert.match(error.message, /outcome may be unknown/);
      assert.match(error.message, /not retried/);
      return true;
    });
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 1);
  });
});

test('bad count, size, model, image bytes, and base64 output never trigger automatic POST retries', async () => {
  await withOutput(async outputDir => {
    const client = mockClient(() => response({ data: [{ b64_json: '%%%%' }] }));
    await assert.rejects(client.generateImages({ prompt: 'Fox', n: 6 }, { outputDir }), { code: 'INVALID_IMAGE_ARGUMENT' });
    await assert.rejects(client.generateImages({ prompt: 'Fox', n: 4 }, { outputDir }), { code: 'INVALID_IMAGE_ARGUMENT' });
    await assert.rejects(client.generateImages({ prompt: 'Fox', size: '999x999' }, { outputDir }), { code: 'IMAGE_NO_COMPATIBLE_MODEL' });
    await assert.rejects(client.generateImages({ prompt: 'Fox', model: 'gone' }, { outputDir }), { code: 'IMAGE_MANUAL_MODEL_UNAVAILABLE' });
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 0);
    await assert.rejects(client.generateImages({ prompt: 'Fox' }, { outputDir }), { code: 'IMAGE_API_INVALID_RESPONSE' });
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 1);
  });
});

test('catalog and non-generating quote preserve price fields without payloads or keys', async () => {
  const quotePrompts = [];
  const client = mockClient((url, options) => {
    assert.equal(url, 'https://api.ghostmetal.io/v1/images/quote');
    assert.equal(JSON.parse(options.body).n, 3);
    assert.equal(typeof JSON.parse(options.body).prompt, 'string');
    assert.equal(JSON.parse(options.body).prompt.trim().length > 0, true);
    quotePrompts.push(JSON.parse(options.body).prompt);
    return response({ credits: 3, currency: 'credits', token: 'secret', data: { price: 3, b64_json: 'image', url: 'https://bad.test/image' } });
  });
  const models = await client.listImageModels();
  assert.equal(models[0].id, MODEL.id);
  const quote = await client.quoteImages({ n: 3 });
  assert.deepEqual(quote.quote, { credits: 3, currency: 'credits', data: { price: 3 } });
  await client.quoteImages({ n: 3, prompt: 'Keep this exact caller prompt' });
  assert.deepEqual(quotePrompts, ['Image price estimate.', 'Keep this exact caller prompt']);
  assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 2);
});

test('validation handles negative prompts and rejects invalid numeric values', () => {
  assert.equal(validateImageArgs({ prompt: 'Fox', negative_prompt: 'blur' }).true_cfg_scale, 2);
  assert.equal(validateImageArgs({ prompt: 'Fox', negative_prompt: 'blur', true_cfg_scale: 1 }).true_cfg_scale, 1);
  assert.equal(validateImageArgs({ prompt: 'Fox', negative_prompt: '' }).true_cfg_scale, undefined);
  for (const args of [{ prompt: ' ' }, { prompt: 'Fox', n: '1' }, { prompt: 'Fox', seed: -1 },
    { prompt: 'Fox', num_inference_steps: 61 }, { prompt: 'Fox', true_cfg_scale: Infinity }, { prompt: 'Fox', typo: 1 }]) {
    assert.throws(() => validateImageArgs(args), { code: 'INVALID_IMAGE_ARGUMENT' });
  }
});

test('ten minute budget replaces the old three minute rendering cutoff', () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 600_000);
});

test('generation retries only proven pre-connect failures and explicit rate limits', async () => {
  await withOutput(async outputDir => {
    let attempts = 0;
    const client = mockClient(() => {
      attempts++;
      if (attempts === 1) throw new TypeError('fetch failed', {cause:Object.assign(new Error('connection'), {code:'ECONNREFUSED'})});
      if (attempts === 2) return new Response('', {status:429, headers:{'Retry-After':'0'}});
      return response({data:[{b64_json:PNG.toString('base64')}]});
    });
    const result = await client.generateImages({prompt:'Fox'}, {outputDir});
    assert.equal(attempts, 3);
    assert.equal(result.files.length, 1);
  });
});

test('reset and response read errors remain ambiguous and never replay the paid POST', async () => {
  await withOutput(async outputDir => {
    for (const bodyFailure of [false,true]) {
      const client = mockClient(() => {
        if (!bodyFailure) throw new TypeError('fetch failed', {cause:Object.assign(new Error('reset'), {code:'ECONNRESET'})});
        return new Response(new ReadableStream({start(controller) {controller.error(new Error('stream reset'));}}));
      });
      await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir}), error => error.code === 'IMAGE_API_CONNECTION_FAILED' && error.outcomeUnknown === true);
      assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 1);
    }
  });
});

test('catalog and quote transient errors are retried within a bounded budget', async () => {
  const counts = new Map();
  const client = createImageClient({sleep:async()=>{}, fetch:async(url) => {
    const count = (counts.get(url) ?? 0) + 1; counts.set(url,count);
    if (count < 3) return new Response('',{status:503});
    return url.endsWith('/models') ? response({data:[MODEL]}) : response({credits:1});
  }});
  assert.equal((await client.quoteImages({})).quote.credits,1);
  assert.deepEqual([...counts.values()], [3,3]);
});

test('user abort during reconnect backoff ends immediately without another POST', async () => {
  await withOutput(async outputDir => {
    const controller = new AbortController();
    let posts = 0;
    const client = createImageClient({sleep:async(_ms,signal) => {controller.abort(); signal.throwIfAborted();}, fetch:async(url) => {
      if (url.endsWith('/models')) return response({data:[MODEL]});
      posts++;
      throw new TypeError('fetch failed', {cause:Object.assign(new Error('dns'), {code:'EAI_AGAIN'})});
    }});
    await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir,signal:controller.signal}), {code:'IMAGE_API_INTERRUPTED'});
    assert.equal(posts,1);
  });
});

test('deadline after sending a paid request is reported as unknown without regeneration', async () => {
  await withOutput(async outputDir => {
    let posts = 0;
    const controller = new AbortController();
    const client = createImageClient({fetch:async(url,{signal}) => {
      if (url.endsWith('/models')) return response({data:[MODEL]});
      posts++;
      // A normal network request holds the event loop open until abort.
      return new Promise((_resolve,reject) => {
        const timer = setTimeout(()=>reject(new Error('unexpected timeout')),1000);
        signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});
        queueMicrotask(()=>controller.abort(new DOMException('Synthetic deadline', 'TimeoutError')));
      });
    }});
    await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir,signal:controller.signal}), error => error.code === 'IMAGE_API_TIMEOUT' && error.outcomeUnknown);
    assert.equal(posts,1);
  });
});

test('deadline before paid dispatch is safe to retry and never reports an unknown charge', async () => {
  await withOutput(async outputDir => {
    const controller = new AbortController();
    let posts = 0;
    const client = createImageClient({fetch:async(url) => {
      if (url.endsWith('/models')) {
        controller.abort(new DOMException('Synthetic deadline', 'TimeoutError'));
        return response({data:[MODEL]});
      }
      posts++;
      throw Error('Paid request must not be sent');
    }});
    await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir,signal:controller.signal}),
      error => error.code === 'IMAGE_API_TIMEOUT' && error.outcomeUnknown === false && error.retryable === true);
    assert.equal(posts,0);
  });
});

test('invalid JSON and oversized paid responses retain unknown outcome without replay', async () => {
  await withOutput(async outputDir => {
    for (const editing of [false, true]) for (const oversized of [false, true]) {
      const client = mockClient(() => new Response('invalid JSON', oversized ? {headers:{'content-length':'200000000'}} : {}));
      const call = editing ? client.editImages({prompt:'Blue',imageBytes:PNG},{outputDir}) : client.generateImages({prompt:'Fox'},{outputDir});
      await assert.rejects(call, error => {
        assert.equal(error.code, oversized ? 'IMAGE_RESPONSE_TOO_LARGE' : 'IMAGE_API_INVALID_RESPONSE');
        assert.equal(error.outcomeUnknown, true);
        assert.equal(error.retryable, false);
        assert.equal(error.recoveryId, undefined, 'a rejected response must not claim a completed recovery receipt');
        return true;
      });
      assert.equal(client.calls.filter(call => call.options.method === 'POST').length, 1);
    }
  });
});

test('invalid JSON and oversized catalog or quote responses do not imply a paid generation', async () => {
  for (const quote of [false, true]) for (const oversized of [false, true]) {
    const calls = [];
    const client = createImageClient({getPreference:async()=>'auto',fetch:async(url,options) => {
      calls.push({url,options});
      if (quote && url.endsWith('/models')) return response({data:[MODEL]});
      return new Response('invalid JSON', oversized ? {headers:{'content-length':'200000000'}} : {});
    }});
    await assert.rejects(quote ? client.quoteImages({}) : client.listImageModels(), error => {
      assert.equal(error.code, oversized ? 'IMAGE_RESPONSE_TOO_LARGE' : 'IMAGE_API_INVALID_RESPONSE');
      assert.equal(error.outcomeUnknown, false);
      assert.equal(error.retryable, false);
      return true;
    });
    assert.equal(calls.filter(call => call.options.method === 'POST').length, quote ? 1 : 0);
    assert(!calls.some(call => /\/images\/(generations|edits)$/.test(call.url)));
  }
});

test('completed response survives exhausted downloads and recovers without another generation', async () => {
  await withOutput(async outputDir => {
    let allowDownloads = false;
    const client = mockClient(url => {
      if (url.endsWith('/images/generations')) return response({data:[{url:'/v1/images/files/saved'}]});
      if (!allowDownloads) throw new Error('download disconnected');
      return new Response(PNG);
    });
    let recoveryId;
    await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir}), error => {
      recoveryId = error.recoveryId;
      return error.code === 'IMAGE_API_CONNECTION_FAILED' && !error.outcomeUnknown && !!recoveryId;
    });
    allowDownloads = true;
    const recovered = await client.recoverImages(recoveryId,{outputDir});
    const repeated = await client.recoverImages(recoveryId,{outputDir});
    assert.equal(recovered.files[0].path,repeated.files[0].path);
    assert.deepEqual(await readFile(recovered.files[0].path),PNG);
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length,1);
    await assert.rejects(client.recoverImages('../escape',{outputDir}), {code:'INVALID_IMAGE_ARGUMENT'});
  });
});

test('safe retries stop after five reconnects instead of looping indefinitely', async () => {
  await withOutput(async outputDir => {
    const client = mockClient(() => {throw new TypeError('fetch failed',{cause:Object.assign(new Error(),{code:'ENOTFOUND'})});});
    await assert.rejects(client.generateImages({prompt:'Fox'}, {outputDir}), error => error.retryable && !error.outcomeUnknown);
    assert.equal(client.calls.filter(call => call.options.method === 'POST').length,6);
  });
});
