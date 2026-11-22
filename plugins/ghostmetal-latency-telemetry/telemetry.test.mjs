import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import dc from 'node:diagnostics_channel';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { Agent, fetch } from 'undici';
import { Stream } from 'openai/core/streaming';
import { scopedStream, startTelemetry } from './index.v2.mjs';

const publish = (event, payload) => dc.channel(`undici:request:${event}`).publish(payload);
const request = () => ({ method: 'POST', origin: 'https://api.ghostmetal.io', path: '/v1/chat/completions', headers: {}, contentLength: 123 });
const finish = kind => ({ type: 'finish', reason: { kind } });
const abort = () => new DOMException('Private text must not be recorded', 'AbortError');
const reset = () => Object.assign(new Error('Private text must not be recorded'), { code: 'ECONNRESET' });
const drain = async stream => { const out = []; for await (const chunk of stream) out.push(chunk); return out; };
function fixture(t, options = {}) {
  const context = new AsyncLocalStorage();
  const telemetry = startTelemetry({ ...options, readContext: () => context.getStore() });
  t.after(() => telemetry.dispose());
  const stream = (source, scope = { sessionId: 'synthetic', model: 'synthetic' }, observer = telemetry) => scopedStream(context, scope, source, observer);
  return { context, telemetry, stream };
}

for (const kind of ['stop', 'tool-calls', 'max-tokens']) {
  test(`typed ${kind} and full drain distinguish SDK cleanup from a failed model stream`, async t => {
    const { telemetry, stream } = fixture(t);
    const chunk = { type: 'text-delta', text: 'Private generated content' }, terminal = finish(kind);
    const output = await drain(stream(async function* () {
      const req = request(); publish('create', { request: req });
      publish('headers', { request: req, response: { statusCode: 200 } });
      yield chunk;
      // The SDK closes its underlying reader before the adapter yields typed finish.
      publish('error', { request: req, error: abort() });
      yield terminal;
    }));
    assert.deepEqual(output, [chunk, terminal]);
    assert.equal(output[0], chunk);
    const row = telemetry.records[0];
    assert.equal(row.status, 'completed');
    assert.equal(row.semanticStatus, 'completed');
    assert.equal(row.finishReason, kind);
    assert.equal(row.transportStatus, 'error');
    assert.equal(row.transportErrorCode, 20);
    assert.equal(row.code, 20);
    assert.equal(row.transportCleanupAfterFinish, true);
    assert.equal(row.attempt, 1);
    assert.ok(row.semanticElapsedMs >= 0);
    assert.equal(JSON.stringify(row).includes('Private'), false);
  });
}

test('genuine user cancellation cannot become completed even with a misleading stop chunk', async t => {
  const { telemetry, stream } = fixture(t);
  const controller = new AbortController();
  await drain(stream(async function* () {
    const req = request(); publish('create', { request: req });
    controller.abort();
    publish('error', { request: req, error: abort() });
    yield finish('stop');
  }, { sessionId: 'synthetic', model: 'synthetic', signal: controller.signal }));
  assert.equal(telemetry.records[0].status, 'aborted');
  assert.equal(telemetry.records[0].semanticStatus, 'aborted');
  assert.equal(telemetry.records[0].transportCleanupAfterFinish, false);
});

test('ECONNRESET remains a transport error before and after typed finish', async t => {
  const { telemetry, stream } = fixture(t);
  for (const late of [false, true]) {
    let req;
    await drain(stream(async function* () {
      req = request(); publish('create', { request: req });
      if (!late) publish('error', { request: req, error: reset() });
      yield finish('stop');
    }));
    if (late) publish('error', { request: req, error: reset() });
    const row = telemetry.records.at(-1);
    assert.equal(row.status, 'error');
    assert.equal(row.semanticStatus, 'completed');
    assert.equal(row.transportErrorCode, 'ECONNRESET');
    assert.equal(row.transportCleanupAfterFinish, false);
  }
});

test('HTTP EOF without typed finish and invalid finish cannot be reported as model success', async t => {
  const { telemetry, stream } = fixture(t);
  for (const terminal of [undefined, finish('length'), { ...finish('stop'), reason: { kind: 'stop', failure: {} } }]) {
    await drain(stream(async function* () {
      const req = request(); publish('create', { request: req });
      publish('trailers', { request: req });
      if (terminal) yield terminal;
    }));
    const row = telemetry.records.at(-1);
    assert.equal(row.transportStatus, 'completed');
    assert.equal(row.semanticStatus, 'unknown');
    assert.equal(row.status, 'unknown');
  }
});

test('typed error and aborted outcomes stay unsuccessful without retaining failure text', async t => {
  const { telemetry, stream } = fixture(t);
  for (const kind of ['error', 'aborted']) {
    await drain(stream(async function* () {
      const req = request(); publish('create', { request: req });
      publish('trailers', { request: req });
      yield { type: 'finish', reason: { kind, failure: { message: 'Private failure text' } }, replayState: { text: 'Private replay' } };
    }));
    const row = telemetry.records.at(-1);
    assert.equal(row.status, kind);
    assert.equal(row.semanticStatus, kind);
    assert.equal(JSON.stringify(row).includes('Private'), false);
  }
});

test('a retry receives its own outcome and cannot turn the failed earlier attempt into success', async t => {
  const { telemetry, stream } = fixture(t);
  await drain(stream(async function* () {
    const first = request(); publish('create', { request: first });
    publish('error', { request: first, error: reset() });
    const second = request(); publish('create', { request: second });
    publish('error', { request: second, error: abort() });
    yield finish('stop');
  }));
  const [first, second] = telemetry.records;
  assert.equal(first.streamId, second.streamId);
  assert.deepEqual([first.attempt, second.attempt], [1, 2]);
  assert.equal(first.status, 'error');
  assert.equal(first.semanticStatus, 'unknown');
  assert.equal(first.transportErrorCode, 'ECONNRESET');
  assert.equal(first.transportCleanupAfterFinish, false);
  assert.equal(second.status, 'completed');
  assert.equal(second.transportCleanupAfterFinish, true);
});

test('interleaved streams with the same session and model do not share outcomes', async t => {
  const { telemetry, stream } = fixture(t);
  const make = terminal => stream(async function* () {
    const req = request(); publish('create', { request: req });
    yield { type: 'text-delta', text: 'private' };
    publish('error', { request: req, error: abort() });
    yield finish(terminal);
  });
  const a = make('stop'), b = make('error');
  await a.next(); await b.next(); await a.next(); await b.next(); await a.next(); await b.next();
  const [first, second] = telemetry.records;
  assert.notEqual(first.streamId, second.streamId);
  assert.equal(first.status, 'completed');
  assert.equal(second.status, 'error');
  assert.equal(second.transportCleanupAfterFinish, false);
});

test('consumer interruption calls return once and does not manufacture success from an undrained finish', async t => {
  const { telemetry, stream } = fixture(t);
  let closed = 0;
  const output = stream(async function* () {
    try {
      const req = request(); publish('create', { request: req });
      yield finish('stop');
      throw new Error('must not request another chunk');
    } finally { closed++; }
  });
  assert.equal((await output.next()).value.reason.kind, 'stop');
  await output.return();
  assert.equal(closed, 1);
  assert.equal(telemetry.records[0].semanticStatus, 'interrupted');
  assert.equal(telemetry.records[0].status, 'interrupted');
});

test('observer failures cannot alter chunks, thrown identity, or cleanup', async t => {
  const { stream } = fixture(t);
  const observer = { chunk() { throw new Error('observer'); }, end() { throw new Error('observer'); } };
  const original = new Error('original'), chunk = { type: 'text-delta', text: 'preserved' };
  let closed = 0;
  const output = stream(async function* () { try { yield chunk; throw original; } finally { closed++; } }, {}, observer);
  assert.equal((await output.next()).value, chunk);
  await assert.rejects(output.next(), error => error === original);
  assert.equal(closed, 1);
});

test('even throw undefined records a semantic error without changing the thrown value', async t => {
  const { telemetry, stream } = fixture(t);
  const output = stream(async function* () {
    const req = request(); publish('create', { request: req });
    throw undefined;
  });
  let caught = false;
  try { await output.next(); } catch (error) { caught = true; assert.equal(error, undefined); }
  assert.equal(caught, true);
  assert.equal(telemetry.records[0].semanticStatus, 'error');
});

test('persisted evidence contains codes and outcomes, not chunks, prompt data, signals, or arbitrary messages', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-telemetry-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const outputPath = path.join(directory, 'latency.json');
  const { telemetry, stream } = fixture(t, { outputPath });
  const secretMarker = 'DO_NOT_PERSIST_SYNTHETIC_CONTENT';
  await drain(stream(async function* () {
    const req = { ...request(), body: secretMarker, headers: { Authorization: secretMarker } };
    publish('create', { request: req });
    yield { type: 'text-delta', text: secretMarker };
    publish('error', { request: req, error: { code: `private ${secretMarker}`, message: secretMarker } });
    yield { ...finish('stop'), replayState: { content: secretMarker } };
  }, { sessionId: 'synthetic', model: 'synthetic', signal: new AbortController().signal, prompt: secretMarker }));
  telemetry.dispose();
  const raw = fs.readFileSync(outputPath, 'utf8'), saved = JSON.parse(raw);
  assert.equal(raw.includes(secretMarker), false);
  assert.equal(saved.version, 2);
  assert.equal(saved.records[0].transportErrorCode, 'UNKNOWN');
  assert.equal(saved.records[0].status, 'error');
});

test('actual loopback Undici plus OpenAI SSE reader: DONE cleanup preserves exact answer and raw AbortError', { timeout: 8000 }, async t => {
  const { telemetry, stream } = fixture(t);
  let posts = 0, responseClosed = false;
  const server = http.createServer((req, res) => {
    posts++;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/chat/completions');
    req.resume();
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.on('close', () => { responseClosed = true; });
    res.write(': heartbeat\n\n');
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Точный ответ' }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    // Intentionally keep HTTP open, as the provider may do after semantic DONE.
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  const dispatcher = new Agent({ connect: (_options, callback) => {
    // Never resolve or connect to the domain in the request URL.
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => callback(null, socket));
    socket.once('error', callback);
  } });
  t.after(async () => { await dispatcher.destroy(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const controller = new AbortController();
  const chunks = await drain(stream(async function* () {
    const response = await fetch('http://api.ghostmetal.io/v1/chat/completions', { method: 'POST', body: '{}', dispatcher, signal: controller.signal });
    let terminal;
    for await (const event of Stream.fromSSEResponse(response, controller)) {
      const choice = event.choices[0];
      if (choice.delta.content) yield { type: 'text-delta', text: choice.delta.content };
      if (choice.finish_reason) terminal = choice.finish_reason;
    }
    assert.equal(terminal, 'stop');
    yield finish('stop');
  }, { sessionId: 'loopback', model: 'synthetic', signal: new AbortController().signal }));
  for (let i = 0; i < 8 && !responseClosed; i++) await tick();
  assert.equal(posts, 1);
  assert.equal(chunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'Точный ответ');
  assert.equal(telemetry.records.length, 1);
  const row = telemetry.records[0];
  assert.equal(row.http, 200);
  assert.equal(row.semanticStatus, 'completed');
  assert.equal(row.status, 'completed');
  assert.equal(row.transportStatus, 'error');
  assert.equal(row.transportErrorCode, 20);
  assert.equal(row.transportCleanupAfterFinish, true);
  assert.ok(row.receivedBytes > 0);
});
