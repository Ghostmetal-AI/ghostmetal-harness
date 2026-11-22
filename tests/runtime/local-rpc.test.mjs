import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { requestLocalJson, transportEvidence } from '../../scripts/runtime/local-rpc.mjs';

async function serverFor(t, handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}/api/test`;
}

test('local control request waits for delayed headers inside the explicit deadline, once only', async t => {
  let requests = 0;
  const url = await serverFor(t, (req, res) => {
    requests++; req.resume();
    setTimeout(() => { res.setHeader('Content-Type', 'application/json'); res.end('{"settled":true}'); }, 100);
  });
  const start = performance.now();
  assert.deepEqual(await requestLocalJson(url, { json: { request: 'synthetic' }, deadlineMs: 2000 }), { settled: true });
  assert(performance.now() - start >= 85);
  assert.equal(requests, 1);
});

test('one absolute deadline covers delayed response bodies and never replays the POST', async t => {
  let requests = 0;
  const url = await serverFor(t, (req, res) => {
    requests++; req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('{');
    setTimeout(() => res.end('"late":true}'), 250);
  });
  const start = performance.now();
  await assert.rejects(requestLocalJson(url, { deadlineMs: 50 }), { code: 'LOCAL_RPC_DEADLINE_EXCEEDED' });
  assert(performance.now() - start >= 35);
  await new Promise(resolve => setTimeout(resolve, 280));
  assert.equal(requests, 1);
});

test('the configured deadline also ends a request still waiting for its first headers', async t => {
  let requests = 0;
  const url = await serverFor(t, (req, res) => {
    requests++; req.resume();
    const timer = setTimeout(() => res.end('{}'), 250);
    res.once('close', () => clearTimeout(timer));
  });
  const start = performance.now();
  await assert.rejects(requestLocalJson(url, { deadlineMs: 50 }), { code: 'LOCAL_RPC_DEADLINE_EXCEEDED' });
  assert(performance.now() - start >= 35);
  assert.equal(requests, 1);
});

test('transport causes retain safe codes while remote text and credentials never enter errors', async t => {
  const url = await serverFor(t, (req, res) => { req.resume(); res.destroy(); });
  const marker = 'private-marker-must-not-appear';
  await assert.rejects(requestLocalJson(url, { headers: { Authorization: marker }, json: { text: marker } }), error => {
    assert.equal(error.code, 'LOCAL_RPC_TRANSPORT');
    assert(error.transport.some(frame => frame.code === 'ECONNRESET'));
    assert(!JSON.stringify(error).includes(marker));
    return true;
  });
  await assert.rejects(requestLocalJson(url, { headers: { Authorization: marker + '\n' } }), error => {
    assert.equal(error.code, 'LOCAL_RPC_TRANSPORT');
    assert(!JSON.stringify(error).includes(marker));
    return true;
  });
  assert.deepEqual(transportEvidence({ name: 'Error', message: marker, code: 'SECRET value', cause: { name: 'Error', code: 'ENOTFOUND', syscall: 'getaddrinfo' } }),
    [{ depth: 0, name: 'Error' }, { depth: 1, name: 'Error', code: 'ENOTFOUND', syscall: 'getaddrinfo' }]);
});

test('control helper cannot contact a model provider and refuses redirects', async t => {
  assert.throws(() => requestLocalJson('https://api.ghostmetal.io/v1/chat/completions'), { code: 'LOCAL_RPC_LOOPBACK_REQUIRED' });
  let calls = 0;
  const url = await serverFor(t, (req, res) => { calls++; req.resume(); res.writeHead(307, { Location: 'https://api.ghostmetal.io/v1/chat/completions' }); res.end(); });
  await assert.rejects(requestLocalJson(url), { code: 'LOCAL_RPC_HTTP_STATUS', statusCode: 307 });
  assert.equal(calls, 1);
});
