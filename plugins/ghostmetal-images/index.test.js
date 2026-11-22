import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Session} from '@deepseek-ai/dsh-session';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {Context} from '@deepseek-ai/cordis';

// Install the HTTP boundary mock before importing image-api's default client.
// This process never contacts the real Image API or consumes image credits.
process.env.GHOSTMETAL_API_KEY = 'mock-native-image-credential';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jDUsAAAAASUVORK5CYII=', 'base64');
const calls = [];
let nextGenerationFailure;
globalThis.fetch = async (url, options) => {
  calls.push({ url, options });
  assert.equal(options.headers.Authorization, 'Bearer mock-native-image-credential');
  if (url.endsWith('/models')) return Response.json({ data: [{ id: 'qwen-image-2.1', kind: 'image_generation',
    capabilities: { image_generation: true, image_editing: true }, image_formats: [{ size: '1024x1024' }] }] });
  assert.equal(options.method, 'POST');
  if (nextGenerationFailure) {
    const failure = nextGenerationFailure; nextGenerationFailure = undefined;
    throw failure;
  }
  const n = options.body instanceof FormData ? Number(options.body.get('n')) : JSON.parse(options.body).n;
  assert.match(url, /\/images\/(generations|edits)$/);
  return Response.json({ data: Array.from({ length: n }, () => ({ b64_json: PNG.toString('base64') })) });
};
const { apply } = await import('./index.js');

const ref = id => ({ attachmentId: id, mediaType: 'image/png', bytes: PNG.length, width: 1, height: 1, name: `${id}.png` });

function harness({failAttachment = false, projectionRegistry} = {}) {
  const tools = new Map(), events = new Map(), attachmentReads = [], fileReads = [], sections = [];
  let counter = 0;
  const ready=apply({
    sessionProjections:projectionRegistry,
    tools: { register: definition => tools.set(definition.name, definition) },
    systemPrompt: { section: definition => sections.push(definition) },
    on: (name, listener) => events.set(name, listener),
    attachments: {
      async saveImage(input) {
        if (failAttachment) {failAttachment = false; throw new Error('transient attachment failure');}
        assert.deepEqual(input.data, PNG);
        assert.equal(input.mediaType, 'image/png');
        return { ...ref(`generated-${++counter}`), name: input.name };
      },
      async readImage(image, signal) {
        signal.throwIfAborted();
        attachmentReads.push(image);
        return { ref: image, data: PNG };
      },
    },
    fs: {
      async resolve(value, options) {
        fileReads.push({ operation: 'resolve', value, options });
        return { displayPath: path.resolve(options.cwd ?? process.cwd(), value) };
      },
      async stat(target, signal) {
        signal.throwIfAborted();
        fileReads.push({ operation: 'stat', target });
        return { type: 'file' };
      },
      async readBytes(target, signal, maxBytes) {
        signal.throwIfAborted();
        fileReads.push({ operation: 'readBytes', target, maxBytes });
        return readFile(target.displayPath);
      },
    },
  });
  const notify = (session, images) => {
    // dsh-session EventDataMap['user/message'] is UserMessage directly,
    // unlike assistant/message and developer/message's nested message member.
    events.get('session/event')(session, { type: 'user/message', seq: 1, timestamp: 0,
      surfaceOp: { op: 'append' }, data: { id: 'user-message', role: 'user', source: { kind: 'user' },
        content: [{ type: 'text', text: 'Please edit this' }, ...images.map(image => ({ type: 'image', attachment: image }))] } });
  };
  return { tools, events, attachmentReads, fileReads, sections, notify, ready };
}

function execFor(session) { return { agent: { session }, signal: new AbortController().signal }; }
function postCount() { return calls.filter(call => call.options.method === 'POST').length; }
function canonical(value) {
  assert.notEqual(value, undefined, 'Canonical tool outputs cannot contain undefined.');
  if (Array.isArray(value)) for (const item of value) canonical(item);
  else if (value && typeof value === 'object') {
    assert.equal(value instanceof Uint8Array, false, 'Canonical tool outputs cannot contain raw bytes.');
    for (const item of Object.values(value)) canonical(item);
  }
}
async function withWorkspace(fn) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'ghostmetal-native-images-test-'));
  try { await fn(await realpath(workspace)); } finally { await rm(workspace, { recursive: true, force: true }); }
}

test('real user/message event shape selects the last newly attached image', async () => {
  await withWorkspace(async cwd => {
    const native = harness(), session = { header: { cwd } };
    const older = ref('older'), latest = ref('latest');
    native.notify(session, [older, latest]);
    const result = await native.tools.get('edit_image').execute({ prompt: 'Make it blue' }, execFor(session));
    assert.equal(native.attachmentReads.length, 1);
    assert.equal(native.attachmentReads[0], latest);
    assert.equal(result.files.length, 1);
    const newer = ref('newer');
    native.notify(session, [newer]);
    await native.tools.get('edit_image').execute({ prompt: 'Make the new image red' }, execFor(session));
    assert.equal(native.attachmentReads[1], newer, 'A new user attachment must supersede the last generated image.');
  });
});

test('the latest image state is isolated per session', async () => {
  await withWorkspace(async cwd => {
    const native = harness(), first = { header: { cwd } }, other = { header: { cwd } };
    native.notify(first, [ref('only-first-session')]);
    const before = postCount();
    await assert.rejects(native.tools.get('edit_image').execute({ prompt: 'Blue' }, execFor(other)), /Attach an image first/);
    assert.equal(postCount(), before);
    assert.equal(native.attachmentReads.length, 0);
    await native.tools.get('edit_image').execute({ prompt: 'Blue' }, execFor(first));
    assert.equal(native.attachmentReads[0].attachmentId, 'only-first-session');
  });
});

test('edit_image uses a real restored Session attachment after plugin restart without receiving user/message again',async()=>{
  await withWorkspace(async cwd=>{
    const original=Session.create('session-restored-edit',undefined,{version:4,id:'session-restored-edit',createdAt:0,isSeeded:false,cwd});
    original.append('user/message',{id:'old-user',role:'user',source:{kind:'user'},content:[{type:'image',attachment:ref('persisted-source')}]},{surfaceOp:'append'});
    const saved=JSON.parse(JSON.stringify({header:original.header,events:original.snapshotEvents()}));
    const restored=Session.fromRestore(saved.header.id,saved.events,saved.header,0,'detached');
    const before=JSON.stringify(restored.snapshotEvents());
    const ctx=new Context();await ctx.plugin(SessionProjectionRegistry);
    try{
      const native=harness({projectionRegistry:ctx.sessionProjections});await native.ready;
      const result=await native.tools.get('edit_image').execute({prompt:'Make the persisted image blue'},execFor(restored));
      assert.equal(native.attachmentReads[0].attachmentId,'persisted-source');
      assert.equal(result.files.length,1);
      assert.equal(JSON.stringify(restored.snapshotEvents()),before,'Plugin source discovery must never rewrite events');
    }finally{await ctx.fiber.dispose();}
  });
});

test('source paths are resolved and read through ctx.fs with session cwd and a byte limit', async () => {
  await withWorkspace(async cwd => {
    await writeFile(path.join(cwd, 'source.png'), PNG);
    const native = harness(), session = { header: { cwd } }, execution = execFor(session);
    const result = await native.tools.get('edit_image').execute({ prompt: 'Blue', image_path: 'source.png' }, execution);
    assert.deepEqual(native.fileReads.map(call => call.operation), ['resolve', 'stat', 'readBytes']);
    assert.equal(native.fileReads[0].options.cwd, cwd);
    assert.equal(native.fileReads[0].options.signal, execution.signal);
    assert.equal(native.fileReads[2].maxBytes, 32 * 1024 * 1024);
    assert.equal(native.attachmentReads.length, 0);
    const lastPost = calls.filter(call => call.options.method === 'POST').at(-1);
    assert.equal(lastPost.options.body.get('image').name, 'source.png');
    assert.deepEqual(Buffer.from(await lastPost.options.body.get('image').arrayBuffer()), PNG);
    assert.equal(path.dirname(result.files[0].path), path.join(cwd, 'outputs', 'images'));
  });
});

test('generated tool output is canonical and rendered with offloaded native image references', async () => {
  await withWorkspace(async cwd => {
    const native = harness(), session = { header: { cwd } }, execution = execFor(session);
    const definition = native.tools.get('generate_image');
    const result = await definition.execute({ prompt: 'Fox' }, execution);
    canonical(result);
    assert.deepEqual(Object.keys(result).sort(), ['files', 'model']);
    assert.deepEqual(Object.keys(result.files[0]).sort(), ['bytes', 'image', 'path']);
    assert.equal(JSON.stringify(result).includes(PNG.toString('base64')), false);
    assert.equal(JSON.stringify(result).includes('mock-native-image-credential'), false);
    assert.equal(path.isAbsolute(result.files[0].path), true);
    assert.equal(path.dirname(result.files[0].path), path.join(cwd, 'outputs', 'images'));
    assert.deepEqual(await readFile(result.files[0].path), PNG);
    const rendered = definition.output.render({}, result);
    assert.equal(rendered[0].type, 'text');
    assert.equal(rendered[0].text.includes(result.files[0].path.replaceAll('\\', '/')), true);
    assert.deepEqual(rendered[1], { type: 'image', attachment: result.files[0].image, offloaded: true });
    for (const key of definition.output.schema.required) assert.equal(Object.hasOwn(result, key), true);
    const imageSchema = definition.output.schema.properties.files.items.properties.image;
    for (const key of imageSchema.required) assert.equal(Object.hasOwn(result.files[0].image, key), true);
    // Follow-up edits use the generated native attachment in this same session.
    await native.tools.get('edit_image').execute({ prompt: 'Make this fox blue' }, execution);
    assert.equal(native.attachmentReads[0].attachmentId, result.files[0].image.attachmentId);
  });
});

test('missing or relative session cwd fails before any paid generation POST', async () => {
  const native = harness();
  const before = postCount();
  for (const cwd of [undefined, 'relative-workspace']) {
    const session = { header: { cwd } };
    await assert.rejects(native.tools.get('generate_image').execute({ prompt: 'Fox' }, execFor(session)), /require a chat workspace/);
    native.notify(session, [ref('attached-without-workspace')]);
    await assert.rejects(native.tools.get('edit_image').execute({ prompt: 'Blue' }, execFor(session)), /require a chat workspace/);
  }
  assert.equal(postCount(), before);
});

test('uncertain image failures return an explicit non-success result and leave the chat usable', async () => {
  await withWorkspace(async cwd => {
    const native = harness(), session = {header:{cwd}}, execution = execFor(session);
    const definition = native.tools.get('generate_image');
    nextGenerationFailure = new TypeError('fetch failed',{cause:Object.assign(new Error('sensitive details'),{code:'ECONNRESET'})});
    const before = postCount();
    const result = await definition.execute({prompt:'Fox'},execution);
    canonical(result);
    assert.equal(result.status,'failed');
    assert.deepEqual(result.files,[]);
    assert.equal(result.error.outcome_unknown,true);
    assert.equal(postCount()-before,1);
    const rendered = definition.output.render({},result)[0].text;
    assert.match(rendered,/did not complete/);
    assert.match(rendered,/Continue other useful work/);
    assert.doesNotMatch(rendered,/sensitive details/);
    assert.equal((await definition.execute({prompt:'Different requested illustration'},execution)).files.length,1);
  });
});

test('attachment interruption exposes recovery and the recovery tool reuses the paid response', async () => {
  await withWorkspace(async cwd => {
    const native = harness({failAttachment:true}), execution = execFor({header:{cwd}});
    const before = postCount();
    const result = await native.tools.get('generate_image').execute({prompt:'Fox'},execution);
    assert.equal(result.status,'failed');
    assert.equal(result.error.outcome_unknown,false);
    assert.equal(result.error.code,'IMAGE_ATTACHMENT_FAILED');
    assert.equal(typeof result.error.recovery_id,'string');
    const recovered = await native.tools.get('recover_image').execute({request_id:result.error.recovery_id},execution);
    assert.equal(recovered.files.length,1);
    assert.equal(recovered.status,undefined);
    assert.equal(postCount()-before,1);
    assert.ok(native.tools.get('generate_image').timeoutMs > 600_000);
    assert.ok(native.tools.get('edit_image').timeoutMs > 600_000);
  });
});
