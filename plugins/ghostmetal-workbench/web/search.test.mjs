import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWebReader, Worker } from './index.mjs';
import { pythonCandidates } from '../runtime-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const python = pythonCandidates({ environmentKey: 'GM_WEB_TEST_PYTHON' })[0];
assert(python, 'Python 3 is required for keyless search regression tests');

// Stdlib-only FetcherSession + optional lxml shim so this suite runs identically
// on bare CI Python (no wheels) and on staged Scrapling/lxml environments.
const SITECUSTOMIZE = `
import http.cookiejar, html.parser, sys, types, urllib.error, urllib.parse, urllib.request

class _Resp:
    def __init__(self, status, body, headers=None):
        self.status = status
        self.html_content = body
        self.headers = headers or {}

_SESSION_COUNTER = 0

class _LoopbackSession:
    def __init__(self, **kwargs):
        global _SESSION_COUNTER
        _SESSION_COUNTER += 1
        self._sid = _SESSION_COUNTER
        self._jar = http.cookiejar.CookieJar()
        self._opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self._jar))

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def _req(self, method, url, data=None, timeout=15):
        encoded = urllib.parse.urlencode(data).encode('utf-8') if isinstance(data, dict) else data
        req = urllib.request.Request(url, data=encoded, method=method, headers={'X-Session-Id': str(self._sid)})
        try:
            with self._opener.open(req, timeout=timeout) as r:
                return _Resp(r.status, r.read().decode('utf-8', 'replace'), dict(r.headers.items()))
        except urllib.error.HTTPError as e:
            return _Resp(e.code, e.read().decode('utf-8', 'replace'), dict(e.headers.items()))

    def get(self, url, timeout=15, **kwargs):
        return self._req('GET', url, timeout=timeout)

    def post(self, url, data=None, timeout=15, **kwargs):
        return self._req('POST', url, data=data, timeout=timeout)

# Always use loopback-tracking session so cookie-jar rotation is observable in HTTP headers.
for name in ('scrapling', 'scrapling.fetchers', 'camoufox', 'camoufox.sync_api', 'camoufox.pkgman', 'camoufox.addons'):
    mod = types.ModuleType(name)
    mod.__path__ = []
    sys.modules[name] = mod
sys.modules['scrapling.fetchers'].FetcherSession = _LoopbackSession
sys.modules['camoufox.sync_api'].Camoufox = lambda **kw: None
sys.modules['camoufox.pkgman'].camoufox_path = lambda: '/offline-unused'
sys.modules['camoufox.addons'].DefaultAddons = type('DefaultAddons', (), {})

try:
    import lxml.html  # noqa: F401
except ImportError:
    class _Node:
        def __init__(self, tag, attrs=None, parent=None):
            self.tag = tag
            self.attrs = dict(attrs or {})
            self.parent = parent
            self.children = []
            self.texts = []

        def get(self, key, default=None):
            return self.attrs.get(key, default)

        def text_content(self):
            parts = list(self.texts)
            for c in self.children:
                parts.append(c.text_content())
            return ''.join(parts)

        def getnext(self):
            if not self.parent:
                return None
            siblings = self.parent.children
            idx = siblings.index(self)
            return siblings[idx + 1] if idx + 1 < len(siblings) else None

        def _walk(self):
            yield self
            for c in self.children:
                yield from c._walk()

        def _has_class(self, token):
            return token in (self.attrs.get('class') or '')

        def xpath(self, expr):
            if expr == 'ancestor::tr[1]':
                cur = self.parent
                while cur:
                    if cur.tag == 'tr':
                        return [cur]
                    cur = cur.parent
                return []
            if expr == "//a[contains(@class,'result-link')]":
                return [n for n in self._walk() if n.tag == 'a' and n._has_class('result-link')]
            if expr in ("//td[contains(@class,'result-snippet')]", ".//td[contains(@class,'result-snippet')]"):
                return [n for n in self._walk() if n.tag == 'td' and n._has_class('result-snippet')]
            if expr == "//div[contains(@class,'result') and .//a[contains(@class,'result__a')]]":
                return [n for n in self._walk() if n.tag == 'div' and n._has_class('result') and any(c.tag == 'a' and c._has_class('result__a') for c in n._walk())]
            if expr in (".//a[contains(@class,'result__a')]", "//a[contains(@class,'result__a')]"):
                return [n for n in self._walk() if n.tag == 'a' and n._has_class('result__a')]
            if expr == ".//*[contains(@class,'result__snippet')]":
                return [n for n in self._walk() if n._has_class('result__snippet')]
            if expr == "//li[contains(@class,'b_algo')]":
                return [n for n in self._walk() if n.tag == 'li' and n._has_class('b_algo')]
            if expr == ".//h2//a[@href]":
                out = []
                for h2 in (n for n in self._walk() if n.tag == 'h2'):
                    out.extend(a for a in h2._walk() if a.tag == 'a' and a.get('href'))
                return out
            if expr == ".//div[contains(@class,'b_caption')]//p | .//p[contains(@class,'b_lineclamp')]":
                out = []
                for n in self._walk():
                    if n.tag == 'p' and (n._has_class('b_lineclamp') or (n.parent and n.parent.tag == 'div' and n.parent._has_class('b_caption'))):
                        out.append(n)
                return out
            return []

    class _Parser(html.parser.HTMLParser):
        def __init__(self):
            super().__init__()
            self.root = _Node('root')
            self.stack = [self.root]
        def handle_starttag(self, tag, attrs):
            node = _Node(tag.lower(), attrs, self.stack[-1])
            self.stack[-1].children.append(node)
            if tag.lower() not in ('br', 'hr', 'img', 'input', 'meta', 'link'):
                self.stack.append(node)
        def handle_endtag(self, tag):
            t = tag.lower()
            for i in range(len(self.stack) - 1, 0, -1):
                if self.stack[i].tag == t:
                    del self.stack[i:]
                    break
        def handle_data(self, data):
            self.stack[-1].texts.append(data)

    def _fromstring(raw, base_url=None):
        p = _Parser()
        p.feed(raw if isinstance(raw, str) else raw.decode('utf-8', 'replace'))
        return p.root

    lxml_mod = types.ModuleType('lxml')
    lxml_mod.__path__ = []
    lhtml_mod = types.ModuleType('lxml.html')
    lhtml_mod.fromstring = _fromstring
    lxml_mod.html = lhtml_mod
    sys.modules['lxml'] = lxml_mod
    sys.modules['lxml.html'] = lhtml_mod
`;

function makeFactory(fixtureDir, extraEnv = {}) {
  return (pyPath, stateDir) => new Worker(pyPath, stateDir, {
    launchProcess: (command, args, options) => spawn(
      command,
      ['-I', '-B', '-X', 'utf8', path.join(here, 'tests/isolated_launcher.py'), fixtureDir, args.at(-1)],
      { ...options, env: { ...options.env, ...extraEnv } },
    ),
  });
}

function encodeBingUrl(url) {
  const b64 = Buffer.from(url, 'utf8').toString('base64url').replace(/=+$/, '');
  return `https://www.bing.com/ck/a?!&&u=a1${b64}&ntb=1`;
}

test('keyless search classifies anomaly HTTP 200, rotates cookie jar, cools down, and falls back to ddg-lite with uddg + snippets', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-search-test-'));
  await fs.writeFile(path.join(temp, 'sitecustomize.py'), SITECUSTOMIZE, 'utf8');

  const hits = [];
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    const sid = req.headers['x-session-id'];
    const cookie = req.headers.cookie || '';
    hits.push({ path: parsed.pathname, query: parsed.searchParams.get('q'), sid, cookie });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    if (parsed.pathname === '/ddg-html') {
      res.setHeader('Set-Cookie', 'anomaly_flag=poisoned; Path=/');
      return res.end('<html><body><div class="anomaly-modal">Unfortunately, bots use DuckDuckGo too. Please complete the following challenge.</div></body></html>');
    }
    if (parsed.pathname === '/ddg-lite') {
      const target = encodeURIComponent('https://docs.example.com/guide?ref=lite');
      return res.end(`<html><body><table>
        <tr><td>1.</td><td><a class="result-link" href="//duckduckgo.com/l/?uddg=${target}&rut=abc123">Lite Result Title</a></td></tr>
        <tr><td></td><td class="result-snippet">Extracted snippet from DDG Lite sibling row.</td></tr>
      </table></body></html>`);
    }
    res.statusCode = 404;
    res.end('<html><body>not found</body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoints = { 'ddg-html': `${base}/ddg-html`, 'ddg-lite': `${base}/ddg-lite`, 'bing-html': `${base}/bing`, _order: ['ddg-html', 'ddg-lite', 'bing-html'] };

  const reader = createWebReader({
    pythonPath: python,
    cacheDir: path.join(temp, 'cache'),
    stateDir: path.join(temp, 'state'),
    allowPrivateForTests: true,
    createWorker: makeFactory(temp, { GM_WEB_SEARCH_MIN_INTERVAL_SEC: '0', GM_WEB_SEARCH_JITTER_SEC: '0', GM_WEB_SEARCH_COOLDOWN_SEC: '60' }),
  });
  t.after(async () => {
    await reader.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  });

  // 1. First query: ddg-html returns HTTP 200 anomaly -> rotates cookie jar + cools down -> ddg-lite succeeds with uddg + snippet
  const first = await reader.search('alpha query', { _testEndpoints: endpoints });
  assert.equal(first.status, 'ok', JSON.stringify(first));
  assert.equal(first.method, 'ddg-lite');
  assert.equal(first.results.length, 1);
  assert.equal(first.results[0].url, 'https://docs.example.com/guide?ref=lite');
  assert.equal(first.results[0].title, 'Lite Result Title');
  assert.match(first.results[0].snippet, /DDG Lite sibling row/);
  assert.equal(first.attempts[0].engine, 'ddg-html');
  assert.equal(first.attempts[0].outcome, 'blocked_200_anomaly');
  assert.equal(first.attempts[0].cookieJarRotated, true);
  assert.equal(first.attempts[1].engine, 'ddg-lite');
  assert.equal(first.attempts[1].outcome, 'ok');
  assert.ok(first.diagnostics.engineCooldowns['ddg-html'] > 0);

  // 2. Second unique query during cooldown: skips ddg-html completely and routes straight to ddg-lite
  const ddgHtmlHitsBefore = hits.filter(h => h.path === '/ddg-html').length;
  const second = await reader.search('beta unique query', { _testEndpoints: endpoints });
  assert.equal(second.status, 'ok');
  assert.equal(second.method, 'ddg-lite');
  assert.equal(hits.filter(h => h.path === '/ddg-html').length, ddgHtmlHitsBefore, 'ddg-html must be skipped during cooldown');
  assert.equal(second.attempts[0].engine, 'ddg-html');
  assert.equal(second.attempts[0].outcome, 'cooldown_skipped');
  // Separate session for ddg-lite must never carry ddg-html anomaly cookie
  assert.ok(hits.filter(h => h.path === '/ddg-lite').every(h => !h.cookie.includes('anomaly_flag')));
});

test('keyless search falls back to bing-html with base64 URL decode, distinguishes empty vs layout change, and preserves good cache', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-search-fallback-'));
  await fs.writeFile(path.join(temp, 'sitecustomize.py'), SITECUSTOMIZE, 'utf8');

  let mode = 'bing-ok';
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (parsed.pathname === '/ddg-html') {
      if (mode === 'empty') return res.end('<html><body><div class="no-results">No results.</div></body></html>');
      if (mode === 'layout') return res.end('<html><body><div>' + 'completely redesigned markup '.repeat(15) + '</div></body></html>');
      res.statusCode = 202;
      return res.end('<html><body>anomaly challenge</body></html>');
    }
    if (parsed.pathname === '/ddg-lite') {
      if (mode === 'empty') return res.end('<html><body>No more results.</body></html>');
      if (mode === 'layout') return res.end('<html><body><div>' + 'unrecognized lite markup '.repeat(15) + '</div></body></html>');
      res.statusCode = 429;
      return res.end('<html><body>Too Many Requests</body></html>');
    }
    if (parsed.pathname === '/bing') {
      if (mode === 'empty') return res.end('<html><body>There are no results for this query.</body></html>');
      if (mode === 'layout') return res.end('<html><body><div>' + 'changed bing markup '.repeat(15) + '</div></body></html>');
      if (mode === 'all-fail') { res.statusCode = 429; return res.end('<html><body>rate limit</body></html>'); }
      const ck = encodeBingUrl('https://kernel.example.org/notes');
      return res.end(`<html><body><ol id="b_results"><li class="b_algo"><h2><a href="${ck}">Kernel Notes</a></h2><div class="b_caption"><p>Decoded Bing fallback snippet.</p></div></li></ol></body></html>`);
    }
    res.statusCode = 404;
    res.end('');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoints = { 'ddg-html': `${base}/ddg-html`, 'ddg-lite': `${base}/ddg-lite`, 'bing-html': `${base}/bing`, _order: ['ddg-html', 'ddg-lite', 'bing-html'] };

  const reader = createWebReader({
    pythonPath: python,
    cacheDir: path.join(temp, 'cache'),
    stateDir: path.join(temp, 'state'),
    allowPrivateForTests: true,
    createWorker: makeFactory(temp, { GM_WEB_SEARCH_MIN_INTERVAL_SEC: '0', GM_WEB_SEARCH_JITTER_SEC: '0', GM_WEB_SEARCH_COOLDOWN_SEC: '1', GM_WEB_SEARCH_NEG_TTL_SEC: '25' }),
  });
  t.after(async () => {
    await reader.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  });

  // 1. Both DDG engines blocked -> falls back to Bing HTML with decoded direct URL
  const ok = await reader.search('cached topic', { _testEndpoints: endpoints });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.method, 'bing-html');
  assert.equal(ok.results[0].url, 'https://kernel.example.org/notes');
  assert.match(ok.results[0].snippet, /Decoded Bing/);

  // 2. Refresh fails across all engines -> returns structured failure, MUST NOT overwrite positive cache
  mode = 'all-fail';
  const failedRefresh = await reader.search('cached topic', { refresh: true, _testEndpoints: endpoints });
  assert.equal(failedRefresh.status, 'failed');
  assert.ok(['blocked_200_anomaly', 'rate_limited'].includes(failedRefresh.failureKind));
  assert.ok(failedRefresh.attempts.length >= 1);

  const stillCached = await reader.search('cached topic', { _testEndpoints: endpoints });
  assert.equal(stillCached.status, 'ok');
  assert.equal(stillCached.cached, true);
  assert.equal(stillCached.results[0].url, 'https://kernel.example.org/notes');

  // Wait for 1s test cooldown to clear so layout & empty paths run freshly
  await new Promise(resolve => setTimeout(resolve, 1100));

  // 3. Layout change on HTTP 200 -> explicitly classified parse_layout_changed
  mode = 'layout';
  const layout = await reader.search('layout probe', { _testEndpoints: endpoints });
  assert.equal(layout.status, 'failed');
  assert.equal(layout.failureKind, 'parse_layout_changed');
  assert.equal(layout.attempts.every(a => a.outcome === 'parse_layout_changed'), true);

  // 4. Genuine empty results -> status ok with empty: true (not blocked)
  mode = 'empty';
  const empty = await reader.search('genuine zero match query', { _testEndpoints: endpoints });
  assert.equal(empty.status, 'ok');
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.results, []);
});

test('keyless search serializes with rate pacing, deduplicates parallel identical calls, and aborts immediately on stop signal', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-search-pace-'));
  await fs.writeFile(path.join(temp, 'sitecustomize.py'), SITECUSTOMIZE, 'utf8');

  const hitTimes = [];
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (parsed.pathname === '/slow-ddg') {
      // Hold connection open to test immediate abort cancellation
      const timer = setTimeout(() => { if (!res.writableEnded) res.end('<html></html>'); }, 10_000);
      timer.unref();
      return;
    }
    hitTimes.push(Date.now());
    const target = encodeURIComponent('https://paced.example.com/item');
    res.end(`<html><body><div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=${target}">Paced Result</a><a class="result__snippet">Snippet</a></div></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const endpoints = { 'ddg-html': `${base}/ddg-html`, _order: ['ddg-html'] };
  const slowEndpoints = { 'ddg-html': `${base}/slow-ddg`, _order: ['ddg-html'] };

  const reader = createWebReader({
    pythonPath: python,
    cacheDir: path.join(temp, 'cache'),
    stateDir: path.join(temp, 'state'),
    allowPrivateForTests: true,
    createWorker: makeFactory(temp, { GM_WEB_SEARCH_MIN_INTERVAL_SEC: '0.35', GM_WEB_SEARCH_JITTER_SEC: '0', GM_WEB_SEARCH_COOLDOWN_SEC: '60' }),
  });
  t.after(async () => {
    await reader.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  });

  // 1. Pre-aborted signal rejects immediately before dispatch without touching server
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(reader.search('never dispatched', { signal: preAborted.signal, _testEndpoints: endpoints }), err => {
    assert.equal(err.code, 'cancelled');
    assert.match(err.message, /Cancelled by user\/steering before dispatch/);
    return true;
  });
  assert.equal(hitTimes.length, 0);

  // 2. Two parallel identical calls deduplicate to 1 hit; a distinct second query waits >= min-interval
  const [dup1, dup2, distinct] = await Promise.all([
    reader.search('same query', { _testEndpoints: endpoints }),
    reader.search('same query', { _testEndpoints: endpoints }),
    reader.search('second unique query', { _testEndpoints: endpoints }),
  ]);
  assert.equal(dup1.status, 'ok');
  assert.equal(dup2.status, 'ok');
  assert.equal(distinct.status, 'ok');
  assert.equal(hitTimes.length, 2, 'identical parallel calls must deduplicate');
  assert.ok(hitTimes[1] - hitTimes[0] >= 280, `distinct queries must respect min-interval pacing, got ${hitTimes[1] - hitTimes[0]}ms`);

  // 3. Aborting an in-flight slow search settles immediately and recovers for next request
  const inflightAbort = new AbortController();
  let abortAt = 0;
  setTimeout(() => { abortAt = Date.now(); inflightAbort.abort(); }, 150);
  await assert.rejects(reader.search('slow query', { signal: inflightAbort.signal, _testEndpoints: slowEndpoints }), err => {
    assert.equal(err.code, 'cancelled');
    return true;
  });
  assert.ok(Date.now() - abortAt < 1500, 'in-flight search must cancel promptly on user stop');

  const recovered = await reader.search('after cancel query', { _testEndpoints: endpoints });
  assert.equal(recovered.status, 'ok');
  assert.equal(recovered.results[0].url, 'https://paced.example.com/item');
});
