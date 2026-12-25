import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { secureStore } from '../../plugins/ghostmetal-account/secure-store.mjs';
import { apply as applyMemory, createRustMemoryStore } from '../../plugins/ghostmetal-memory/index.js';
import {
  readSystemProxy,
  resolvePolicy,
  rustProxyToWindowsSettings,
} from '../../plugins/ghostmetal-network-route/index.v2.mjs';
import { Library } from '../../plugins/ghostmetal-workbench/library/index.mjs';
import { SessionLibraries } from '../../plugins/ghostmetal-workbench/session-library.mjs';
import { createAffinity } from '../../plugins/ghostmetal-cache-affinity/index.v4.mjs';
import { sanitizedChildEnv } from '../../plugins/ghostmetal-assurance/security.mjs';
import { dedupeNestedNodeModules, pruneNonRuntimeNodeModules, stageTauriResources } from '../../scripts/tauri/stage-resources.mjs';
import {
  injectTauriPtyBridge,
  readStartupToken,
  startSidecarBridge,
} from '../../scripts/tauri/sidecar-entry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function tempDir(t, prefix = 'gm-rust-cutover-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw.trim() ? JSON.parse(raw) : null;
}

async function startMockRustRpcServer(t, handlers) {
  const token = `rust-rpc-test-${crypto.randomBytes(16).toString('hex')}`;
  const requests = [];
  const sockets = new Set();

  const server = http.createServer(async (req, res) => {
    try {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${token}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'UNAUTHORIZED', message: 'Invalid RPC token' }));
        return;
      }

      const urlPath = (req.url || '/').split('?')[0];
      const body = await readJsonBody(req);
      requests.push({ method: req.method, path: urlPath, body });

      const handler = handlers[urlPath];
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'NOT_FOUND', message: `No mock handler for ${urlPath}` }));
        return;
      }
      await handler(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'INTERNAL_ERROR', message: err.message }));
      } else if (!res.destroyed) {
        res.destroy();
      }
    }
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;

  t.after(async () => {
    server.closeAllConnections?.();
    for (const s of sockets) {
      if (!s.destroyed) s.destroy();
    }
    sockets.clear();
    await new Promise((resolve) => server.close(() => resolve()));
  });

  return { url, token, requests };
}

function withRustRpcEnv(t, url, token) {
  const prevUrl = process.env.GM_RUST_RPC_URL;
  const prevToken = process.env.GM_RUST_RPC_TOKEN;
  process.env.GM_RUST_RPC_URL = url;
  process.env.GM_RUST_RPC_TOKEN = token;
  t.after(() => {
    if (prevUrl === undefined) delete process.env.GM_RUST_RPC_URL;
    else process.env.GM_RUST_RPC_URL = prevUrl;
    if (prevToken === undefined) delete process.env.GM_RUST_RPC_TOKEN;
    else process.env.GM_RUST_RPC_TOKEN = prevToken;
  });
}

test('secureStore routes read/write/remove through /rpc/vault/* when GM_RUST_RPC_URL and GM_RUST_RPC_TOKEN are set', async (t) => {
  const dir = await tempDir(t, 'gm-vault-rpc-');
  const keyFile = path.join(dir, 'credentials', 'ghostmetal.dpapi');
  const vault = new Map();

  const mock = await startMockRustRpcServer(t, {
    '/rpc/vault/set': (_req, res, body) => {
      vault.set(body.keyPath, body.value);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
    '/rpc/vault/get': (_req, res, body) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ value: vault.get(body.keyPath) ?? null }));
    },
    '/rpc/vault/delete': (_req, res, body) => {
      vault.delete(body.keyPath);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
  });

  withRustRpcEnv(t, mock.url, mock.token);

  const store = secureStore(keyFile);
  assert.equal(await store.read(), undefined);
  await store.write('gm1_synthetic_AAAAAAAAAAA');
  assert.equal(await store.read(), 'gm1_synthetic_AAAAAAAAAAA');
  await store.remove();
  assert.equal(await store.read(), undefined);

  assert.deepEqual(
    mock.requests.map((r) => r.path),
    ['/rpc/vault/get', '/rpc/vault/set', '/rpc/vault/get', '/rpc/vault/delete', '/rpc/vault/get'],
  );
  assert.equal(mock.requests[1].body.keyPath, path.resolve(keyFile));
  assert.equal(mock.requests[1].body.value, 'gm1_synthetic_AAAAAAAAAAA');
  await assert.rejects(fs.access(keyFile), { code: 'ENOENT' });

  // Error mapping: non-OWNER_REQUIRED maps to STORE_UNAVAILABLE, OWNER_REQUIRED is preserved
  const failingMock = await startMockRustRpcServer(t, {
    '/rpc/vault/get': (_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'KEYRING_LOCKED', message: 'internal detail' }));
    },
    '/rpc/vault/set': (_req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'OWNER_REQUIRED', message: 'OWNER_REQUIRED' }));
    },
  });
  const failingStore = secureStore(keyFile, {
    rustRpc: { url: failingMock.url, token: failingMock.token },
  });
  await assert.rejects(failingStore.read(), /^Error: STORE_UNAVAILABLE$/);
  await assert.rejects(failingStore.write('gm1_synthetic_AAAAAAAAAAA'), /^Error: OWNER_REQUIRED$/);
});

test('ghostmetal-memory createRustMemoryStore and apply route operations through /rpc/memory/*', async (t) => {
  const dir = await tempDir(t, 'gm-mem-rpc-');
  const dbPath = path.join(dir, 'memory.sqlite');
  const projectDir = path.join(dir, 'project');
  await fs.mkdir(projectDir, { recursive: true });

  const records = new Map();
  const processed = new Set();

  const mock = await startMockRustRpcServer(t, {
    '/rpc/memory/put': (_req, res, body) => {
      const inp = body.input;
      const rec = {
        id: `mem-${records.size + 1}`,
        key: inp.key,
        text: inp.text,
        category: inp.category,
        scope: inp.scope,
        project: inp.scope === 'global' ? '' : (inp.project || ''),
        keywords: inp.keywords || [],
        source: inp.source,
        confidence: inp.confidence ?? 1,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
      };
      records.set(rec.id, rec);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rec));
    },
    '/rpc/memory/search': (_req, res, body) => {
      const q = String(body.query || '').toLowerCase();
      const hits = [...records.values()].filter((r) =>
        (r.scope === 'global' || r.project === (body.project || ''))
        && (r.text.toLowerCase().includes(q) || r.key.toLowerCase().includes(q)),
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(hits.slice(0, body.limit ?? 6)));
    },
    '/rpc/memory/list': (_req, res, body) => {
      const hits = [...records.values()].filter((r) =>
        (r.scope === 'global' || r.project === (body.project || ''))
        && (!body.scope || r.scope === body.scope),
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(hits.slice(0, body.limit ?? 50)));
    },
    '/rpc/memory/delete': (_req, res, body) => {
      const existing = records.get(body.id);
      const deleted = Boolean(existing && (!body.scope || existing.scope === body.scope));
      if (deleted) records.delete(body.id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(deleted));
    },
    '/rpc/memory/status': (_req, res) => {
      const vals = [...records.values()];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        applicationId: 1196240205,
        userVersion: 1,
        total: vals.length,
        global: vals.filter((r) => r.scope === 'global').length,
        project: vals.filter((r) => r.scope === 'project').length,
        processedSources: processed.size,
      }));
    },
    '/rpc/memory/is-processed': (_req, res, body) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(processed.has(body.sourceId)));
    },
    '/rpc/memory/mark-processed': (_req, res, body) => {
      processed.add(body.sourceId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    },
  });

  withRustRpcEnv(t, mock.url, mock.token);

  // Direct store test
  const store = createRustMemoryStore({ databasePath: dbPath });
  const saved = await store.put({
    key: 'style.concise',
    text: 'Keep responses concise and factual.',
    category: 'preference',
    scope: 'global',
    keywords: ['concise'],
    source: { sessionId: 's1', eventId: 'e1', quote: 'remember concise responses' },
  });
  assert.equal(saved.id, 'mem-1');
  assert.equal((await store.search({ query: 'concise' })).length, 1);
  assert.equal((await store.list()).length, 1);
  assert.deepEqual(await store.stats(), { records: 1, global: 1, project: 0, processed: 0 });
  assert.deepEqual(await store.forget({ id: saved.id, scope: 'global' }), { deleted: true });
  assert.deepEqual(await store.stats(), { records: 0, global: 0, project: 0, processed: 0 });

  // Plugin apply() integration test
  const events = new Map();
  const tools = new Map();
  const disposers = [];
  const ctx = {
    on(name, cb) { events.set(name, cb); },
    effect(setup) { const d = setup(); disposers.push(d); return d; },
    tools: { register(def) { tools.set(def.name, def); } },
    systemPrompt: { section() {} },
    logger: { warn() {} },
    llm: { async *stream() {} },
  };
  applyMemory(ctx, { databasePath: dbPath });
  t.after(() => Promise.all(disposers.map((d) => d())));

  const session = { id: 'sess-rust-mem', header: { cwd: projectDir } };
  const exec = { agent: { session }, signal: new AbortController().signal };
  const humanMsg = { id: 'm-1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Please remember: use TypeScript strict mode.' }] };
  await events.get('agent/pre-step')(
    { agent: { session }, messages: [humanMsg], turn: 1, step: 1, signal: exec.signal },
    async () => ({ kind: 'enter', messages: [humanMsg] }),
  );

  const remRes = JSON.parse((await tools.get('memory_remember').execute({
    key: 'ts.strict',
    text: 'Always enable TypeScript strict mode.',
    source_quote: 'use TypeScript strict mode',
    scope: 'project',
  }, exec)).text);
  assert.equal(remRes.saved, true);

  const statusRes = JSON.parse((await tools.get('memory_status').execute({}, exec)).text);
  assert.equal(statusRes.enabled, true);
  assert.deepEqual(statusRes.counts, { records: 1, global: 0, project: 1, processed: 0 });

  const searchRes = JSON.parse((await tools.get('memory_search').execute({ query: 'strict' }, exec)).text);
  assert.equal(searchRes.records.length, 1);
  assert.equal(searchRes.records[0].key, 'ts.strict');

  // Ensure no local JS SQLite memory file was created
  await assert.rejects(fs.access(dbPath), { code: 'ENOENT' });
});

test('SessionLibraries.search falls back to /rpc/workspace/search when Rust RPC is active without SQLite index', async (t) => {
  const dir = await tempDir(t, 'gm-ws-rpc-');
  const ws = path.join(dir, 'workspace');
  const dataDir = path.join(dir, 'state');
  await fs.mkdir(ws, { recursive: true });
  const targetFile = path.join(ws, 'main.rs');
  await fs.writeFile(targetFile, 'fn rust_workspace_needle() {}\n');

  const mock = await startMockRustRpcServer(t, {
    '/rpc/workspace/search': (_req, res, body) => {
      assert.equal(body.query, 'rust_workspace_needle');
      assert.equal(body.maxResults, 5);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        matches: [{
          path: targetFile,
          relativePath: 'main.rs',
          line: 1,
          snippet: 'fn rust_workspace_needle() {}',
          score: 130.9,
        }],
        scannedFiles: 1,
        skippedFiles: 0,
        elapsedMs: 3,
        truncated: false,
      }));
    },
  });

  withRustRpcEnv(t, mock.url, mock.token);

  const session = { id: 'ws-sess-1', header: { cwd: ws } };
  const pool = new SessionLibraries({
    Library,
    dataDir,
    workspaces: () => [{ path: ws, sessionIds: [session.id] }],
  });
  t.after(() => pool.close());

  const res = await pool.search(session, { query: 'rust_workspace_needle', limit: 5 });
  assert.equal(res.mode, 'rust-workspace');
  assert.equal(res.engine, 'rust');
  assert.deepEqual(res.warnings, []);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].path, targetFile);
  assert.equal(res.results[0].line, 1);
  assert.equal(res.results[0].snippet, 'fn rust_workspace_needle() {}');
  assert.equal(res.results[0].text, 'fn rust_workspace_needle() {}');
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].path, '/rpc/workspace/search');
});

test('ghostmetal-cache-affinity routes streaming chat through /rpc/transport/chat-stream, translates events, and calls /rpc/transport/cancel on abort', async (t) => {
  let cancelCalls = 0;
  let lastStreamReq = null;
  let holdStreamResolve;

  const mock = await startMockRustRpcServer(t, {
    '/rpc/transport/chat-stream': async (_req, res, body) => {
      lastStreamReq = body;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (body.bodyJson?.messages?.[0]?.content === 'trigger-unknown') {
        res.write(`data: ${JSON.stringify({
          type: 'error',
          code: 'TRANSPORT_OUTCOME_UNKNOWN',
          message: 'Upstream closed mid-stream',
          partialText: 'part',
          partialReasoning: '',
          outcomeUnknown: true,
        })}\n\n`);
        res.end();
        return;
      }
      if (body.bodyJson?.messages?.[0]?.content === 'trigger-hang') {
        res.write(`data: ${JSON.stringify({ type: 'textDelta', text: 'first ' })}\n\n`);
        await new Promise((resolve) => { holdStreamResolve = resolve; });
        res.end();
        return;
      }

      res.write(`data: ${JSON.stringify({ type: 'reasoningDelta', text: 'thinking...' })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'textDelta', text: 'Hello ' })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'textDelta', text: 'Rust!' })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'finish', finishReason: 'stop' })}\n\n`);
      res.end();
    },
    '/rpc/transport/cancel': (_req, res, body) => {
      cancelCalls++;
      holdStreamResolve?.();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ cancelled: true, requestId: body.requestId }));
    },
  });

  withRustRpcEnv(t, mock.url, mock.token);

  let fallbackCalled = 0;
  const affinity = createAffinity(async () => {
    fallbackCalled++;
    return new Response('fallback');
  });

  // 1. Normal streaming request routed through Rust transport
  const chunks = [];
  const stream = affinity.stream(
    { provider: 'ghostmetal', model: 'glm-5.3', sessionId: 'sess-transport-1' },
    () => ({
      async *[Symbol.asyncIterator]() {
        const res = await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer gm1_synthetic_AAAAAAAAAAA' },
          body: JSON.stringify({
            model: 'glm-5.3',
            stream: true,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        });
        const text = await res.text();
        chunks.push(text);
        yield text;
      },
    }),
  );
  for await (const item of stream) assert.ok(item.includes('data: [DONE]'));

  assert.equal(fallbackCalled, 0);
  assert.equal(lastStreamReq.endpoint, 'https://api.ghostmetal.io/v1/chat/completions');
  assert.equal(lastStreamReq.apiKey, 'gm1_synthetic_AAAAAAAAAAA');
  assert.equal(lastStreamReq.affinity.enabled, true);
  assert.equal(lastStreamReq.affinity.sessionId, 'sess-transport-1');
  assert.ok(lastStreamReq.affinity.promptCacheKey.startsWith('gm-'));
  assert.equal(lastStreamReq.headers.authorization, undefined);

  const sseText = chunks[0];
  assert.match(sseText, /"reasoning_content":"thinking\.\.\."/);
  assert.match(sseText, /"content":"Hello "/);
  assert.match(sseText, /"content":"Rust!"/);
  assert.match(sseText, /"completion_tokens":5/);
  assert.match(sseText, /"finish_reason":"stop"/);
  assert.match(sseText, /data: \[DONE\]/);

  // 2. Error { code: "TRANSPORT_OUTCOME_UNKNOWN" } aborts/errors stream with code preserved
  await assert.rejects(async () => {
    const s = affinity.stream(
      { provider: 'ghostmetal', model: 'glm-5.3', sessionId: 'sess-transport-2' },
      () => ({
        async *[Symbol.asyncIterator]() {
          const res = await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: 'Bearer gm1_synthetic_AAAAAAAAAAA' },
            body: JSON.stringify({
              model: 'glm-5.3',
              stream: true,
              messages: [{ role: 'user', content: 'trigger-unknown' }],
            }),
          });
          yield await res.text();
        },
      }),
    );
    for await (const _ of s) {}
  }, (err) => err.code === 'TRANSPORT_OUTCOME_UNKNOWN' && /Upstream closed mid-stream/.test(err.message));

  // 3. AbortController.abort() immediately invokes /rpc/transport/cancel
  const ac = new AbortController();
  await assert.rejects(async () => {
    const s = affinity.stream(
      { provider: 'ghostmetal', model: 'glm-5.3', sessionId: 'sess-transport-3' },
      () => ({
        async *[Symbol.asyncIterator]() {
          const res = await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions', {
            method: 'POST',
            signal: ac.signal,
            headers: { Authorization: 'Bearer gm1_synthetic_AAAAAAAAAAA' },
            body: JSON.stringify({
              model: 'glm-5.3',
              stream: true,
              messages: [{ role: 'user', content: 'trigger-hang' }],
            }),
          });
          const reader = res.body.getReader();
          const first = await reader.read();
          assert.equal(first.done, false);
          ac.abort(new Error('user cancelled'));
          while (!(await reader.read()).done) {}
        },
      }),
    );
    for await (const _ of s) {}
  });
  // Allow fire-and-forget cancel RPC to complete
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(cancelCalls >= 1, `expected /rpc/transport/cancel to be called, got ${cancelCalls}`);
});

test('ghostmetal-cache-affinity Rust RPC path warms media UUIDs, retries 409 media_cache_miss, and surfaces 400 X-Ghostmetal-State', async (t) => {
  const requests = [];
  let missOnce = true;

  const mock = await startMockRustRpcServer(t, {
    '/rpc/transport/chat-stream': (_req, res, body) => {
      requests.push(body.bodyJson);
      const firstText = body.bodyJson?.messages?.[0]?.content?.[0]?.text;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (firstText === 'trigger-ctx-400') {
        res.write(`data: ${JSON.stringify({
          type: 'error',
          code: 'HTTP_400',
          status: 400,
          ghostmetalState: 'context_length_exceeded',
          rawBody: JSON.stringify({ error: { message: 'too long' } }),
          message: 'Upstream returned HTTP 400 [state: context_length_exceeded]: too long',
          partialText: '',
          partialReasoning: '',
          outcomeUnknown: false,
        })}\n\n`);
        res.end();
        return;
      }
      if (firstText === 'trigger-miss' && missOnce) {
        missOnce = false;
        const uuid = body.bodyJson.messages[0].content[1].uuid;
        res.write(`data: ${JSON.stringify({
          type: 'error',
          code: 'HTTP_409',
          status: 409,
          ghostmetalState: 'media_cache_miss',
          rawBody: JSON.stringify({ error: { code: 'media_cache_miss' }, missing_uuids: [uuid] }),
          message: 'Upstream returned HTTP 409 [state: media_cache_miss]',
          partialText: '',
          partialReasoning: '',
          outcomeUnknown: false,
        })}\n\n`);
        res.end();
        return;
      }
      res.write(': keepalive\n\n');
      res.write(`data: ${JSON.stringify({ type: 'responseStarted', status: 200 })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'textDelta', text: 'ok' })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'finish', finishReason: 'stop' })}\n\n`);
      res.end();
    },
  });

  withRustRpcEnv(t, mock.url, mock.token);
  const affinity = createAffinity(async () => { throw new Error('unexpected node fetch fallback'); });
  const img = { type: 'image_url', image_url: { url: 'data:image/png;base64,cnVzdGltZw==' } };

  const call = async (messages) => {
    let resp;
    const s = affinity.stream({ provider: 'ghostmetal', model: 'deepseek-4.1', sessionId: 'sess-rust-media' }, () => ({
      async *[Symbol.asyncIterator]() {
        resp = await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer gm1_synthetic_AAAAAAAAAAA' },
          body: JSON.stringify({ model: 'deepseek-4.1', stream: true, messages }),
        });
        yield resp;
      },
    }));
    for await (const _ of s) {}
    return resp;
  };

  // Turn 1: full data URL + uuid -> responseStarted warms UUID
  const r1 = await call([{ role: 'user', content: [{ type: 'text', text: 'hi' }, img] }]);
  assert.equal(r1.status, 200);
  const t1 = await r1.text();
  assert.match(t1, /"content":"ok"/);
  assert.doesNotMatch(t1, /responseStarted/);
  const uuid = requests[0].messages[0].content[1].uuid;
  assert.match(uuid, /^[a-f0-9]{64}$/);
  assert.equal(requests[0].messages[0].content[1].image_url.url, img.image_url.url);

  // Turn 2: null ref sent, 409 media_cache_miss triggers transparent single retry with full data URL
  const r2 = await call([{ role: 'user', content: [{ type: 'text', text: 'trigger-miss' }, img] }]);
  assert.equal(r2.status, 200);
  assert.match(await r2.text(), /"content":"ok"/);
  assert.equal(requests[1].messages[0].content[1].image_url, null);
  assert.equal(requests[1].messages[0].content[1].uuid, uuid);
  assert.equal(requests[2].messages[0].content[1].image_url.url, img.image_url.url);
  assert.equal(requests[2].messages[0].content[1].uuid, uuid);

  // Turn 3: HTTP 400 with X-Ghostmetal-State: context_length_exceeded returned as real 400 Response
  const r3 = await call([{ role: 'user', content: [{ type: 'text', text: 'trigger-ctx-400' }] }]);
  assert.equal(r3.status, 400);
  assert.equal(r3.headers.get('x-ghostmetal-state'), 'context_length_exceeded');
  assert.match(await r3.text(), /too long/);
});

test('sanitizedChildEnv strips GM_RUST_RPC_TOKEN and GM_SIDECAR_TOKEN', () => {
  const source = {
    PATH: '/usr/bin',
    GM_RUST_RPC_URL: 'http://127.0.0.1:4567',
    GM_RUST_RPC_TOKEN: 'secret-rust-rpc-token',
    GM_SIDECAR_TOKEN: 'secret-sidecar-token',
  };
  const env = sanitizedChildEnv({
    GM_RUST_RPC_TOKEN: 'should-still-strip',
    GM_SIDECAR_TOKEN: 'should-still-strip-2',
    SAFE_VAR: 'ok',
  }, { source });

  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.SAFE_VAR, 'ok');
  assert.equal(env.GM_RUST_RPC_TOKEN, undefined);
  assert.equal(env.GM_SIDECAR_TOKEN, undefined);
});

test('stageTauriResources strips node-pty and records retiredPackages in tauri-staging-receipt.json', async (t) => {
  const dir = await tempDir(t, 'gm-stage-retire-');
  const fakeRoot = path.join(dir, 'repo');
  const candidateDir = path.join(fakeRoot, '.build/runtime/cand1');
  const outputDir = path.join(fakeRoot, '.build/tauri-resources/cand1');

  const realOverlay = JSON.parse(await fs.readFile(path.join(ROOT, 'patches/runtime-overlay.json'), 'utf8'));
  const syntheticOverlay = structuredClone(realOverlay);
  await fs.mkdir(path.join(fakeRoot, 'patches'), { recursive: true });
  await fs.mkdir(path.join(fakeRoot, 'scripts/tauri'), { recursive: true });
  await fs.copyFile(path.join(ROOT, 'scripts/tauri/sidecar-entry.mjs'), path.join(fakeRoot, 'scripts/tauri/sidecar-entry.mjs'));

  const candidateNm = path.join(candidateDir, 'node_modules');
  await fs.mkdir(candidateNm, { recursive: true });
  for (const pkg of syntheticOverlay.packages) {
    const pkgDir = path.join(candidateNm, pkg.name);
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version }));
    for (const file of pkg.files) {
      const dst = path.join(pkgDir, file.path);
      await fs.mkdir(path.dirname(dst), { recursive: true });
      const content = Buffer.from(`// synthetic ${pkg.name}@${pkg.version} ${file.path}\n`, 'utf8');
      await fs.writeFile(dst, content);
      file.afterSha256 = crypto.createHash('sha256').update(content).digest('hex');
    }
  }
  // Include Electron-only node-pty and redundant/retired packages in candidate node_modules
  await fs.mkdir(path.join(candidateNm, 'node-pty/build/Release'), { recursive: true });
  await fs.writeFile(path.join(candidateNm, 'node-pty/package.json'), JSON.stringify({ name: 'node-pty', version: '1.0.0' }));
  await fs.writeFile(path.join(candidateNm, 'node-pty/build/Release/pty.node'), 'fake-native-binary');
  const nativeLoPkg = `@deepseek-ai/libreoffice-kit-${process.platform}-${process.arch}`;
  await fs.mkdir(path.join(candidateNm, nativeLoPkg), { recursive: true });
  await fs.writeFile(path.join(candidateNm, nativeLoPkg, 'package.json'), JSON.stringify({ name: nativeLoPkg, version: '1.0.0' }));
  await fs.mkdir(path.join(candidateNm, '@deepseek-ai/libreoffice-kit-wasm'), { recursive: true });
  await fs.writeFile(path.join(candidateNm, '@deepseek-ai/libreoffice-kit-wasm/package.json'), JSON.stringify({ name: '@deepseek-ai/libreoffice-kit-wasm', version: '1.0.0' }));
  await fs.mkdir(path.join(candidateNm, '@deepseek-ai/dsh-experimental-inspector'), { recursive: true });
  await fs.writeFile(path.join(candidateNm, '@deepseek-ai/dsh-experimental-inspector/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-experimental-inspector', version: '1.0.0' }));
  await fs.mkdir(path.join(candidateNm, '@napi-rs/keyring-win32-x64-msvc'), { recursive: true });
  await fs.writeFile(path.join(candidateNm, '@napi-rs/keyring-win32-x64-msvc/package.json'), JSON.stringify({ name: '@napi-rs/keyring-win32-x64-msvc', version: '1.0.0' }));

  await fs.writeFile(path.join(fakeRoot, 'patches/runtime-overlay.json'), JSON.stringify(syntheticOverlay, null, 2));
  await fs.mkdir(path.join(candidateDir, 'plugins/demo'), { recursive: true });
  await fs.writeFile(path.join(candidateDir, 'plugins/demo/index.mjs'), 'export const ok = true;\n');
  await fs.writeFile(path.join(candidateDir, 'package.json'), JSON.stringify({ name: 'candidate', private: true }));
  await fs.writeFile(path.join(candidateDir, 'staging-receipt.json'), JSON.stringify({
    schema: 1,
    status: 'RUNTIME_CANDIDATE_STAGED',
    pluginsIncluded: true,
  }));

  const { receipt } = await stageTauriResources('cand1', {
    root: fakeRoot,
    candidateDir,
    outputDir,
    scopeRoot: path.join(fakeRoot, '.build'),
  });

  await assert.rejects(fs.access(path.join(outputDir, 'runtime/node_modules/node-pty')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(outputDir, 'runtime/node_modules/@deepseek-ai/libreoffice-kit-wasm')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(outputDir, 'runtime/node_modules/@deepseek-ai/dsh-experimental-inspector')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(outputDir, 'runtime/node_modules/@napi-rs/keyring-win32-x64-msvc')), { code: 'ENOENT' });
  await fs.access(path.join(outputDir, 'runtime/node_modules', nativeLoPkg, 'package.json'));
  assert.deepEqual(receipt.retiredPackages, {
    'node-pty': 'retired_in_tauri_v2',
    '@deepseek-ai/libreoffice-kit-wasm': 'redundant_with_native_libreoffice_kit',
    '@deepseek-ai/dsh-experimental-inspector': 'unused_experimental_inspector',
    '@napi-rs/keyring-win32-x64-msvc': 'replaced_by_rust_vault',
  });

  // Without a native platform LibreOffice kit, the WASM fallback stays staged.
  await fs.rm(path.join(candidateNm, nativeLoPkg), { recursive: true, force: true });
  const outputDirWasm = path.join(fakeRoot, '.build/tauri-resources/cand2');
  const { receipt: wasmReceipt } = await stageTauriResources('cand2', {
    root: fakeRoot,
    candidateDir,
    outputDir: outputDirWasm,
    scopeRoot: path.join(fakeRoot, '.build'),
  });
  await fs.access(path.join(outputDirWasm, 'runtime/node_modules/@deepseek-ai/libreoffice-kit-wasm/package.json'));
  assert.equal(wasmReceipt.retiredPackages['@deepseek-ai/libreoffice-kit-wasm'], undefined);
});

test('sidecar-entry readStartupToken extracts rustRpcUrl/rustRpcToken, scrubs GM_RUST_RPC_TOKEN, and injects __GM_TAURI_PTY__ on HTML root', async (t) => {
  // 1. Stdin JSON extraction + env scrubbing
  const env = { GM_RUST_RPC_TOKEN: 'env-rust-token-should-scrub' };
  const stdin = Readable.from([JSON.stringify({
    token: 'sidecar-tok-1',
    rustRpcUrl: 'http://127.0.0.1:49999',
    rustRpcToken: 'stdin-rust-token',
  }) + '\n']);
  const startup = await readStartupToken({ env, stdin });
  assert.equal(startup.token, 'sidecar-tok-1');
  assert.equal(startup.rustRpcUrl, 'http://127.0.0.1:49999');
  assert.equal(startup.rustRpcToken, 'stdin-rust-token');
  assert.equal(env.GM_RUST_RPC_TOKEN, undefined);

  // 2. HTML root proxy injects window.__GM_TAURI_PTY__ and updates Content-Length
  const rawHtml = '<!doctype html><html><head><title>App</title></head><body><div>hi</div></body></html>';
  const upstream = http.createServer((req, res) => {
    if (req.url === '/') {
      const buf = Buffer.from(rawHtml, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(buf.length),
      });
      res.end(buf);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(() => resolve())));

  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
  const sidecarToken = 'sidecar-bridge-token-123';
  const bridge = await startSidecarBridge({ token: sidecarToken, upstreamUrl });
  t.after(() => bridge.close());

  const res = await fetch(`http://127.0.0.1:${bridge.port}/`, {
    headers: { Authorization: `Bearer ${sidecarToken}` },
  });
  assert.equal(res.status, 200);
  const htmlOut = await res.text();
  assert.match(htmlOut, /window\.__GM_TAURI_PTY__/);
  assert.match(htmlOut, /window\.__TAURI__/);
  assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(htmlOut, 'utf8'));
  assert.equal(injectTauriPtyBridge(htmlOut), htmlOut);
});

test('rustProxyToWindowsSettings and readSystemProxy map /rpc/proxy/system responses without PowerShell', async (t) => {
  assert.deepEqual(
    resolvePolicy(rustProxyToWindowsSettings({ enabled: false, mode: 'direct', bypass: [] }), {}),
    { mode: 'direct', http: null, https: null, bypass: [] },
  );
  assert.deepEqual(
    resolvePolicy(
      rustProxyToWindowsSettings({
        enabled: false,
        mode: 'pac_not_supported',
        autoConfigUrl: 'http://127.0.0.1/proxy.pac',
        bypass: [],
      }),
      {},
    ),
    { mode: 'pac_not_supported', http: null, https: null, bypass: [] },
  );
  assert.deepEqual(
    resolvePolicy(
      rustProxyToWindowsSettings({
        enabled: true,
        mode: 'windows_proxy',
        http: 'http://127.0.0.1:8080',
        https: 'http://127.0.0.1:8443',
        socks: null,
        bypass: ['localhost', '<local>'],
      }),
      {},
    ),
    {
      mode: 'windows_proxy',
      http: 'http://127.0.0.1:8080/',
      https: 'http://127.0.0.1:8443/',
      bypass: ['localhost', '<local>'],
    },
  );
  assert.deepEqual(
    resolvePolicy(
      rustProxyToWindowsSettings({
        enabled: true,
        mode: 'windows_proxy',
        http: 'socks5://127.0.0.1:1080',
        https: 'socks5://127.0.0.1:1080',
        socks: 'socks5://127.0.0.1:1080',
        bypass: ['127.0.0.1'],
      }),
      {},
    ),
    {
      mode: 'windows_proxy',
      http: 'socks5://127.0.0.1:1080',
      https: 'socks5://127.0.0.1:1080',
      bypass: ['127.0.0.1'],
    },
  );

  const mock = await startMockRustRpcServer(t, {
    '/rpc/proxy/system': (req, res) => {
      assert.equal(req.method, 'GET');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        enabled: true,
        mode: 'windows_proxy',
        http: 'http://127.0.0.1:7890',
        https: 'http://127.0.0.1:7890',
        socks: null,
        bypass: ['localhost', '*.local'],
        autoConfigUrl: null,
        rawProxyServer: '127.0.0.1:7890',
      }));
    },
  });

  const sys = await readSystemProxy({ rustRpc: { url: mock.url, token: mock.token } });
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].path, '/rpc/proxy/system');
  assert.equal(sys.ProxyEnable, 1);
  assert.equal(sys.ProxyServer, '127.0.0.1:7890');
  assert.equal(sys.ProxyOverride, 'localhost;*.local');
});

test('pruneNonRuntimeNodeModules strips declarations, maps, markdown, and compiled src/*.ts while preserving runtime and license files', async (t) => {
  const dir = await tempDir(t, 'gm-prune-nm-');
  const nm = path.join(dir, 'node_modules');

  // Package 1: compiled lib/, has .d.ts, .map, .md, LICENSE, and src/*.ts
  const compiledPkg = path.join(nm, '@scope/compiled-pkg');
  await fs.mkdir(path.join(compiledPkg, 'lib'), { recursive: true });
  await fs.mkdir(path.join(compiledPkg, 'src'), { recursive: true });
  await fs.writeFile(path.join(compiledPkg, 'package.json'), JSON.stringify({ name: '@scope/compiled-pkg', main: './lib/index.js' }));
  await fs.writeFile(path.join(compiledPkg, 'LICENSE.md'), 'MIT License');
  await fs.writeFile(path.join(compiledPkg, 'README.md'), '# Docs');
  await fs.writeFile(path.join(compiledPkg, 'lib/index.js'), 'export const x = 1;\n');
  await fs.writeFile(path.join(compiledPkg, 'lib/index.d.ts'), 'export declare const x: number;\n');
  await fs.writeFile(path.join(compiledPkg, 'lib/index.js.map'), '{"version":3}');
  await fs.writeFile(path.join(compiledPkg, 'src/index.ts'), 'export const x: number = 1;\n');
  await fs.writeFile(path.join(compiledPkg, 'tsconfig.tsbuildinfo'), '{}');

  // Package 2: exports .ts directly (like zod / eventsource), src/*.ts must NOT be pruned
  const tsEntryPkg = path.join(nm, 'ts-entry-pkg');
  await fs.mkdir(path.join(tsEntryPkg, 'lib'), { recursive: true });
  await fs.mkdir(path.join(tsEntryPkg, 'src'), { recursive: true });
  await fs.writeFile(path.join(tsEntryPkg, 'package.json'), JSON.stringify({ name: 'ts-entry-pkg', exports: { '.': './src/index.ts' } }));
  await fs.writeFile(path.join(tsEntryPkg, 'src/index.ts'), 'export const y = 2;\n');
  await fs.writeFile(path.join(tsEntryPkg, 'lib/index.d.mts'), 'export declare const y: number;\n');

  // Protected relative path even if extension looks prunable
  const protectedPath = '@scope/compiled-pkg/lib/keep.md';
  await fs.writeFile(path.join(nm, protectedPath), 'keep me');

  const res = await pruneNonRuntimeNodeModules(nm, { protectedRelPaths: new Set([protectedPath]) });
  assert.ok(res.prunedCount >= 5);
  assert.ok(res.prunedBytes > 0);

  // Kept
  await fs.access(path.join(compiledPkg, 'package.json'));
  await fs.access(path.join(compiledPkg, 'LICENSE.md'));
  await fs.access(path.join(compiledPkg, 'lib/index.js'));
  await fs.access(path.join(nm, protectedPath));
  await fs.access(path.join(tsEntryPkg, 'src/index.ts'));

  // Removed
  await assert.rejects(fs.access(path.join(compiledPkg, 'README.md')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(compiledPkg, 'lib/index.d.ts')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(compiledPkg, 'lib/index.js.map')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(compiledPkg, 'src/index.ts')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(compiledPkg, 'tsconfig.tsbuildinfo')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(tsEntryPkg, 'lib/index.d.mts')), { code: 'ENOENT' });
});

test('dedupeNestedNodeModules removes compatible nested duplicates while preserving major mismatches and protected paths', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-dedupe-test-'));
  t.after(async () => {
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  const nmDir = path.join(tempRoot, 'node_modules');
  const writePkg = async (relDir, name, version, extraFiles = {}) => {
    const dir = path.join(nmDir, relDir);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name, version }, null, 2), 'utf8');
    await fs.writeFile(path.join(dir, 'index.js'), 'export default 1;\n', 'utf8');
    for (const [fileRel, content] of Object.entries(extraFiles)) {
      const target = path.join(dir, fileRel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
    }
    return dir;
  };

  await writePkg('zod', 'zod', '4.6.7');
  const dupZod = await writePkg(path.join('pkg-a', 'node_modules', 'zod'), 'zod', '4.6.6', {
    'sub/helper.js': 'export const ok = true;\n',
  });
  const majorMismatchZod = await writePkg(path.join('pkg-b', 'node_modules', 'zod'), 'zod', '3.23.0');
  const protectedZod = await writePkg(path.join('pkg-c', 'node_modules', 'zod'), 'zod', '4.6.5', {
    'overlay/patch.js': 'export const patched = true;\n',
  });

  const result = await dedupeNestedNodeModules(nmDir, {
    protectedRelPaths: new Set(['pkg-c/node_modules/zod/overlay/patch.js']),
  });

  assert.equal(result.dedupedPackages, 1);
  assert.ok(result.dedupedFiles >= 3);
  assert.ok(result.dedupedBytes > 0);
  await assert.rejects(fs.access(dupZod), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(nmDir, 'pkg-a', 'node_modules')), { code: 'ENOENT' });
  await fs.access(path.join(majorMismatchZod, 'package.json'));
  await fs.access(path.join(protectedZod, 'overlay/patch.js'));
});
