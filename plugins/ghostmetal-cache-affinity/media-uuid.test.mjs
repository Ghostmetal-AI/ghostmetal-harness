import test from 'node:test';
import assert from 'node:assert/strict';
import { createAffinity } from './index.v4.mjs';
import { computeMediaUuid, extractInlineMedia, classifyMedia409 } from './media-uuid.mjs';

const IMG1 = { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1hZ2Ux', detail: 'high' } };
const IMG2 = { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1hZ2Uy' } };
const VID1 = { type: 'video_url', video_url: { url: 'data:video/mp4;base64,dmlkZW8x' } };
const UUID1 = computeMediaUuid('image_url', 'high', IMG1.image_url.url);
const UUID2 = computeMediaUuid('image_url', '', IMG2.image_url.url);
const VUUID1 = computeMediaUuid('video_url', '', VID1.video_url.url);

async function runCall(affinity, { sessionId, model, messages }) {
  let response;
  const stream = affinity.stream({ provider: 'ghostmetal', model, sessionId }, () => ({
    async *[Symbol.asyncIterator]() {
      response = await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages }),
      });
      yield response;
    },
  }));
  for await (const _ of stream) {}
  return response;
}

test('computeMediaUuid is deterministic across part type, detail, and data URL', () => {
  assert.match(UUID1, /^[a-f0-9]{64}$/);
  assert.equal(UUID1, computeMediaUuid('image_url', 'high', IMG1.image_url.url));
  assert.notEqual(UUID1, computeMediaUuid('image_url', 'low', IMG1.image_url.url));
  assert.notEqual(UUID1, UUID2);
  assert.equal(extractInlineMedia(IMG1)?.detail, 'high');
  assert.equal(extractInlineMedia(VID1)?.field, 'video_url');
  assert.equal(extractInlineMedia({ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }), null);
  assert.equal(classifyMedia409(409, { 'X-Ghostmetal-State': 'media_cache_miss' }, JSON.stringify({ error: { missing_uuids: [UUID1] } }))?.kind, 'media_cache_miss');
  assert.equal(classifyMedia409(409, {}, JSON.stringify({ error: { code: 'media_uuid_unsupported' } }))?.kind, 'media_uuid_unsupported');
  assert.equal(classifyMedia409(409, {}, JSON.stringify({ error: { code: 'other_conflict' } })), null);
});

test('media UUID lifecycle: warm -> null ref -> 409 media_cache_miss retry -> 200', async () => {
  const sent = [];
  let turn = 0;
  const affinity = createAffinity(async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    turn++;
    if (turn === 3) {
      return new Response(
        JSON.stringify({ error: { code: 'media_cache_miss' }, missing_uuids: [UUID1] }),
        { status: 409, headers: { 'content-type': 'application/json', 'X-Ghostmetal-State': 'media_cache_miss' } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, { rustRpc: false });

  const messages = [{ role: 'user', content: [{ type: 'text', text: 'compare' }, IMG1, IMG2, VID1] }];

  // Turn 1: full data URLs + deterministic UUIDs -> HTTP 200 warms all three
  const r1 = await runCall(affinity, { sessionId: 'sess-media-1', model: 'deepseek-4.1', messages });
  assert.equal(r1.status, 200);
  assert.deepEqual(sent[0].messages[0].content[1], { ...IMG1, uuid: UUID1 });
  assert.deepEqual(sent[0].messages[0].content[2], { ...IMG2, uuid: UUID2 });
  assert.deepEqual(sent[0].messages[0].content[3], { ...VID1, uuid: VUUID1 });

  // Turn 2: warmed media replaced with null refs + same UUIDs
  const r2 = await runCall(affinity, { sessionId: 'sess-media-1', model: 'deepseek-4.1', messages });
  assert.equal(r2.status, 200);
  assert.deepEqual(sent[1].messages[0].content[1], { type: 'image_url', image_url: null, uuid: UUID1 });
  assert.deepEqual(sent[1].messages[0].content[2], { type: 'image_url', image_url: null, uuid: UUID2 });
  assert.deepEqual(sent[1].messages[0].content[3], { type: 'video_url', video_url: null, uuid: VUUID1 });

  // Turn 3: 409 media_cache_miss for UUID1 -> transparent retry sends full data for UUID1 only
  const r3 = await runCall(affinity, { sessionId: 'sess-media-1', model: 'deepseek-4.1', messages });
  assert.equal(r3.status, 200);
  assert.equal(sent.length, 4);
  assert.deepEqual(sent[3].messages[0].content[1], { ...IMG1, uuid: UUID1 });
  assert.deepEqual(sent[3].messages[0].content[2], { type: 'image_url', image_url: null, uuid: UUID2 });
  assert.deepEqual(sent[3].messages[0].content[3], { type: 'video_url', video_url: null, uuid: VUUID1 });

  // Model switch in same session starts with an isolated cold scope (full data URLs)
  const r4 = await runCall(affinity, { sessionId: 'sess-media-1', model: 'glm-5.3', messages });
  assert.equal(r4.status, 200);
  assert.deepEqual(sent[4].messages[0].content[1], { ...IMG1, uuid: UUID1 });
});

test('media UUID 409 media_uuid_unsupported falls back to full data URLs for session/model', async () => {
  const sent = [];
  let count = 0;
  const affinity = createAffinity(async (_url, init) => {
    sent.push(JSON.parse(init.body));
    count++;
    if (count === 2) {
      return new Response(
        JSON.stringify({ error: { code: 'media_uuid_unsupported', message: 'unsupported' } }),
        { status: 409, headers: { 'content-type': 'application/json', 'X-Ghostmetal-State': 'media_uuid_unsupported' } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, { rustRpc: false });

  const messages = [{ role: 'user', content: [IMG1] }];
  assert.equal((await runCall(affinity, { sessionId: 'sess-unsup', model: 'legacy-m', messages })).status, 200);
  assert.equal((await runCall(affinity, { sessionId: 'sess-unsup', model: 'legacy-m', messages })).status, 200);
  assert.equal(sent.length, 3);
  // Retry after 409 sends full data URL (no null)
  assert.equal(sent[2].messages[0].content[0].image_url.url, IMG1.image_url.url);
  assert.equal(sent[2].messages[0].content[0].uuid, undefined);

  // Subsequent turn also sends full data URL without null
  assert.equal((await runCall(affinity, { sessionId: 'sess-unsup', model: 'legacy-m', messages })).status, 200);
  assert.equal(sent[3].messages[0].content[0].image_url.url, IMG1.image_url.url);
});

test('media UUID retry is bounded to one attempt when retry also returns 409', async () => {
  let calls = 0;
  const affinity = createAffinity(async () => {
    calls++;
    return new Response(
      JSON.stringify({ error: { code: 'media_cache_miss', missing_uuids: [UUID1] } }),
      { status: 409, headers: { 'X-Ghostmetal-State': 'media_cache_miss' } },
    );
  }, { rustRpc: false });

  const resp = await runCall(affinity, {
    sessionId: 'sess-bounded',
    model: 'deepseek-4.1',
    messages: [{ role: 'user', content: [IMG1] }],
  });
  assert.equal(resp.status, 409);
  assert.equal(calls, 2);
});
