import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {Agent, getGlobalDispatcher, setGlobalDispatcher} from 'undici';
import {ScopedProxyDispatcher, createRouteFetch} from './index.v2.mjs';

const heartbeat = ': keep-alive\n\n';
const content = 'data: {"choices":[{"delta":{"content":"Поток сохранён"}}]}\r\n\r\n';
const done = 'data: [DONE]\n\n';
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const gate = () => Promise.withResolvers();

async function fixture(t, handle, {preferDirect = true} = {}) {
  let requests = 0, proxiedRequests = 0;
  const sockets = new Set();
  const origin = http.createServer((req, res) => {
    requests++;
    req.resume();
    res.writeHead(200, {'content-type': 'text/event-stream; charset=utf-8'});
    res.flushHeaders();
    handle(req, res, requests);
  });
  const proxy = http.createServer((req, res) => {
    proxiedRequests++;
    const upstream = http.request({host: '127.0.0.1', port: origin.address().port,
      path: new URL(req.url).pathname, method: req.method, headers: req.headers}, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
      reply.on('error', () => res.destroy());
    });
    req.pipe(upstream); upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
  });
  proxy.on('connect', (req, socket, head) => {
    proxiedRequests++;
    const upstream = net.connect(origin.address().port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream); upstream.pipe(socket);
    });
    for (const stream of [socket, upstream]) {sockets.add(stream); stream.on('close', () => sockets.delete(stream));}
    upstream.on('error', () => socket.destroy());
  });
  await listen(origin); await listen(proxy);
  const direct = new Agent({connect: {lookup(host, options, callback) {
    assert.equal(host, 'gm-stream-fixture.invalid');
    callback(null, options.all ? [{address: '127.0.0.1', family: 4}] : '127.0.0.1', 4);
  }}});
  const policy = {mode: 'windows_proxy', http: `http://127.0.0.1:${proxy.address().port}`, https: null, bypass: []};
  const route = new ScopedProxyDispatcher(direct, policy, ['gm-stream-fixture.invalid'], {preferDirect});
  const previousDispatcher = getGlobalDispatcher();
  setGlobalDispatcher(route);
  // Match installNetworkRoute's bridge to Node's built-in fetch and legacy handler protocol.
  const dispatcher = globalThis[Symbol.for('undici.globalDispatcher.1')] ?? route;
  // Route policy is tested independently of the machine's unrelated proxy bypass list.
  const bypass = {NO_PROXY: process.env.NO_PROXY, no_proxy: process.env.no_proxy};
  process.env.NO_PROXY = ''; process.env.no_proxy = '';
  t.after(async () => {
    setGlobalDispatcher(previousDispatcher);
    for (const [key, value] of Object.entries(bypass)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await route.destroy(); await direct.destroy();
    for (const socket of sockets) socket.destroy();
    origin.closeAllConnections(); proxy.closeAllConnections();
    await Promise.all([new Promise(resolve => origin.close(resolve)), new Promise(resolve => proxy.close(resolve))]);
  });
  const routedFetch = createRouteFetch(globalThis.fetch, route, dispatcher, ['gm-stream-fixture.invalid']);
  t.after(()=>routedFetch.dispose());
  const url = `http://gm-stream-fixture.invalid:${origin.address().port}/v1/chat/completions`;
  return {route, requests: () => requests, proxiedRequests: () => proxiedRequests,
    request: signal => routedFetch(url, {method: 'POST', body: '{"synthetic":true}', signal: signal ?? AbortSignal.timeout(3000)})};
}

async function collect(response, onChunk = () => {}) {
  const bytes = [];
  for await (const chunk of response.body) {
    bytes.push(Buffer.from(chunk));
    onChunk(Buffer.concat(bytes));
  }
  return Buffer.concat(bytes);
}

for (const preferDirect of [true, false]) test(`shipped v2 preserves delayed SSE bytes and EOF via ${preferDirect ? 'direct' : 'proxy'} route`, {timeout: 6000}, async t => {
  const commentSeen = gate(), contentSeen = gate();
  const expected = Buffer.from(heartbeat.repeat(35) + content + done);
  const f = await fixture(t, (_req, res) => {
    res.write(heartbeat.repeat(35));
    commentSeen.promise.then(() => {
      // Deliberately split a UTF-8 character and SSE delimiters across writes.
      const payload = Buffer.from(content), split = payload.indexOf(Buffer.from('П')) + 1;
      res.write(payload.subarray(0, split)); res.write(payload.subarray(split));
      contentSeen.promise.then(() => res.end(done));
    });
  }, {preferDirect});
  const response = await f.request(); assert.equal(response.status, 200);
  let commentObservedBeforeContent = false, contentObservedBeforeEOF = false;
  const actual = await collect(response, bytes => {
    const text = bytes.toString('utf8');
    if (!text.includes('data:')) {commentObservedBeforeContent = true; commentSeen.resolve();}
    if (text.includes('Поток сохранён') && !text.includes('[DONE]')) {contentObservedBeforeEOF = true; contentSeen.resolve();}
  });
  assert.deepEqual(actual, expected);
  assert(commentObservedBeforeContent); assert(contentObservedBeforeEOF);
  assert.equal(actual.toString().match(/: keep-alive/g).length, 35);
  assert.equal(f.requests(), 1); assert.equal(f.proxiedRequests(), preferDirect ? 0 : 1);
  assert.equal(f.route.status().directCalls, preferDirect ? 1 : 0);
  assert.equal(f.route.status().proxyCalls, preferDirect ? 0 : 1);
  assert.equal(f.route.status().routeSwitches, 0);
});

test('shipped v2 preserves an incomplete EOF without inventing completion or replay', {timeout: 6000}, async t => {
  const expected = Buffer.from(heartbeat + 'data: {"unfinished":');
  const f = await fixture(t, (_req, res) => res.end(expected));
  const actual = await collect(await f.request());
  assert.deepEqual(actual, expected); assert(!actual.includes(Buffer.from('[DONE]')));
  assert.equal(f.requests(), 1); assert.equal(f.route.status().routeSwitches, 0);
});

test('shipped v2 surfaces a partial reset and changes only the next explicit dispatch', {timeout: 6000}, async t => {
  const prefixSeen = gate();
  const prefix = Buffer.from(heartbeat + content);
  const f = await fixture(t, (_req, res, count) => {
    if (count > 1) {res.end(done); return;}
    res.write(prefix); prefixSeen.promise.then(() => res.socket.destroy());
  });
  let observed = Buffer.alloc(0);
  await assert.rejects(collect(await f.request(), bytes => {observed = bytes; if (bytes.length === prefix.length) prefixSeen.resolve();}));
  assert.deepEqual(observed, prefix);
  assert.equal(f.requests(), 1); assert.equal(f.route.status().directCalls, 1); assert.equal(f.route.status().proxyCalls, 0);
  assert.equal(f.route.status().routeSwitches, 1);
  assert.deepEqual(await collect(await f.request()), Buffer.from(done));
  assert.equal(f.requests(), 2); assert.equal(f.route.status().proxyCalls, 1); assert.equal(f.proxiedRequests(), 1);
});

test('shipped v2 cancels a live SSE stream without replay or a route switch', {timeout: 6000}, async t => {
  const closed = gate(), controller = new AbortController();
  const f = await fixture(t, (_req, res) => {res.on('close', closed.resolve); res.write(heartbeat);});
  let observed = Buffer.alloc(0);
  await assert.rejects(collect(await f.request(controller.signal), bytes => {observed = bytes; controller.abort();}), {name: 'AbortError'});
  await Promise.race([closed.promise, new Promise((_, reject) => {const timer = setTimeout(() => reject(Error('server socket not closed')), 2000); timer.unref();})]);
  assert.deepEqual(observed, Buffer.from(heartbeat));
  assert.equal(f.requests(), 1); assert.equal(f.route.status().directCalls, 1);
  assert.equal(f.route.status().proxyCalls, 0); assert.equal(f.route.status().routeSwitches, 0);
});

test('shipped v2 changes only the implicit chat and loopback RPC stream deadlines', () => {
  const captured = [];
  const route = new ScopedProxyDispatcher({dispatch(options) {captured.push(options); return true;}},
    {mode: 'direct', bypass: []}, ['gm-stream-fixture.invalid']);
  const base = {origin: 'http://gm-stream-fixture.invalid', path: '/v1/chat/completions'};
  const rpcBase = {origin: 'http://127.0.0.1:43210', path: '/rpc/transport/chat-stream'};
  for (const options of [
    base,
    {...base, bodyTimeout: 300000, headersTimeout: 300000},
    {...base, bodyTimeout: 17, headersTimeout: 19},
    {...base, path: '/v1/models', bodyTimeout: 300000, headersTimeout: 300000},
    rpcBase,
    {...rpcBase, bodyTimeout: 300000, headersTimeout: 300000},
    {...rpcBase, bodyTimeout: 23, headersTimeout: 29},
  ]) route.dispatch(options, {});
  assert.deepEqual(
    captured.map(options => [options.bodyTimeout, options.headersTimeout]),
    [
      [600000, 600000],
      [600000, 600000],
      [17, 19],
      [300000, 300000],
      [600000, 600000],
      [600000, 600000],
      [23, 29],
    ],
  );
});
