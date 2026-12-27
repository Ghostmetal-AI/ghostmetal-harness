import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_TAURI_ORIGINS,
  TAURI_SESSION_COOKIE,
  createSidecarAuthGuard,
  startSidecarBridge,
} from '../../scripts/tauri/sidecar-entry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SIDECAR_ENTRY = path.join(ROOT, 'scripts/tauri/sidecar-entry.mjs');

function startMockUpstream(t) {
  const seenHeaders = [];
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    seenHeaders.push({ url: req.url, headers: { ...req.headers } });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, url: req.url, seenAuth: req.headers.authorization ?? null }));
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    const key = req.headers['sec-websocket-key'] || '';
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n`
      + '\r\n',
    );
    socket.on('data', (chunk) => socket.write(chunk));
  });

  t.after(async () => {
    server.closeAllConnections?.();
    for (const socket of sockets) {
      if (!socket.destroyed) socket.destroy();
    }
    sockets.clear();
    await new Promise((resolve) => server.close(() => resolve()));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, seenHeaders });
    });
  });
}

function rawUpgrade({ port, pathName = '/api/remote.mux', headers = {} }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const wsKey = crypto.randomBytes(16).toString('base64');
    const reqHeaders = {
      Host: `127.0.0.1:${port}`,
      Upgrade: 'websocket',
      Connection: 'Upgrade',
      'Sec-WebSocket-Key': wsKey,
      'Sec-WebSocket-Version': '13',
      ...headers,
    };
    let head = '';
    let resolved = false;
    const onData = (chunk) => {
      head += chunk.toString('utf8');
      if (!resolved && head.includes('\r\n\r\n')) {
        resolved = true;
        socket.off('data', onData);
        resolve({ head, socket });
      }
    };
    socket.on('connect', () => {
      const lines = [`GET ${pathName} HTTP/1.1`];
      for (const [k, v] of Object.entries(reqHeaders)) lines.push(`${k}: ${v}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    socket.on('data', onData);
    socket.on('end', () => {
      if (!resolved) {
        resolved = true;
        socket.off('data', onData);
        resolve({ head, socket });
      }
    });
    socket.on('error', (err) => {
      if (!resolved) reject(err);
    });
  });
}

async function spawnSidecar(t, { args = [], env = {}, tokenViaStdin = false, token = crypto.randomBytes(24).toString('hex') } = {}) {
  const childEnv = { ...process.env, ...env };
  if (tokenViaStdin) delete childEnv.GM_SIDECAR_TOKEN;
  else childEnv.GM_SIDECAR_TOKEN = token;

  const child = spawn(process.execPath, [SIDECAR_ENTRY, ...args], {
    cwd: ROOT,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });

  if (tokenViaStdin) {
    child.stdin.write(JSON.stringify({ token }) + '\n');
  }

  let stdout = '';
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  const handshake = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Sidecar handshake timeout. stderr=${stderr} stdout=${stdout}`)), 5000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const line = stdout.split('\n').find((item) => item.trim().startsWith('{'));
      if (line) {
        clearTimeout(timer);
        resolve(JSON.parse(line.trim()));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Sidecar exited early (${code}). stderr=${stderr}`));
    });
  });

  return { child, handshake, token };
}

test('sidecar auth guard enforces timing-safe bearer, HttpOnly cookie, and strict Tauri CORS origins', async (t) => {
  const token = crypto.randomBytes(24).toString('hex');
  const upstream = await startMockUpstream(t);
  const bridge = await startSidecarBridge({ token, upstreamUrl: upstream.url });
  t.after(() => bridge.close());

  assert.equal(bridge.server.address().address, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${bridge.port}`;

  // Unauthenticated HTTP -> 401
  const unauthHttp = await fetch(`${baseUrl}/api/ping`);
  assert.equal(unauthHttp.status, 401);

  // Unauthenticated WS upgrade -> 401 & destroyed socket
  const unauthWs = await rawUpgrade({ port: bridge.port });
  assert.match(unauthWs.head, /^HTTP\/1\.1 401 Unauthorized\r\n/);
  unauthWs.socket.destroy();

  // Wrong Bearer token on normal route & /__gm_tauri/auth -> 401
  const wrongHttp = await fetch(`${baseUrl}/api/ping`, {
    headers: { Authorization: 'Bearer wrong-token-value' },
  });
  assert.equal(wrongHttp.status, 401);

  const wrongAuth = await fetch(`${baseUrl}/__gm_tauri/auth`, {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong-token-value', Origin: 'tauri://localhost' },
  });
  assert.equal(wrongAuth.status, 401);
  assert.equal(wrongAuth.headers.get('set-cookie'), null);

  // Valid Bearer token -> 200 and does not forward Bearer token to upstream
  const bearerHttp = await fetch(`${baseUrl}/api/ping`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(bearerHttp.status, 200);
  const bearerPayload = await bearerHttp.json();
  assert.equal(bearerPayload.ok, true);
  assert.equal(bearerPayload.seenAuth, null);

  // Disallowed Origin gets no Access-Control-Allow-Origin
  const evilPreflight = await fetch(`${baseUrl}/__gm_tauri/auth`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

  // All allowed Tauri origins receive strict CORS headers
  for (const origin of ALLOWED_TAURI_ORIGINS) {
    const preflight = await fetch(`${baseUrl}/__gm_tauri/auth`, {
      method: 'OPTIONS',
      headers: { Origin: origin },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  }

  // POST /__gm_tauri/auth -> 204 with HttpOnly SameSite=Lax cookie and one-time X-GM-Enter-Code
  const authRes = await fetch(`${baseUrl}/__gm_tauri/auth`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'http://tauri.localhost',
    },
  });
  assert.equal(authRes.status, 204);
  assert.equal(authRes.headers.get('access-control-allow-origin'), 'http://tauri.localhost');
  assert.equal(authRes.headers.get('access-control-allow-credentials'), 'true');
  assert.match(authRes.headers.get('access-control-expose-headers') || '', /\bX-GM-Enter-Code\b/i);

  const enterCode = authRes.headers.get('x-gm-enter-code');
  assert.ok(enterCode && enterCode.length >= 32, 'Expected 256-bit X-GM-Enter-Code header');

  const setCookie = authRes.headers.get('set-cookie');
  assert.ok(setCookie, 'Expected Set-Cookie header');
  assert.match(setCookie, new RegExp(`^${TAURI_SESSION_COOKIE}=[^;]+`));
  assert.match(setCookie, /;\s*HttpOnly/i);
  assert.match(setCookie, /;\s*SameSite=Lax/i);
  assert.match(setCookie, /;\s*Path=\//i);

  const cookiePair = setCookie.split(';')[0];

  // GET /__gm_tauri/enter with missing or invalid code -> 401
  assert.equal((await fetch(`${baseUrl}/__gm_tauri/enter`, { redirect: 'manual' })).status, 401);
  assert.equal((await fetch(`${baseUrl}/__gm_tauri/enter?code=invalid-one-time-code`, { redirect: 'manual' })).status, 401);

  // POST /__gm_tauri/enter -> 405 Method Not Allowed
  assert.equal((await fetch(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`, { method: 'POST' })).status, 405);

  // GET /__gm_tauri/enter?code=<valid> -> 200 dark HTML same-origin handoff + Set-Cookie HttpOnly SameSite=Lax
  const enterRes = await fetch(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`, {
    redirect: 'manual',
  });
  assert.equal(enterRes.status, 200);
  assert.match(enterRes.headers.get('content-type') || '', /^text\/html\b/i);
  assert.equal(enterRes.headers.get('cache-control'), 'no-store');
  assert.equal(enterRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(enterRes.headers.get('x-content-type-options'), 'nosniff');
  const enterCsp = enterRes.headers.get('content-security-policy') || '';
  const enterNonceMatch = /script-src 'nonce-([^']+)'/.exec(enterCsp);
  assert.ok(enterNonceMatch && enterNonceMatch[1].length >= 16, `expected script-src nonce in enter CSP: ${enterCsp}`);
  const enterBody = await enterRes.text();
  assert.match(enterBody, /background:#111111/);
  assert.ok(
    enterBody.includes(`<script nonce="${enterNonceMatch[1]}">window.location.replace("/");</script>`),
    `expected matching nonced handoff script in body: ${enterBody}`,
  );
  const enterSetCookie = enterRes.headers.get('set-cookie');
  assert.ok(enterSetCookie, 'Expected Set-Cookie header on /__gm_tauri/enter');
  assert.match(enterSetCookie, new RegExp(`^${TAURI_SESSION_COOKIE}=[^;]+`));
  assert.match(enterSetCookie, /;\s*HttpOnly/i);
  assert.match(enterSetCookie, /;\s*SameSite=Lax/i);
  assert.match(enterSetCookie, /;\s*Path=\//i);

  // Replaying consumed enter code -> 401
  const replayRes = await fetch(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`, {
    redirect: 'manual',
  });
  assert.equal(replayRes.status, 401);
  assert.equal(replayRes.headers.get('set-cookie'), null);

  // Cookie obtained from /__gm_tauri/enter works for HTTP
  const enterCookiePair = enterSetCookie.split(';')[0];
  const enterCookieHttp = await fetch(`${baseUrl}/api/enter-session`, {
    headers: { Cookie: enterCookiePair },
  });
  assert.equal(enterCookieHttp.status, 200);

  // Subsequent HTTP with HttpOnly cookie -> 200 (and session cookie is stripped before upstream)
  const cookieHttp = await fetch(`${baseUrl}/api/session`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(cookieHttp.status, 200);
  const cookieJson = await cookieHttp.json();
  assert.equal(cookieJson.url, '/api/session');
  assert.equal(upstream.seenHeaders.at(-1).headers.cookie, undefined);

  // Subsequent WS upgrade with HttpOnly cookie -> 101 Switching Protocols & data tunnel works
  const ws = await rawUpgrade({
    port: bridge.port,
    headers: { Cookie: cookiePair },
  });
  assert.match(ws.head, /^HTTP\/1\.1 101 Switching Protocols\r\n/);
  const echoed = await new Promise((resolve) => {
    ws.socket.once('data', (chunk) => resolve(chunk.toString('utf8')));
    ws.socket.write('ping-ws-payload');
  });
  assert.equal(echoed, 'ping-ws-payload');
  ws.socket.destroy();
});

test('startSidecarBridge scrubs GM_SIDECAR_TOKEN from process.env and createSidecarAuthGuard rejects empty tokens', async (t) => {
  assert.throws(() => createSidecarAuthGuard({}), /SIDECAR_TOKEN_REQUIRED/);
  const previous = process.env.GM_SIDECAR_TOKEN;
  const secret = crypto.randomBytes(24).toString('hex');
  process.env.GM_SIDECAR_TOKEN = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.GM_SIDECAR_TOKEN;
    else process.env.GM_SIDECAR_TOKEN = previous;
  });

  const bridge = await startSidecarBridge({
    handler: (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ envScrubbed: process.env.GM_SIDECAR_TOKEN === undefined }));
    },
  });
  t.after(() => bridge.close());

  assert.equal(process.env.GM_SIDECAR_TOKEN, undefined);
  const res = await fetch(`http://127.0.0.1:${bridge.port}/check`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { envScrubbed: true });
});

test('CLI sidecar-entry scrubs GM_SIDECAR_TOKEN, prints JSON handshake, and exits cleanly on stdin EOF within 2s', async (t) => {
  const upstream = await startMockUpstream(t);
  const { child, handshake, token } = await spawnSidecar(t, {
    args: ['--upstream', upstream.url],
    tokenViaStdin: false,
  });

  assert.equal(handshake.ready, true);
  assert.equal(handshake.pid, child.pid);
  assert.ok(Number.isInteger(handshake.port) && handshake.port > 0);

  const unauth = await fetch(`http://127.0.0.1:${handshake.port}/`);
  assert.equal(unauth.status, 401);

  const auth = await fetch(`http://127.0.0.1:${handshake.port}/`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(auth.status, 200);

  const startedAt = Date.now();
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal, elapsedMs: Date.now() - startedAt }));
  });
  child.stdin.end();

  const exitResult = await Promise.race([
    exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Sidecar did not exit within 2s on stdin EOF')), 2000)),
  ]);
  assert.equal(exitResult.code, 0);
  assert.equal(exitResult.signal, null);
  assert.ok(exitResult.elapsedMs < 2000);
});

test('CLI sidecar-entry reads startup token from stdin JSON without env variable', async (t) => {
  const upstream = await startMockUpstream(t);
  const { child, handshake, token } = await spawnSidecar(t, {
    args: ['--upstream', upstream.url],
    tokenViaStdin: true,
  });

  assert.equal(handshake.ready, true);
  const res = await fetch(`http://127.0.0.1:${handshake.port}/api/hello`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 200);

  const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  child.stdin.end();
  assert.equal(await Promise.race([
    exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Sidecar stdin EOF timeout')), 2000)),
  ]), 0);
});

function rawHttpRequest({ port, method = 'GET', pathName = '/', headers = {} }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      const lines = [`${method} ${pathName} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'connection')) {
        lines.push('Connection: close');
      }
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    socket.on('data', (chunk) => { raw += chunk; });
    socket.on('end', () => {
      const statusLine = raw.split('\r\n', 1)[0] || '';
      const match = /^HTTP\/1\.\d (\d{3})/.exec(statusLine);
      resolve({ status: match ? Number(match[1]) : 0, raw });
    });
    socket.on('error', reject);
  });
}

test('sidecar enforces Host fence (DNS rebinding), Origin/Sec-Fetch-Site fence, and CSWSH protection', async (t) => {
  const token = crypto.randomBytes(24).toString('hex');
  const upstream = await startMockUpstream(t);
  const bridge = await startSidecarBridge({ token, upstreamUrl: upstream.url });
  t.after(() => bridge.close());

  const baseUrl = `http://127.0.0.1:${bridge.port}`;
  const authRes = await fetch(`${baseUrl}/__gm_tauri/auth`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Origin: 'http://tauri.localhost' },
  });
  assert.equal(authRes.status, 204);
  const cookiePair = authRes.headers.get('set-cookie').split(';')[0];
  const enterCode = authRes.headers.get('x-gm-enter-code');

  // DNS rebinding Host mismatch -> 403 even with valid Bearer token or session cookie
  for (const badHost of [`evil.example:${bridge.port}`, '127.0.0.1:9999', 'localhost:' + bridge.port]) {
    const httpRes = await rawHttpRequest({
      port: bridge.port,
      pathName: '/api/ping',
      headers: { Host: badHost, Authorization: `Bearer ${token}` },
    });
    assert.equal(httpRes.status, 403, `expected 403 HTTP for Host=${badHost}`);

    const wsRes = await rawUpgrade({
      port: bridge.port,
      headers: { Host: badHost, Cookie: cookiePair },
    });
    assert.match(wsRes.head, /^HTTP\/1\.1 403 Forbidden\r\n/, `expected 403 WS for Host=${badHost}`);
    wsRes.socket.destroy();
  }

  // Sec-Fetch-Site: cross-site -> 403 on normal HTTP & WS upgrade
  const crossSiteHttp = await fetch(`${baseUrl}/api/ping`, {
    headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossSiteHttp.status, 403);
  const crossSiteWs = await rawUpgrade({
    port: bridge.port,
    headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.match(crossSiteWs.head, /^HTTP\/1\.1 403 Forbidden\r\n/);
  crossSiteWs.socket.destroy();

  // Foreign or opaque null Origin -> 403 on HTTP, /__gm_tauri/auth POST, and WS upgrade
  for (const badOrigin of ['https://evil.example', 'null', 'http://127.0.0.1:1234']) {
    const authPost = await fetch(`${baseUrl}/__gm_tauri/auth`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: badOrigin },
    });
    assert.equal(authPost.status, 403, `expected 403 auth POST for Origin=${badOrigin}`);

    const apiHttp = await fetch(`${baseUrl}/api/ping`, {
      headers: { Cookie: cookiePair, Origin: badOrigin },
    });
    assert.equal(apiHttp.status, 403, `expected 403 HTTP for Origin=${badOrigin}`);

    const wsBad = await rawUpgrade({
      port: bridge.port,
      headers: { Cookie: cookiePair, Origin: badOrigin },
    });
    assert.match(wsBad.head, /^HTTP\/1\.1 403 Forbidden\r\n/, `expected 403 WS for Origin=${badOrigin}`);
    wsBad.socket.destroy();
  }

  // Top-level WebView2 boot handoff /__gm_tauri/enter succeeds even with Sec-Fetch-Site: cross-site
  // and breaks the cross-site redirect chain so subsequent GET / arrives same-origin.
  const enterRes = await fetch(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`, {
    redirect: 'manual',
    headers: { 'Sec-Fetch-Site': 'cross-site', Origin: 'http://tauri.localhost' },
  });
  assert.equal(enterRes.status, 200);
  assert.equal(enterRes.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(enterRes.headers.get('x-content-type-options'), 'nosniff');
  assert.match(enterRes.headers.get('content-type') || '', /^text\/html\b/i);
  assert.match(enterRes.headers.get('content-security-policy') || '', /script-src 'nonce-[^']+'/);
  await enterRes.text();

  // Subsequent GET / with same-origin succeeds, while cross-site GET / remains strictly rejected.
  const sameOriginRoot = await fetch(`${baseUrl}/`, {
    headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'same-origin' },
  });
  assert.equal(sameOriginRoot.status, 200);
  const crossSiteRoot = await fetch(`${baseUrl}/`, {
    headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossSiteRoot.status, 403);
});

test('sidecar emits rotating nonce-based CSP and security headers on HTML index responses', async (t) => {
  const token = crypto.randomBytes(24).toString('hex');
  const html = '<!doctype html><html><head><script>globalThis["__DSH_BOOT__"]={}</script><script type="module" src="./assets/app.js"></script></head><body><script>(globalThis.__DSH_BOOT_READY__??=Promise.withResolvers()).resolve()</script></body></html>';
  const upstream = http.createServer((_req, res) => {
    const buf = Buffer.from(html, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(buf.length) });
    res.end(buf);
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(() => resolve())));

  const bridge = await startSidecarBridge({ token, upstreamUrl: `http://127.0.0.1:${upstream.address().port}` });
  t.after(() => bridge.close());

  const fetchIndex = async () => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    return { headers: res.headers, body: await res.text() };
  };

  const first = await fetchIndex();
  const second = await fetchIndex();
  const csp1 = first.headers.get('content-security-policy') || '';
  const csp2 = second.headers.get('content-security-policy') || '';
  const nonceMatch1 = /script-src[^;]*'nonce-([^']+)'/.exec(csp1);
  const nonceMatch2 = /script-src[^;]*'nonce-([^']+)'/.exec(csp2);

  assert.ok(nonceMatch1 && nonceMatch1[1].length >= 16, `expected script-src nonce in CSP: ${csp1}`);
  assert.ok(nonceMatch2 && nonceMatch2[1].length >= 16, `expected script-src nonce in CSP: ${csp2}`);
  assert.notEqual(nonceMatch1[1], nonceMatch2[1], 'CSP nonce must rotate per response');
  assert.doesNotMatch(/script-src[^;]*/.exec(csp1)?.[0] || '', /'unsafe-inline'/);
  assert.match(csp1, /\bobject-src 'none'/);
  assert.match(csp1, /\bframe-ancestors 'none'/);
  assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(first.headers.get('referrer-policy'), 'no-referrer');

  const scriptTags = first.body.match(/<script\b[^>]*>/gi) || [];
  assert.ok(scriptTags.length >= 4, 'expected upstream scripts plus injected PTY bridge script');
  for (const tag of scriptTags) {
    assert.ok(tag.includes(`nonce="${nonceMatch1[1]}"`), `script tag missing matching nonce: ${tag}`);
  }
});
