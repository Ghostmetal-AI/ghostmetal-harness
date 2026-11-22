import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWebReader } from './index.mjs';

const paragraph = 'A controlled public research page provides a description of a microbiology experiment, its methods, measured outcomes, and the interpretation of the evidence. This text is fixture data and does not assert a scientific finding. '.repeat(4);
const page = (body, title = 'Research fixture') => `<html><head><title>${title}</title><link rel="canonical" href="/canonical" /></head><body><nav>Navigation should be removed</nav><main>${body}</main></body></html>`;
const counts = new Map();
const server = http.createServer((req, res) => {
  const count = (counts.get(req.url) ?? 0) + 1; counts.set(req.url, count);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.url === '/text') return res.end(page(`<h1>Readable title</h1><p>${paragraph}</p><table><tr><th>Group</th><th>Count</th></tr><tr><td>Fixture</td><td>3</td></tr></table><a href="/source">Original source</a>`));
  if (req.url === '/javascript') return res.end(page(`<div id="app"></div><script>setTimeout(() => document.querySelector('#app').innerHTML = '<h1>Rendered research</h1><p>${paragraph}</p>', 300);</script>`));
  if (req.url === '/slow-subresource') return res.end(page(`<p>${paragraph}</p><script src="/pending.js"></script>`));
  if (req.url === '/pending.js') return;
  if (req.url === '/captcha') return res.end(page('<p>Confirm you are human to continue.</p><div class="g-recaptcha"></div>', 'Verify you are human'));
  if (req.url === '/login') return res.end(page('<p>Log in to your account.</p><form><input type="password" /></form>', 'Sign in'));
  if (req.url === '/paywall') return res.end(page('<p>Purchase this article to read the full text.</p>'));
  if (req.url === '/redirect') { res.statusCode = 302; res.setHeader('Location', '/text'); return res.end(); }
  if (req.url === '/slow') return setTimeout(() => res.end(page(`<p>${paragraph}</p>`)), 2500);
  if (req.url === '/timeout-fallback' && count === 1) return setTimeout(() => res.end(page(`<p>${paragraph}</p>`)), 11000);
  if (req.url === '/timeout-fallback') return res.end(page(`<p>${paragraph}</p>`));
  res.statusCode = 404; res.end(page('<p>Not found</p>'));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-web-test-'));
const reader = createWebReader({cacheDir: path.join(temporary, 'cache'), stateDir: path.join(temporary, 'reader-state'), allowPrivateForTests: true});
const restricted = createWebReader({cacheDir: path.join(temporary, 'restricted'), stateDir: path.join(temporary, 'restricted-state')});

test.after(async () => { await reader.close(); await restricted.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(temporary, {recursive:true,force:true}); });

test('isolated runtimes and installed Camoufox are available', async () => {
  const result = await reader.status(); assert.equal(result.available, true); assert.equal(result.browserInstalled, true); assert.equal(result.automaticCaptchaSolving, false);
});
test('fast path extracts readable text, table, canonical URL and source links', async () => {
  const result = await reader.fetchPage(`${base}/text`, {mode:'fast'});
  assert.equal(result.status, 'ok'); assert.equal(result.method, 'scrapling-http'); assert.match(result.text, /Fixture \| 3/);
  assert.equal(result.canonicalUrl, `${base}/canonical`); assert.equal(result.links[0].url, `${base}/source`); assert.doesNotMatch(result.text, /Navigation should/);
});
test('identical requests reuse local cache and concurrent requests deduplicate', async () => {
  const before = counts.get('/text');
  const cached = await reader.fetchPage(`${base}/text`, {mode:'fast'}); assert.equal(cached.cached, true); assert.equal(counts.get('/text'), before);
  const one = reader.fetchPage(`${base}/text?unique=1`, {mode:'fast'}); const two = reader.fetchPage(`${base}/text?unique=1`, {mode:'fast'});
  await Promise.all([one,two]); assert.equal(counts.get('/text?unique=1'), 1);
});
test('JavaScript shell falls back to real Camoufox and extracts rendered body', async () => {
  const result = await reader.fetchPage(`${base}/javascript`, {mode:'auto',timeoutMs:50000});
  assert.equal(result.status,'ok',JSON.stringify(result)); assert.equal(result.method,'camoufox'); assert.match(result.text,/Rendered research/); assert.equal(result.attempts.length,2);
});
test('captcha, login and paywall do not trigger browser solving or authentication', async () => {
  for (const [url,status] of [['captcha','needs_user'],['login','needs_user'],['paywall','partial']]) {
    const result=await reader.fetchPage(`${base}/${url}`,{mode:'auto'}); assert.equal(result.status,status,JSON.stringify(result)); assert.equal(result.method,'scrapling-http'); assert.equal(result.attempts.length,1);
  }
});
test('normal redirects are resolved and provenance retains destination', async () => {
  const result=await reader.fetchPage(`${base}/redirect`,{mode:'fast'}); assert.equal(result.status,'ok'); assert.equal(result.url,`${base}/text`);
});
test('a connection timeout falls back to the browser within the total budget', async () => {
  const start=Date.now(); const result=await reader.fetchPage(`${base}/timeout-fallback`,{mode:'auto',timeoutMs:50000});
  assert.equal(result.status,'ok',JSON.stringify(result)); assert.equal(result.method,'camoufox'); assert.equal(result.attempts[0].error,'timeout'); assert.ok(Date.now()-start < 50000);
});
test('a permanently parser-blocking script is bounded and the next request recovers', async () => {
  const start=Date.now();
  const result=await reader.fetchPage(`${base}/slow-subresource`,{mode:'browser',timeoutMs:8000});
  assert.equal(result.status,'failed',JSON.stringify(result)); assert.equal(result.error.code,'timeout');
  assert.ok(Date.now()-start<11000);
  const next=await reader.fetchPage(`${base}/text`,{mode:'fast',refresh:true}); assert.equal(next.status,'ok');
});
test('bounded fast timeout is a structured failure and does not break next request', async () => {
  const result=await reader.fetchPage(`${base}/slow`,{mode:'fast',timeoutMs:1000}); assert.equal(result.status,'failed');
  const next=await reader.fetchPage(`${base}/text`,{mode:'fast'}); assert.equal(next.status,'ok');
});
test('private URLs and credential URLs are blocked by the production reader', async () => {
  const result=await restricted.fetchPage(`${base}/text`,{mode:'auto'}); assert.equal(result.error.code,'private_address');
  const auth=await reader.fetchPage('https://user:secret@example.com'); assert.equal(auth.error.code,'invalid_url');
  const file=await reader.fetchPage('file:///C:/Windows/win.ini'); assert.equal(file.error.code,'invalid_url');
  const token=await reader.fetchPage('https://example.com/article?api_key=never-store-me'); assert.equal(token.error.code,'credential_url'); assert.doesNotMatch(JSON.stringify(token),/never-store-me/);
});
test('queued operations expire without executing their network request', async () => {
  const slow=reader.fetchPage(`${base}/slow`,{mode:'fast',timeoutMs:5000,refresh:true});
  const before=counts.get('/text?queued-expire=1') ?? 0;
  const start=Date.now();
  const waiting=await reader.fetchPage(`${base}/text?queued-expire=1`,{mode:'fast',timeoutMs:1000,refresh:true});
  assert.equal(waiting.error.code,'queue_timeout'); assert.ok(Date.now()-start < 1800);
  await slow; assert.equal(counts.get('/text?queued-expire=1') ?? 0,before);
});
