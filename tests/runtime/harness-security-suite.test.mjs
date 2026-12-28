import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_TAURI_ORIGINS,
  buildSidecarCsp,
  createSidecarAuthGuard,
  rewriteIndexHtml,
  startSidecarBridge,
} from '../../scripts/tauri/sidecar-entry.mjs';
import { requestLocalJson } from '../../scripts/runtime/local-rpc.mjs';
import { requestDeviceCode } from '../../plugins/ghostmetal-account/account-core.mjs';
import * as nativeGuardPlugin from '../../plugins/ghostmetal-assurance/native-guards.mjs';
import { pythonCandidates } from '../../plugins/ghostmetal-workbench/runtime-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function rawHttp({ port, method = 'GET', pathName = '/', headers = {} }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      const lines = [`${method} ${pathName} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      lines.push('Connection: close');
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    socket.on('data', (chunk) => { raw += chunk; });
    socket.on('end', () => {
      const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(raw.split('\r\n', 1)[0] || '')?.[1] ?? 0);
      resolve({ status, raw });
    });
    socket.on('error', reject);
  });
}

function rawUpgrade({ port, pathName = '/api/remote.mux', headers = {} }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let head = '';
    let settled = false;
    socket.on('connect', () => {
      const lines = [
        `GET ${pathName} HTTP/1.1`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13',
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      ];
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    socket.on('data', (chunk) => {
      head += chunk.toString('utf8');
      if (!settled && head.includes('\r\n\r\n')) {
        settled = true;
        resolve({ head, socket });
      }
    });
    socket.on('end', () => {
      if (!settled) { settled = true; resolve({ head, socket }); }
    });
    socket.on('error', (err) => { if (!settled) reject(err); });
  });
}

// OpenCode CVE-2026-22812 + DeepSeek Harness api-request-trust
test('[CVE-2026-22812 / DSH trust] sidecar and local-rpc reject DNS rebinding, cross-site, opaque origin, and non-loopback targets', async (t) => {
  const token = crypto.randomBytes(24).toString('hex');
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => upstream.close(() => resolve())));

  const bridge = await startSidecarBridge({ token, upstreamUrl: `http://127.0.0.1:${upstream.address().port}` });
  t.after(() => bridge.close());

  const validHost = `127.0.0.1:${bridge.port}`;
  for (const host of [`rebind.attacker.example:${bridge.port}`, '127.0.0.1:1', '0.0.0.0:' + bridge.port, '[::1]:' + bridge.port, 'localhost:' + bridge.port, `127.0.0.1:${bridge.port}/path`, `user@127.0.0.1:${bridge.port}`]) {
    const res = await rawHttp({ port: bridge.port, pathName: '/api/shell', headers: { Host: host, Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 403, `expected 403 for Host=${host}`);
  }

  for (const origin of ['null', 'https://attacker.example', 'file://', 'ftp://127.0.0.1', `http://127.0.0.1:${bridge.port + 1}`]) {
    const res = await rawHttp({ port: bridge.port, pathName: '/api/shell', headers: { Host: validHost, Origin: origin, Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 403, `expected 403 for Origin=${origin}`);
    const ws = await rawUpgrade({ port: bridge.port, headers: { Host: validHost, Origin: origin, Authorization: `Bearer ${token}` } });
    assert.match(ws.head, /^HTTP\/1\.1 403 Forbidden\r\n/);
    ws.socket.destroy();
  }

  // Allowed Tauri origins work on /__gm_tauri/auth without exposing wildcard ACAO
  for (const origin of ALLOWED_TAURI_ORIGINS) {
    const authRes = await rawHttp({
      port: bridge.port,
      method: 'OPTIONS',
      pathName: '/__gm_tauri/auth',
      headers: { Host: validHost, Origin: origin },
    });
    assert.equal(authRes.status, 204);
    assert.match(authRes.raw, new RegExp(`Access-Control-Allow-Origin: ${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'));
    assert.doesNotMatch(authRes.raw, /Access-Control-Allow-Origin:\s*\*/i);
  }

  // local-rpc enforces strict loopback without credentials
  for (const addr of ['http://evil.example:9000/rpc', 'https://127.0.0.1:9000/rpc', 'http://localhost:9000/rpc', 'http://user:pass@127.0.0.1:9000/rpc', 'http://0.0.0.0:9000/rpc']) {
    assert.throws(() => requestLocalJson(addr), { code: 'LOCAL_RPC_LOOPBACK_REQUIRED' });
  }

  // Direct guardHttp without getPort still rejects non-loopback Host headers
  const guard = createSidecarAuthGuard({ token });
  let statusCode = 0;
  guard.guardHttp(
    { url: '/api/test', method: 'GET', headers: { host: 'evil.example:3080', authorization: `Bearer ${token}` } },
    { writeHead(code) { statusCode = code; }, end() {} },
  );
  assert.equal(statusCode, 403);
});

// OpenCode CVE-2026-22813 (XSS -> RCE via Web UI)
test('[CVE-2026-22813] CSP forbids unsafe-inline scripts and stamps matching nonce onto boot and bridge scripts', () => {
  const nonce = crypto.randomBytes(16).toString('base64');
  const csp = buildSidecarCsp(nonce, 54321);
  assert.match(csp, new RegExp(`script-src 'self' 'nonce-${nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' 'unsafe-eval' 'wasm-unsafe-eval'`));
  assert.doesNotMatch(/script-src[^;]*/.exec(csp)?.[0] || '', /'unsafe-inline'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self' http:\/\/127\.0\.0\.1:54321 ws:\/\/127\.0\.0\.1:54321 blob: data:/);

  const rawHtml = '<html><head><script>globalThis["__DSH_BOOT__"]={"tag":"<script>"}</script><script nonce="existing">void 0</script></head><body><script>(globalThis.__DSH_BOOT_READY__??=Promise.withResolvers()).resolve()</script></body></html>';
  const out = rewriteIndexHtml(rawHtml, { nonce });
  assert.match(out, new RegExp(`<script nonce="${nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">globalThis\\["__DSH_BOOT__"\\]=\\{"tag":"<script>"\\}</script>`));
  assert.match(out, new RegExp(`<script nonce="${nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">\\(function\\(\\)`));
  assert.match(out, /<script nonce="existing">void 0<\/script>/);
  assert.match(out, new RegExp(`<script nonce="${nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">\\(globalThis\\.__DSH_BOOT_READY__`));
});

// OpenCode MCP OAuth / Browser Opener RCE
test('[MCP OAuth / Opener RCE] device verification URL and tauri.conf.json shell.open reject attacker URLs and PowerShell metacharacters', async () => {
  const badUrls = [
    'https://evil.example/link?code=ABCD-EFGH',
    'https://ghostmetal.io/link?code=ABCD-EFGH$(calc)',
    'https://ghostmetal.io/link?code=ABCD-EFGH`calc`',
    'https://ghostmetal.io/link?code=ABCD-EFGH&calc',
    'https://ghostmetal.io/link?code=ABCD-EFGH|calc',
    'https://ghostmetal.io/link?code=ABCD-EFGH;calc',
    'https://ghostmetal.io/link?code=ABCD-EFGH calc',
    'https://ghostmetal.io/link?code=ABCD-EFGH\ncalc',
    'http://ghostmetal.io/link?code=ABCD-EFGH',
  ];
  for (const url of badUrls) {
    await assert.rejects(
      () => requestDeviceCode({
        fetchImpl: async () => new Response(JSON.stringify({
          device_code: 'd'.repeat(24),
          user_code: 'ABCD-EFGH',
          verification_uri_complete: url,
          expires_in: 300,
          interval: 5,
        }), { status: 200 }),
      }),
      /BAD_RESPONSE/,
      `expected rejection for verification URL: ${JSON.stringify(url)}`,
    );
  }

  const conf = JSON.parse(await fs.readFile(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
  const openPattern = conf?.plugins?.shell?.open;
  assert.equal(typeof openPattern, 'string');
  const re = new RegExp(`^(?:${openPattern})$`);
  assert.equal(re.test('https://ghostmetal.io/link?code=ABCD-EFGH'), true);
  assert.equal(re.test('https://evil.example/'), false);
  assert.equal(re.test('http://ghostmetal.io/'), false);
  assert.equal(re.test('https://ghostmetal.io.evil.example/'), false);
  assert.equal(re.test('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(re.test('powershell.exe'), false);
});

// Hermes Desktop CVE-2026-130164 + Tauri IPC/Navigation Isolation + Static shell audit
test('[Hermes CVE-2026-130164 / Tauri isolation] Rust shell enforces navigation guard, IPC origin gating, PTY env filtering, and updater fail-closed', async () => {
  const [securityRs, libRs, ptyRs, vaultRs, rpcRs, updaterRs] = await Promise.all([
    fs.readFile(path.join(ROOT, 'src-tauri/src/security.rs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'src-tauri/src/pty.rs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'src-tauri/src/vault.rs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'src-tauri/src/rpc_bridge.rs'), 'utf8'),
    fs.readFile(path.join(ROOT, 'src-tauri/src/updater.rs'), 'utf8'),
  ]);

  assert.match(libRs, /pub mod security;/);
  assert.match(libRs, /\.on_navigation\(/);
  assert.match(libRs, /security::is_allowed_navigation_url\(url, port\)/);

  for (const fn of ['pty_spawn', 'pty_write', 'pty_resize', 'pty_kill']) {
    assert.match(ptyRs, new RegExp(`pub (?:async )?fn ${fn}\\([\\s\\S]*?assert_webview_ipc_origin\\(&webview, &sidecar, false\\)\\?;`));
  }
  assert.match(ptyRs, /SCRUBBED_PTY_ENV_KEYS/);
  assert.match(ptyRs, /env_remove\(key\)/);
  assert.match(ptyRs, /is_forbidden_pty_env_key\(&k\)/);

  for (const fn of ['vault_get', 'vault_set', 'vault_delete', 'vault_migrate_dpapi']) {
    assert.match(vaultRs, new RegExp(`pub fn ${fn}\\([\\s\\S]*?assert_webview_ipc_origin\\(&webview, &sidecar, false\\)\\?;`));
  }
  assert.match(rpcRs, /vault_get_inner/);
  assert.match(rpcRs, /vault_set_inner/);
  assert.match(rpcRs, /vault_delete_inner/);
  assert.match(securityRs, /LD_/);
  assert.match(securityRs, /DYLD_/);
  assert.match(securityRs, /NODE_OPTIONS/);
  assert.match(securityRs, /GM_SIDECAR_TOKEN/);
  assert.match(updaterRs, /can_check_updates:\s*false/);
});

test('[Static scan] production plugins and scripts avoid child_process.exec/execSync and dynamic shell:true', async () => {
  const offenders = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (['node_modules', '.venv', '__pycache__', 'tests', 'target'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!/\.(?:mjs|js|cjs)$/.test(entry.name) || /(?:^tests|\.test)\.(?:mjs|js|cjs)$/.test(entry.name)) continue;
      const text = await fs.readFile(full, 'utf8');
      const importsExec = /import\s*\{[^}]*\b(?:exec|execSync)\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/.test(text)
        || /const\s*\{[^}]*\b(?:exec|execSync)\b[^}]*\}\s*=\s*require\(['"](?:node:)?child_process['"]\)/.test(text)
        || /\bchild_process\.(?:exec|execSync)\s*\(/.test(text);
      if (importsExec) {
        offenders.push(`exec: ${path.relative(ROOT, full).replaceAll('\\', '/')}`);
      }
      if (/shell\s*:\s*true/.test(text)) {
        offenders.push(`shell:true: ${path.relative(ROOT, full).replaceAll('\\', '/')}`);
      }
    }
  }
  await walk(path.join(ROOT, 'plugins'));
  await walk(path.join(ROOT, 'scripts'));
  assert.deepEqual(offenders, []);
});

// Hermes/OpenCode SSRF obfuscated numeric IP & metadata bypass checks
test('[SSRF] reader_worker.py blocks obfuscated numeric IPv4 literals, mapped IPv6, and cloud metadata hosts', async (t) => {
  const python = pythonCandidates({ environmentKey: 'GM_WEB_TEST_PYTHON' })[0];
  const workerSource = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-workbench/web/reader_worker.py'), 'utf8');
  assert.match(workerSource, /_is_obfuscated_numeric_ip/);
  assert.match(workerSource, /metadata\.goog/);

  if (!python) {
    t.skip('Python runtime unavailable in environment');
    return;
  }

  const probe = `
import ast, ipaddress, re
from pathlib import Path
from urllib.parse import urlsplit

src = Path(r"${path.join(ROOT, 'plugins/ghostmetal-workbench/web/reader_worker.py').replaceAll('\\', '\\\\')}").read_text(encoding="utf-8")
tree = ast.parse(src)
wanted_funcs = {"_is_obfuscated_numeric_ip"}
wanted_assigns = {"_NUMERIC_IPV4_PART_RE"}
mod = ast.Module(body=[], type_ignores=[])
for node in tree.body:
    if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id in wanted_assigns for t in node.targets):
        mod.body.append(node)
    elif isinstance(node, ast.FunctionDef) and node.name in wanted_funcs:
        mod.body.append(node)
ns = {"re": re, "ipaddress": ipaddress}
exec(compile(mod, "reader_worker_extract", "exec"), ns)
fn = ns["_is_obfuscated_numeric_ip"]
blocked_numeric = ["127.1", "2130706433", "0x7f000001", "0177.0.0.1", "0x7f.0.0.1", "169.254.43518"]
allowed_domains = ["example.com", "123.example.com", "a1.2b.com", "docs.github.com"]
for h in blocked_numeric:
    assert fn(h), f"expected obfuscated IP blocked: {h}"
for h in allowed_domains:
    assert not fn(h), f"expected normal domain allowed: {h}"
for h in ["::ffff:127.0.0.1", "::ffff:169.254.169.254", "fd00:ec2::254"]:
    assert not ipaddress.ip_address(h).is_global, f"expected non-global IPv6: {h}"
print("OK")
`;
  const result = spawnSync(python, ['-I', '-B', '-c', probe], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  if (result.error?.code === 'EACCES' || result.error?.code === 'ENOENT' || /Доступ к этому файлу/i.test(result.stderr || '')) {
    t.skip('Python executable blocked by OS/sandbox policy');
    return;
  }
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout.trim(), 'OK');
});

// Shell-guard bypass regression checks
test('[Shell guard] native-guards.mjs blocks direct, ANSI-C quoted, backtick-obfuscated --no-verify and GIT_CONFIG_* overrides', () => {
  let registeredGuard;
  nativeGuardPlugin.apply({
    tools: { guard(fn) { registeredGuard = fn; return () => {}; } },
    effect() {},
  });
  assert.equal(typeof registeredGuard, 'function');

  const blocked = [
    { name: 'bash', arguments: { command: 'git commit --no-verify -m test' } },
    { name: 'bash', arguments: { command: "git commit $'--no-\\x76erify' -m test" } },
    { name: 'pwsh', arguments: { command: 'git commit --no-`verify -m test' } },
    { name: 'bash', arguments: { command: 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x' } },
    { name: 'pwsh', arguments: { command: '$env:GIT_CONFIG_GLOBAL=/dev/null; git commit -m x' } },
  ];
  for (const call of blocked) {
    const verdict = registeredGuard(call);
    assert.match(String(verdict || ''), /GIT_HOOK_BYPASS_BLOCKED/, `expected block for: ${call.arguments.command}`);
  }
  assert.equal(registeredGuard({ name: 'bash', arguments: { command: 'git status' } }), undefined);
});
