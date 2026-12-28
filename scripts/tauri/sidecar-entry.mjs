import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { prefetchBootFiles } from './boot-prefetch.mjs';
import { runAutoLegacyMigration } from './legacy-migration.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TAURI_SESSION_COOKIE = 'gm_tauri_session';
export const ALLOWED_TAURI_ORIGINS = Object.freeze([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);
const ALLOWED_ORIGIN_SET = new Set(ALLOWED_TAURI_ORIGINS);
const ENTER_CODE_TTL_MS = 30_000;
const MAX_ENTER_CODES = 64;

function timingSafeMatch(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  const actualBuf = Buffer.from(actual, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function parseCookies(cookieHeader) {
  const cookies = new Map();
  if (typeof cookieHeader !== 'string' || !cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) cookies.set(key, val);
  }
  return cookies;
}

function extractBearer(authHeader) {
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+([^\s]+)\s*$/i.exec(authHeader);
  return match ? match[1] : null;
}

function corsHeadersForOrigin(origin) {
  const headers = { Vary: 'Origin' };
  if (typeof origin === 'string' && ALLOWED_ORIGIN_SET.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Expose-Headers'] = 'X-GM-Enter-Code';
  }
  return headers;
}

function isAllowedHostHeader(hostHeader, expectedPort) {
  if (typeof hostHeader !== 'string') return false;
  const normalized = hostHeader.trim().toLowerCase();
  if (!normalized || /[\s/\\@?#\u0000-\u001f\u007f]/.test(normalized)) return false;
  if (Number.isInteger(expectedPort) && expectedPort > 0) {
    return normalized === `127.0.0.1:${expectedPort}`;
  }
  const match = /^127\.0\.0\.1(?::(\d{1,5}))?$/.exec(normalized);
  if (!match) return false;
  if (match[1] === undefined) return true;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isAllowedRequestOrigin(originHeader, expectedPort) {
  if (originHeader === undefined) return true;
  if (typeof originHeader !== 'string' || !originHeader || originHeader === 'null') return false;
  if (ALLOWED_ORIGIN_SET.has(originHeader)) return true;
  if (Number.isInteger(expectedPort) && expectedPort > 0) {
    return originHeader === `http://127.0.0.1:${expectedPort}`;
  }
  return false;
}

export function createSidecarAuthGuard({ token, sessionToken, getPort } = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('SIDECAR_TOKEN_REQUIRED');
  }
  const secretToken = token.trim();
  const activeSessionToken = typeof sessionToken === 'string' && sessionToken.trim()
    ? sessionToken.trim()
    : crypto.randomBytes(32).toString('base64url');
  const enterCodes = new Map();

  function resolvePort() {
    if (typeof getPort !== 'function') return 0;
    const port = Number(getPort());
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
  }

  function pruneEnterCodes(now = Date.now()) {
    for (const [storedCode, expiresAt] of enterCodes.entries()) {
      if (expiresAt <= now) enterCodes.delete(storedCode);
    }
    while (enterCodes.size >= MAX_ENTER_CODES) {
      const oldest = enterCodes.keys().next().value;
      if (oldest === undefined) break;
      enterCodes.delete(oldest);
    }
  }

  function issueEnterCode() {
    const now = Date.now();
    pruneEnterCodes(now);
    const code = crypto.randomBytes(32).toString('base64url');
    enterCodes.set(code, now + ENTER_CODE_TTL_MS);
    return code;
  }

  function consumeEnterCode(candidate) {
    if (typeof candidate !== 'string' || !candidate) return false;
    const now = Date.now();
    let matchedKey = null;
    let matchedExpiresAt = 0;
    for (const [storedCode, expiresAt] of enterCodes.entries()) {
      if (timingSafeMatch(candidate, storedCode)) {
        matchedKey = storedCode;
        matchedExpiresAt = expiresAt;
      }
      if (expiresAt <= now) {
        enterCodes.delete(storedCode);
      }
    }
    if (!matchedKey) return false;
    enterCodes.delete(matchedKey);
    return matchedExpiresAt > now;
  }

  function isAuthorized(req) {
    const bearer = extractBearer(req?.headers?.authorization);
    if (bearer && timingSafeMatch(bearer, secretToken)) return true;
    const cookies = parseCookies(req?.headers?.cookie);
    const session = cookies.get(TAURI_SESSION_COOKIE);
    return Boolean(session && timingSafeMatch(session, activeSessionToken));
  }

  function handleAuthEndpoint(req, res) {
    const origin = req.headers?.origin;
    const cors = corsHeadersForOrigin(origin);
    if (req.method === 'OPTIONS') {
      if (origin && !ALLOWED_ORIGIN_SET.has(origin)) {
        res.writeHead(403, {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          Vary: 'Origin',
        });
        res.end('Forbidden');
        return true;
      }
      res.writeHead(204, { ...cors, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.end();
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, {
        ...cors,
        Allow: 'POST, OPTIONS',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    }
    if (origin !== undefined && !ALLOWED_ORIGIN_SET.has(origin)) {
      res.writeHead(403, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        Vary: 'Origin',
      });
      res.end('Forbidden');
      return true;
    }
    const bearer = extractBearer(req.headers?.authorization);
    if (!bearer || !timingSafeMatch(bearer, secretToken)) {
      res.writeHead(401, {
        ...cors,
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Unauthorized');
      return true;
    }
    const enterCode = issueEnterCode();
    // SameSite=Lax is required for the WebView2 top-level cross-site navigation
    // from http://tauri.localhost to http://127.0.0.1:<port>/__gm_tauri/enter -> 302 /.
    res.writeHead(204, {
      ...cors,
      'Set-Cookie': `${TAURI_SESSION_COOKIE}=${activeSessionToken}; HttpOnly; SameSite=Lax; Path=/`,
      'X-GM-Enter-Code': enterCode,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    res.end();
    return true;
  }

  function handleEnterEndpoint(req, res, parsedUrl) {
    if (req.method !== 'GET') {
      res.writeHead(405, {
        Allow: 'GET',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    }
    const code = parsedUrl.searchParams.get('code') || '';
    if (!consumeEnterCode(code)) {
      res.writeHead(401, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Unauthorized');
      return true;
    }
    // Return a 200 OK same-origin handoff page instead of 302 Location: / so
    // Chromium/WebView2 clears Sec-Fetch-Site: cross-site from the boot origin
    // (http://tauri.localhost) before loading GET /.
    const nonce = crypto.randomBytes(16).toString('base64');
    const body = Buffer.from(
      `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#111111}</style><script nonce="${nonce}">window.location.replace("/");</script></head><body></body></html>`,
      'utf8',
    );
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(body.length),
      'Set-Cookie': `${TAURI_SESSION_COOKIE}=${activeSessionToken}; HttpOnly; SameSite=Lax; Path=/`,
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return true;
  }

  function guardHttp(req, res) {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      res.writeHead(400, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Bad Request');
      return true;
    }
    const expectedPort = resolvePort();
    if (!isAllowedHostHeader(req.headers?.host, expectedPort)) {
      res.writeHead(403, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Forbidden');
      return true;
    }
    if (parsedUrl.pathname === '/__gm_tauri/auth') {
      return handleAuthEndpoint(req, res);
    }
    if (parsedUrl.pathname === '/__gm_tauri/enter') {
      return handleEnterEndpoint(req, res, parsedUrl);
    }
    const fetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
    if (fetchSite === 'cross-site' || !isAllowedRequestOrigin(req.headers?.origin, expectedPort)) {
      res.writeHead(403, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Forbidden');
      return true;
    }
    if (!isAuthorized(req)) {
      res.writeHead(401, {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end('Unauthorized');
      return true;
    }
    return false;
  }

  function guardUpgrade(req, socket) {
    const expectedPort = resolvePort();
    const fetchSite = String(req.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
    if (
      !isAllowedHostHeader(req.headers?.host, expectedPort)
      || fetchSite === 'cross-site'
      || !isAllowedRequestOrigin(req.headers?.origin, expectedPort)
    ) {
      if (!socket.destroyed) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
      }
      return false;
    }
    if (!isAuthorized(req)) {
      if (!socket.destroyed) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
      }
      return false;
    }
    return true;
  }

  return {
    sessionToken: activeSessionToken,
    isAuthorized,
    guardHttp,
    guardUpgrade,
  };
}

export function scrubSidecarTokenEnv(env = process.env) {
  const token = typeof env.GM_SIDECAR_TOKEN === 'string' ? env.GM_SIDECAR_TOKEN.trim() : '';
  delete env.GM_SIDECAR_TOKEN;
  return token;
}

export function scrubRustRpcTokenEnv(env = process.env) {
  const token = typeof env.GM_RUST_RPC_TOKEN === 'string' ? env.GM_RUST_RPC_TOKEN.trim() : '';
  delete env.GM_RUST_RPC_TOKEN;
  return token;
}

export async function readStartupToken({ env = process.env, stdin = process.stdin } = {}) {
  const envToken = scrubSidecarTokenEnv(env);
  const envRustRpcUrl = typeof env.GM_RUST_RPC_URL === 'string' ? env.GM_RUST_RPC_URL.trim() : '';
  const envRustRpcToken = scrubRustRpcTokenEnv(env);
  if (envToken) {
    if (typeof stdin?.resume === 'function') stdin.resume();
    return {
      token: envToken,
      ...(envRustRpcUrl ? { rustRpcUrl: envRustRpcUrl } : {}),
      ...(envRustRpcToken ? { rustRpcToken: envRustRpcToken } : {}),
      stdinEnded: Boolean(stdin?.readableEnded),
    };
  }
  if (!stdin || typeof stdin.on !== 'function') {
    throw new Error('SIDECAR_TOKEN_REQUIRED');
  }
  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    let stdinEnded = false;

    const cleanup = () => {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('close', onEnd);
      stdin.off('error', onError);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const succeed = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ...payload, stdinEnded });
    };
    const processBuffer = () => {
      const newline = buffer.indexOf('\n');
      const line = (newline === -1 ? buffer : buffer.slice(0, newline)).trim();
      if (newline === -1 && !stdinEnded) return;
      if (!line) {
        if (stdinEnded) fail(new Error('SIDECAR_TOKEN_REQUIRED'));
        return;
      }
      try {
        const parsed = JSON.parse(line);
        const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
        if (!token) throw new Error('SIDECAR_TOKEN_REQUIRED');
        const rustRpcUrl = (typeof parsed?.rustRpcUrl === 'string' ? parsed.rustRpcUrl.trim() : '') || envRustRpcUrl;
        const rustRpcToken = (typeof parsed?.rustRpcToken === 'string' ? parsed.rustRpcToken.trim() : '') || envRustRpcToken;
        succeed({
          token,
          ...(rustRpcUrl ? { rustRpcUrl } : {}),
          ...(rustRpcToken ? { rustRpcToken } : {}),
        });
      } catch {
        fail(new Error('SIDECAR_TOKEN_INVALID'));
      }
    };
    const onData = (chunk) => {
      buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      if (buffer.length > 65536) {
        fail(new Error('SIDECAR_STDIN_TOO_LARGE'));
        return;
      }
      processBuffer();
    };
    const onEnd = () => {
      stdinEnded = true;
      processBuffer();
    };
    const onError = (err) => fail(err);

    if (typeof stdin.setEncoding === 'function') stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.on('end', onEnd);
    stdin.on('close', onEnd);
    stdin.on('error', onError);
    if (typeof stdin.resume === 'function') stdin.resume();
  });
}

const MAX_HTML_REWRITE_BYTES = 4 * 1024 * 1024;
const TAURI_PTY_BRIDGE_SCRIPT = '<script>(function(){if(typeof window==="undefined"||!window.__TAURI__||!window.__TAURI__.core||window.__GM_TAURI_PTY__)return;var core=window.__TAURI__.core;window.__GM_TAURI_PTY__={spawn:function(options,onData,onExit){var channel=new core.Channel();channel.onmessage=function(msg){if(!msg)return;if(msg.kind==="data"&&typeof onData==="function")onData(msg.data,msg.sessionId);else if(msg.kind==="exit"&&typeof onExit==="function")onExit(msg.exitCode,msg.sessionId);};return core.invoke("pty_spawn",{channel:channel,options:options||{}});},write:function(sessionId,data){return core.invoke("pty_write",{sessionId:sessionId,data:data});},resize:function(sessionId,cols,rows){return core.invoke("pty_resize",{sessionId:sessionId,cols:cols,rows:rows});},kill:function(sessionId){return core.invoke("pty_kill",{sessionId:sessionId});}};})();</script>';

export function injectTauriPtyBridge(html) {
  if (typeof html !== 'string' || !html || html.includes('window.__GM_TAURI_PTY__')) {
    return html;
  }
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, (tag) => `${TAURI_PTY_BRIDGE_SCRIPT}${tag}`);
  }
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, (tag) => `${TAURI_PTY_BRIDGE_SCRIPT}${tag}`);
  }
  return html;
}

export function buildSidecarCsp(nonce, bridgePort) {
  const port = Number(bridgePort);
  const connectSrc = Number.isInteger(port) && port > 0 && port <= 65535
    ? `'self' http://127.0.0.1:${port} ws://127.0.0.1:${port} blob: data:`
    : "'self' blob: data:";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: asset: https://asset.localhost",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
    "frame-src 'self' blob: https: http:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function rewriteIndexHtml(html, { nonce } = {}) {
  const injected = injectTauriPtyBridge(html);
  if (typeof injected !== 'string' || !injected || typeof nonce !== 'string' || !nonce) {
    return injected;
  }
  return injected.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (match, attrs, body) => {
    if (/\bnonce\s*=/i.test(attrs)) return match;
    return `<script nonce="${nonce}"${attrs}>${body}</script>`;
  });
}

function isHtmlIndexRequest(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET') return false;
  const reqPath = (req.url || '/').split('?')[0];
  return reqPath === '/' || reqPath === '/index.html';
}

function buildUpstreamHeaders(reqHeaders, upstreamUrl, bridgePort, dshCookie, forceIdentityEncoding = false) {
  const headers = { ...reqHeaders };
  delete headers.authorization;
  headers.host = upstreamUrl.host;
  if (forceIdentityEncoding) {
    headers['accept-encoding'] = 'identity';
  }

  if (typeof headers.origin === 'string') {
    const bridgeOrigin = bridgePort ? `http://127.0.0.1:${bridgePort}` : '';
    if (ALLOWED_ORIGIN_SET.has(headers.origin) || (bridgeOrigin && headers.origin === bridgeOrigin)) {
      headers.origin = upstreamUrl.origin;
    }
  }

  const forwardedCookies = [];
  if (typeof headers.cookie === 'string' && headers.cookie) {
    for (const part of headers.cookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      const name = part.slice(0, eq).trim();
      if (name === TAURI_SESSION_COOKIE) continue;
      forwardedCookies.push(part.trim());
    }
  }
  if (dshCookie) forwardedCookies.push(dshCookie);
  if (forwardedCookies.length > 0) headers.cookie = forwardedCookies.join('; ');
  else delete headers.cookie;

  return headers;
}

function proxyHttpRequest(req, res, upstreamUrl, bridgePort, dshCookie) {
  const htmlIndexCandidate = isHtmlIndexRequest(req);
  const proxyReq = http.request({
    hostname: upstreamUrl.hostname,
    port: Number(upstreamUrl.port),
    method: req.method || 'GET',
    path: req.url || '/',
    headers: buildUpstreamHeaders(req.headers, upstreamUrl, bridgePort, dshCookie, htmlIndexCandidate),
    agent: false,
  }, (proxyRes) => {
    const statusCode = proxyRes.statusCode || 502;
    const contentType = String(proxyRes.headers['content-type'] || '').toLowerCase();
    const contentEncoding = String(proxyRes.headers['content-encoding'] || '').trim();
    const shouldRewriteHtml = htmlIndexCandidate
      && statusCode >= 200
      && statusCode < 300
      && contentType.includes('text/html')
      && !contentEncoding;

    if (!shouldRewriteHtml) {
      res.writeHead(statusCode, proxyRes.headers);
      proxyRes.pipe(res);
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    let bypassed = false;

    const flushRaw = () => {
      if (bypassed) return;
      bypassed = true;
      res.writeHead(statusCode, proxyRes.headers);
      for (const item of chunks) res.write(item);
      chunks.length = 0;
      proxyRes.pipe(res);
    };

    proxyRes.on('data', (chunk) => {
      if (bypassed) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_HTML_REWRITE_BYTES) {
        chunks.push(buf);
        flushRaw();
        return;
      }
      chunks.push(buf);
    });
    proxyRes.on('end', () => {
      if (bypassed) return;
      const rawHtml = Buffer.concat(chunks, totalBytes).toString('utf8');
      const nonce = crypto.randomBytes(16).toString('base64');
      const rewritten = rewriteIndexHtml(rawHtml, { nonce });
      const outBuf = Buffer.from(rewritten, 'utf8');
      const outHeaders = { ...proxyRes.headers };
      delete outHeaders['transfer-encoding'];
      outHeaders['content-length'] = String(outBuf.length);
      outHeaders['content-security-policy'] = buildSidecarCsp(nonce, bridgePort);
      outHeaders['x-content-type-options'] = 'nosniff';
      outHeaders['referrer-policy'] = 'no-referrer';
      res.writeHead(statusCode, outHeaders);
      res.end(outBuf);
    });
    proxyRes.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Upstream Unavailable');
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
  });

  const abortUpstream = () => {
    if (!proxyReq.destroyed) proxyReq.destroy();
  };
  req.on('aborted', abortUpstream);
  res.on('close', () => {
    if (!res.writableEnded) abortUpstream();
  });
  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upstream Unavailable');
    } else if (!res.destroyed) {
      res.destroy();
    }
  });
  req.pipe(proxyReq);
}

function proxyUpgradeRequest(req, socket, head, upstreamUrl, bridgePort, dshCookie, activeSockets) {
  const proxyReq = http.request({
    hostname: upstreamUrl.hostname,
    port: Number(upstreamUrl.port),
    method: req.method || 'GET',
    path: req.url || '/',
    headers: buildUpstreamHeaders(req.headers, upstreamUrl, bridgePort, dshCookie),
    agent: false,
  });

  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    activeSockets.add(socket);
    activeSockets.add(proxySocket);
    let raw = `HTTP/1.1 ${proxyRes.statusCode || 101} ${proxyRes.statusMessage || 'Switching Protocols'}\r\n`;
    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      raw += `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`;
    }
    raw += '\r\n';
    socket.write(raw);
    if (proxyHead?.length) socket.write(proxyHead);
    if (head?.length) proxySocket.write(head);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);

    const teardown = () => {
      activeSockets.delete(socket);
      activeSockets.delete(proxySocket);
      if (!socket.destroyed) socket.destroy();
      if (!proxySocket.destroyed) proxySocket.destroy();
    };
    socket.on('error', teardown);
    proxySocket.on('error', teardown);
    socket.on('close', teardown);
    proxySocket.on('close', teardown);
  });

  proxyReq.on('response', (proxyRes) => {
    let raw = `HTTP/1.1 ${proxyRes.statusCode || 502} ${proxyRes.statusMessage || 'Bad Gateway'}\r\n`;
    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      raw += `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`;
    }
    raw += '\r\n';
    socket.write(raw);
    proxyRes.pipe(socket);
  });

  proxyReq.on('error', () => {
    if (!socket.destroyed) {
      socket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      socket.destroy();
    }
  });

  proxyReq.end();
}

export function defaultDataHome(env = process.env) {
  if (env.DSH_HOME) return path.resolve(env.DSH_HOME);
  const base = process.platform === 'win32'
    ? (env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : (env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
  return path.join(base, 'GhostMetal');
}

export function stripWindowsVerbatimPrefix(value) {
  if (typeof value !== 'string') return value;
  if (value.startsWith('\\\\?\\UNC\\')) {
    return `\\\\${value.slice(8)}`;
  }
  const driveMatch = /^\\\\\?\\([A-Za-z]:)/.exec(value);
  if (driveMatch) {
    return value.slice(4);
  }
  return value;
}

export function resolveDshLayout(explicitRuntimeRoot, explicitResourcesDir) {
  const candidates = [
    explicitRuntimeRoot,
    explicitResourcesDir && path.join(explicitResourcesDir, 'runtime'),
    explicitResourcesDir,
    process.env.GM_RUNTIME_ROOT,
    process.env.GM_RESOURCES_DIR && path.join(process.env.GM_RESOURCES_DIR, 'runtime'),
    process.env.GM_RESOURCES_DIR,
    path.resolve(HERE, '../../runtime'),
    path.resolve(HERE, '../..'),
  ]
    .filter(Boolean)
    .map((dir) => stripWindowsVerbatimPrefix(dir));

  for (const dir of candidates) {
    const cli = path.join(dir, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
    if (fs.existsSync(cli)) {
      const parent = path.dirname(dir);
      const rawRes = explicitResourcesDir
        || process.env.GM_RESOURCES_DIR
        || (fs.existsSync(path.join(dir, 'plugins')) ? dir
          : fs.existsSync(path.join(parent, 'plugins')) ? parent : dir);
      const resourcesDir = stripWindowsVerbatimPrefix(rawRes);
      return {
        runtimeRoot: stripWindowsVerbatimPrefix(dir),
        resourcesDir,
        cli: stripWindowsVerbatimPrefix(cli),
      };
    }
  }
  throw new Error('DSH_RUNTIME_NOT_FOUND');
}

export async function ensureWebProfile({ resourcesDir, runtimeRoot, home, workspace, profile }) {
  const profileDir = path.join(home, 'profiles', profile);
  await fsp.mkdir(profileDir, { recursive: true });
  await fsp.mkdir(workspace, { recursive: true });
  const pkgFile = path.join(profileDir, 'package.json');
  try {
    await fsp.access(pkgFile);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    const pkg = {
      name: `gm-tauri-${profile}`,
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
    };
    await fsp.writeFile(pkgFile, JSON.stringify(pkg, null, 2) + '\n', { flag: 'wx' });
    await fsp.writeFile(path.join(profileDir, 'cordis.yml'), '[]\n', { flag: 'wx' });
    await fsp.writeFile(path.join(profileDir, 'cordis.patch.yml'), '[]\n', { flag: 'wx' });
  }

  await runAutoLegacyMigration({ resourcesDir, home });

  const distHelper = [
    path.join(resourcesDir, 'scripts/runtime/distribution.mjs'),
    path.resolve(HERE, '../runtime/distribution.mjs'),
  ].find((file) => fs.existsSync(file));

  if (distHelper && fs.existsSync(path.join(resourcesDir, 'plugins'))) {
    const { prepareDesktopProfile, publicPresets } = await import(pathToFileURL(distHelper).href);
    const hasWebAppInResources = fs.existsSync(path.join(resourcesDir, 'node_modules/@deepseek-ai/dsh-web-app/package.json'));
    const presets = hasWebAppInResources ? undefined : await publicPresets(runtimeRoot);
    await prepareDesktopProfile({
      runtimeRoot: resourcesDir,
      home,
      profileDir,
      workspace,
      ...(presets ? { presets } : {}),
      port: 0,
    });
  }
}

function emitBootProgress(onProgress, progress, message) {
  if (typeof onProgress !== 'function') return;
  try {
    onProgress(progress, message);
  } catch {}
}

async function bootDshChild({ runtimeRoot, resourcesDir, home, workspace, profile, rustRpcUrl, rustRpcToken, onProgress, timeoutMs = 90000 }) {
  const layout = resolveDshLayout(runtimeRoot, resourcesDir);
  const resolvedResources = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(resourcesDir || layout.resourcesDir)));
  void prefetchBootFiles({ resourcesDir: resolvedResources, unref: true });
  const resolvedHome = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(home || defaultDataHome())));
  const resolvedWorkspace = stripWindowsVerbatimPrefix(path.resolve(stripWindowsVerbatimPrefix(workspace || path.join(resolvedHome, 'workspace'))));
  emitBootProgress(onProgress, 'preparing_profile', 'Preparing local profile...');
  await ensureWebProfile({
    resourcesDir: resolvedResources,
    runtimeRoot: layout.runtimeRoot,
    home: resolvedHome,
    workspace: resolvedWorkspace,
    profile,
  });

  const childEnv = { ...process.env };
  delete childEnv.GM_SIDECAR_TOKEN;
  delete childEnv.GM_RUST_RPC_TOKEN;
  if (rustRpcUrl) childEnv.GM_RUST_RPC_URL = rustRpcUrl;
  if (rustRpcToken) childEnv.GM_RUST_RPC_TOKEN = rustRpcToken;
  childEnv.DSH_HOME = resolvedHome;
  childEnv.GM_STATE_DIR = resolvedHome;
  childEnv.GM_DESKTOP_RUNTIME = 'tauri';
  childEnv.GM_RESOURCES_DIR = resolvedResources;
  childEnv.DSH_TELEMETRY_DISABLED = '1';
  childEnv.NODE_NO_WARNINGS = '1';
  if (!childEnv.NODE_COMPILE_CACHE || !childEnv.NODE_COMPILE_CACHE.trim()) {
    const compileCacheDir = path.join(resolvedHome, 'node-compile-cache');
    await fsp.mkdir(compileCacheDir, { recursive: true }).catch(() => {});
    childEnv.NODE_COMPILE_CACHE = compileCacheDir;
  }
  const nodeModulesDir = stripWindowsVerbatimPrefix(path.join(layout.runtimeRoot, 'node_modules'));
  childEnv.GM_RUNTIME_NODE_MODULES = nodeModulesDir;
  childEnv.NODE_PATH = childEnv.NODE_PATH
    ? `${nodeModulesDir}${path.delimiter}${childEnv.NODE_PATH}`
    : nodeModulesDir;

  const esmHookPath = [
    path.join(resolvedResources, 'scripts/tauri/esm-resolve-hook.mjs'),
    path.join(HERE, 'esm-resolve-hook.mjs'),
  ].find((file) => fs.existsSync(file));

  emitBootProgress(onProgress, 'starting_dsh', 'Starting local runtime engine...');
  const nodeArgs = [
    ...(esmHookPath ? ['--import', pathToFileURL(esmHookPath).href] : []),
    layout.cli,
    '--profile',
    profile,
    '--port',
    '0',
    '--no-open',
  ];
  const child = spawn(stripWindowsVerbatimPrefix(process.execPath), nodeArgs, {
    cwd: resolvedResources,
    env: childEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const logs = [];
  const dshUrl = await new Promise((resolve, reject) => {
    let settled = false;
    let stdoutBuf = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`DSH_BOOT_TIMEOUT: ${logs.join('')}`));
    }, timeoutMs);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      logs.push(chunk);
      stdoutBuf += chunk;
      const match = /^dsh web:\s*(https?:\/\/127\.0\.0\.1:\d+\S*)/m.exec(stdoutBuf);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(new URL(match[1]));
      }
    });
    child.stderr.on('data', (chunk) => logs.push(chunk));
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`DSH_EXITED_${code}: ${logs.join('')}`)));
  });

  emitBootProgress(onProgress, 'connecting_session', 'Connecting local session...');
  let dshCookie = null;
  try {
    const exchange = await fetch(dshUrl.href, { redirect: 'manual' });
    const setCookies = typeof exchange.headers.getSetCookie === 'function'
      ? exchange.headers.getSetCookie()
      : [];
    const first = setCookies[0] || exchange.headers.get('set-cookie');
    if (first) dshCookie = first.split(';')[0].trim();
    await exchange.body?.cancel();
  } catch {}

  const stopChild = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = new Promise((resolve) => child.once('close', resolve));
    child.kill('SIGTERM');
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1500).unref())]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 500).unref())]);
    }
  };

  return { upstreamUrl: new URL(dshUrl.origin), dshCookie, child, stopChild };
}

export async function startSidecarBridge(options = {}) {
  const envToken = scrubSidecarTokenEnv(process.env);
  const envRustRpcUrl = typeof process.env.GM_RUST_RPC_URL === 'string' ? process.env.GM_RUST_RPC_URL.trim() : '';
  const envRustRpcToken = scrubRustRpcTokenEnv(process.env);
  const token = typeof options.token === 'string' && options.token.trim()
    ? options.token.trim()
    : envToken;
  const rustRpcUrl = typeof options.rustRpcUrl === 'string' && options.rustRpcUrl.trim()
    ? options.rustRpcUrl.trim()
    : envRustRpcUrl;
  const rustRpcToken = typeof options.rustRpcToken === 'string' && options.rustRpcToken.trim()
    ? options.rustRpcToken.trim()
    : envRustRpcToken;
  let boundPort = 0;
  const guard = createSidecarAuthGuard({
    token,
    sessionToken: options.sessionToken,
    getPort: () => boundPort,
  });

  let upstreamUrl = options.upstreamUrl ? new URL(options.upstreamUrl) : null;
  let dshCookie = options.dshCookie || null;
  let dshRuntime = null;
  if (!options.handler && !upstreamUrl) {
    dshRuntime = await bootDshChild({
      runtimeRoot: options.runtimeRoot,
      resourcesDir: options.resourcesDir,
      home: options.home,
      workspace: options.workspace,
      profile: options.profile || 'web',
      rustRpcUrl,
      rustRpcToken,
      onProgress: options.onProgress,
    });
    upstreamUrl = dshRuntime.upstreamUrl;
    dshCookie = dshRuntime.dshCookie;
  }

  const activeSockets = new Set();
  const server = http.createServer((req, res) => {
    if (guard.guardHttp(req, res)) return;
    if (typeof options.handler === 'function') {
      Promise.resolve(options.handler(req, res)).catch((err) => {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(err instanceof Error ? err.message : 'Internal Error');
        } else if (!res.destroyed) {
          res.destroy();
        }
      });
      return;
    }
    proxyHttpRequest(req, res, upstreamUrl, server.address()?.port, dshCookie);
  });

  server.on('upgrade', (req, socket, head) => {
    if (!guard.guardUpgrade(req, socket)) return;
    if (typeof options.onUpgrade === 'function') {
      activeSockets.add(socket);
      socket.once('close', () => activeSockets.delete(socket));
      Promise.resolve(options.onUpgrade(req, socket, head)).catch(() => {
        if (!socket.destroyed) socket.destroy();
      });
      return;
    }
    if (upstreamUrl) {
      proxyUpgradeRequest(req, socket, head, upstreamUrl, server.address()?.port, dshCookie, activeSockets);
      return;
    }
    socket.write('HTTP/1.1 501 Not Implemented\r\n\r\n');
    socket.destroy();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  boundPort = port;

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const socket of activeSockets) {
      if (!socket.destroyed) socket.destroy();
    }
    activeSockets.clear();
    server.closeAllConnections?.();
    await Promise.all([
      Promise.race([
        new Promise((resolve) => server.close(() => resolve())),
        new Promise((resolve) => setTimeout(resolve, 1000).unref()),
      ]),
      dshRuntime ? dshRuntime.stopChild() : Promise.resolve(),
    ]);
  };

  return {
    server,
    port,
    pid: process.pid,
    guard,
    upstreamUrl: upstreamUrl ? upstreamUrl.href : null,
    close,
  };
}

async function runCli() {
  const { values } = parseArgs({
    options: {
      upstream: { type: 'string' },
      'runtime-root': { type: 'string' },
      'resources-dir': { type: 'string' },
      home: { type: 'string' },
      workspace: { type: 'string' },
      profile: { type: 'string', default: 'web' },
    },
    strict: false,
  });

  const { token, rustRpcUrl, rustRpcToken, stdinEnded } = await readStartupToken({ env: process.env, stdin: process.stdin });
  const progressEnabled = process.env.GM_SIDECAR_PROGRESS === '1';
  const bridge = await startSidecarBridge({
    token,
    rustRpcUrl,
    rustRpcToken,
    upstreamUrl: values.upstream || process.env.GM_SIDECAR_UPSTREAM,
    runtimeRoot: values['runtime-root'],
    resourcesDir: values['resources-dir'],
    home: values.home,
    workspace: values.workspace,
    profile: values.profile || 'web',
    ...(progressEnabled
      ? {
          onProgress: (progress, message) => {
            process.stdout.write(JSON.stringify({ progress, message }) + '\n');
          },
        }
      : {}),
  });

  process.stdout.write(JSON.stringify({ port: bridge.port, pid: process.pid, ready: true }) + '\n');

  let exiting = false;
  const shutdown = async () => {
    if (exiting) return;
    exiting = true;
    const safetyTimer = setTimeout(() => process.exit(0), 3500);
    safetyTimer.unref();
    try { await bridge.close(); } catch {}
    process.exit(0);
  };

  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  if (stdinEnded) {
    await shutdown();
  }
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  }
})();

if (isEntrypoint) {
  runCli().catch((err) => {
    process.stderr.write((err instanceof Error ? err.message : String(err)) + '\n');
    process.exit(1);
  });
}
