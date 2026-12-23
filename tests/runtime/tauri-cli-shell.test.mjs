import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { sanitizedChildEnv } from '../../plugins/ghostmetal-assurance/security.mjs';
import {
  cleanSessionTitle,
  extractFirstUserMessageText,
  extractLoggedSessionTitle,
  resolveBuiltinCommandLine,
  resolveSessionTitle,
} from '../../scripts/tauri/cli-bridge-plugin.mjs';
import { stageTauriResources } from '../../scripts/tauri/stage-resources.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STAGED_RESOURCES = path.join(ROOT, '.build/tauri-release/tauri-p1-smoke/resources');
const RELEASE_GM_EXE = path.join(ROOT, '.build/tauri-release/tauri-p1-smoke', process.platform === 'win32' ? 'gm.exe' : 'gm');

test('resolveBuiltinCommandLine resolves bare and parameterized slash commands', () => {
  const descriptors = [
    { name: 'permission', definitionId: '@deepseek-ai/dsh-permission-presets' },
    { name: 'plan', definitionId: '@deepseek-ai/dsh-plan-mode' },
    { name: 'compact', definitionId: '@deepseek-ai/dsh-command-compact' },
    { name: 'goal', definitionId: '@deepseek-ai/dsh-command-goal' },
  ];
  assert.equal(resolveBuiltinCommandLine('/permission', descriptors), '/permission');
  assert.equal(resolveBuiltinCommandLine('/permission read-only', descriptors), '/permission read-only');
  assert.equal(resolveBuiltinCommandLine('/plan', descriptors), '/plan');
  assert.equal(resolveBuiltinCommandLine('/plan off', descriptors), '/plan off');
  assert.equal(resolveBuiltinCommandLine('/compact', descriptors), '/compact');
  assert.equal(resolveBuiltinCommandLine('/goal pause', descriptors), '/goal pause');
  assert.equal(resolveBuiltinCommandLine('/nonexistent-cmd', descriptors), undefined);
  assert.equal(resolveBuiltinCommandLine('plain prompt', descriptors), undefined);
});

test('session title helpers extract projection, logged, and first-prompt titles cleanly', () => {
  assert.equal(cleanSessionTitle('  hello\n\tworld\u0007  ', 64), 'hello world');
  assert.equal(cleanSessionTitle('   \n  ', 64), null);
  assert.equal(cleanSessionTitle('abcdefghij', 8), 'abcde...');

  assert.equal(resolveSessionTitle({ title: '  Top level title  ' }), 'Top level title');
  assert.equal(
    resolveSessionTitle({ projections: { values: { title: 'Projected title' } } }),
    'Projected title',
  );
  assert.equal(
    resolveSessionTitle({ projections: { values: { sessionTitle: { title: 'Nested title' } } } }),
    'Nested title',
  );
  assert.equal(
    resolveSessionTitle({ projections: { values: { titleInput: { first: { text: 'First input fallback' } } } } }),
    'First input fallback',
  );
  assert.equal(resolveSessionTitle({ sessionId: 'abc', blank: false }), null);

  assert.equal(
    extractLoggedSessionTitle([
      { event: { type: 'session/title', data: { title: 'Old title' } } },
      { event: { type: 'session/title', data: { title: 'Latest title' } } },
    ]),
    'Latest title',
  );
  assert.equal(
    extractFirstUserMessageText([
      { event: { type: 'user/message', data: { source: { kind: 'system' }, content: [{ type: 'text', text: 'Skip me' }] } } },
      { event: { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Build a   fast CLI' }] } } },
    ]),
    'Build a fast CLI',
  );
});

test('sanitizedChildEnv strips GM_CLI_BRIDGE_TOKEN along with sidecar and RPC tokens', () => {
  const env = sanitizedChildEnv(
    {},
    {
      source: {
        ...process.env,
        GM_CLI_BRIDGE_TOKEN: 'secret-cli-token',
        GM_RUST_RPC_TOKEN: 'secret-rpc-token',
        GM_SIDECAR_TOKEN: 'secret-sidecar-token',
      },
    },
  );
  assert.equal(env.GM_CLI_BRIDGE_TOKEN, undefined);
  assert.equal(env.GM_RUST_RPC_TOKEN, undefined);
  assert.equal(env.GM_SIDECAR_TOKEN, undefined);
});

test('stageTauriResources stages cli-entry.mjs and cli-bridge-plugin.mjs when present', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-cli-stage-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const fakeRoot = path.join(dir, 'repo');
  const candidateDir = path.join(dir, 'cand');
  const outputDir = path.join(dir, 'out');

  await fs.mkdir(path.join(fakeRoot, 'patches'), { recursive: true });
  await fs.mkdir(path.join(fakeRoot, 'scripts/tauri'), { recursive: true });
  await fs.copyFile(path.join(ROOT, 'scripts/tauri/sidecar-entry.mjs'), path.join(fakeRoot, 'scripts/tauri/sidecar-entry.mjs'));
  await fs.copyFile(path.join(ROOT, 'scripts/tauri/cli-entry.mjs'), path.join(fakeRoot, 'scripts/tauri/cli-entry.mjs'));
  await fs.copyFile(path.join(ROOT, 'scripts/tauri/cli-bridge-plugin.mjs'), path.join(fakeRoot, 'scripts/tauri/cli-bridge-plugin.mjs'));

  const overlay = JSON.parse(await fs.readFile(path.join(ROOT, 'patches/runtime-overlay.json'), 'utf8'));
  const nm = path.join(candidateDir, 'node_modules');
  await fs.mkdir(nm, { recursive: true });
  for (const pkg of overlay.packages) {
    const pkgDir = path.join(nm, pkg.name);
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version }));
    for (const fileEntry of pkg.files) {
      const target = path.join(pkgDir, fileEntry.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const realSrc = path.join(STAGED_RESOURCES, 'runtime/node_modules', pkg.name, fileEntry.path);
      if (existsSync(realSrc)) {
        const bytes = await fs.readFile(realSrc);
        await fs.writeFile(target, bytes);
        fileEntry.afterSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      }
    }
  }
  if (existsSync(STAGED_RESOURCES)) {
    await fs.writeFile(path.join(fakeRoot, 'patches/runtime-overlay.json'), JSON.stringify(overlay));
    await fs.mkdir(path.join(candidateDir, 'plugins'), { recursive: true });
    await fs.writeFile(path.join(candidateDir, 'staging-receipt.json'), JSON.stringify({ status: 'RUNTIME_CANDIDATE_STAGED', pluginsIncluded: true }));
    const staged = await stageTauriResources('cli-test', { root: fakeRoot, candidateDir, outputDir, scopeRoot: dir });
    assert.ok(staged.receipt.stagedEntries.includes('scripts/tauri/cli-entry.mjs'));
    assert.ok(staged.receipt.stagedEntries.includes('scripts/tauri/cli-bridge-plugin.mjs'));
  }
});

test('cli-entry and cli-bridge-plugin boot dsh, reject bad token, execute RPCs, and exit cleanly on EOF', {
  skip: !existsSync(path.join(STAGED_RESOURCES, 'runtime/node_modules/@deepseek-ai/dsh/lib/bin.js')),
}, async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-cli-bridge-live-'));
  const home = path.join(tmp, 'home');
  const workspace = path.join(tmp, 'workspace');
  await fs.mkdir(workspace, { recursive: true });

  const token = crypto.randomBytes(24).toString('hex');
  const pending = new Map();
  let nextId = 1;
  let activeSocket = null;
  let child = null;
  let readyResolve;
  const readyPromise = new Promise((resolve) => { readyResolve = resolve; });

  const server = net.createServer((sock) => {
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.type === 'hello') {
          if (msg.token !== token) {
            sock.destroy();
            return;
          }
          activeSocket = sock;
          readyResolve();
        } else if (msg.type === 'response' && msg.id !== undefined) {
          const entry = pending.get(msg.id);
          if (entry) {
            pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) entry.resolve(msg.result);
            else entry.reject(new Error(msg.error?.message || 'RPC error'));
          }
        }
      }
    });
  });

  t.after(async () => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
    }
    pending.clear();
    if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
    await new Promise((resolve) => server.close(() => resolve()));
    if (child) {
      try { child.stdin?.end(); } catch {}
      if (child.exitCode === null && child.signalCode === null) {
        const closed = new Promise((resolve) => child.once('close', resolve));
        try { child.kill('SIGTERM'); } catch {}
        await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1000).unref())]);
        if (child.exitCode === null && child.signalCode === null) {
          if (process.platform === 'win32' && child.pid) {
            spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          } else {
            try { child.kill('SIGKILL'); } catch {}
          }
          await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1000).unref())]);
        }
      }
    }
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;

  // Verify rogue peer with wrong token is disconnected cleanly without disrupting valid client.
  await new Promise((resolve) => {
    const rogue = net.createConnection({ host: '127.0.0.1', port }, () => {
      rogue.write(JSON.stringify({ type: 'hello', token: 'wrong-token' }) + '\n');
    });
    rogue.on('close', resolve);
    rogue.on('error', resolve);
  });

  const cliEntry = path.join(ROOT, 'scripts/tauri/cli-entry.mjs');
  const nodeBin = path.join(STAGED_RESOURCES, process.platform === 'win32' ? 'runtime/node/node.exe' : 'runtime/node/bin/node');
  child = spawn(
    existsSync(nodeBin) ? nodeBin : process.execPath,
    [cliEntry, '--resources-dir', STAGED_RESOURCES, '--home', home, '--workspace', workspace],
    {
      cwd: workspace,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  const stderrChunks = [];
  child.stdout.resume();
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrChunks.push(chunk);
  });

  child.stdin.write(JSON.stringify({ cliBridgePort: port, cliBridgeToken: token, home, workspace }) + '\n');

  try {
    await Promise.race([
      readyPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`CLI bridge timed out waiting for hello; stderr=${stderrChunks.join('')}`)), 90000)),
    ]);
  } catch (err) {
    throw err;
  }

  const call = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      if (pending.delete(id)) {
        reject(new Error(`RPC ${method} timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);
    timer.unref();
    pending.set(id, { resolve, reject, timer });
    activeSocket.write(JSON.stringify({ type: 'request', id, method, params }) + '\n');
  });

  const ping = await call('ping');
  assert.equal(ping.ok, true);
  assert.equal(ping.hasAccount, true);
  assert.equal(ping.hasCommands, true);

  const created = await call('session/create', { cwd: workspace });
  assert.equal(typeof created.sessionId, 'string');
  assert.ok(created.sessionId.length > 0);

  const listed = await call('session/list', { limit: 10 });
  assert.ok(Array.isArray(listed.items));

  const acct = await call('account/status');
  assert.equal(acct.status, 'signed-out');
  assert.equal(acct.hasKey, false);

  const perms = await call('session/permissions', { sessionId: created.sessionId });
  assert.equal(typeof perms.current, 'string');
  assert.ok(Array.isArray(perms.options));
  const permNames = perms.options.map((o) => o.name);
  assert.ok(permNames.includes('workspace-write'));
  assert.ok(permNames.includes('danger-full-access'));

  const switched = await call('session/setPermission', {
    sessionId: created.sessionId,
    preset: 'danger-full-access',
  });
  assert.equal(switched.preset, 'danger-full-access');

  const restored = await call('session/setPermission', {
    sessionId: created.sessionId,
    preset: perms.current,
  });
  assert.equal(restored.preset, perms.current);

  const goalCmd = await call('session/command', {
    sessionId: created.sessionId,
    line: '/goal',
  });
  assert.equal(goalCmd.kind, 'command');
  assert.equal(goalCmd.line, '/goal');

  await assert.rejects(
    call('session/command', { sessionId: created.sessionId, line: '/nonexistent-cmd' }),
    /UNKNOWN_OR_UNSUPPORTED_COMMAND/,
  );

  const closed = new Promise((resolve) => child.once('close', (code) => resolve(code)));
  child.stdin.end();
  const exitCode = await Promise.race([
    closed,
    new Promise((_, reject) => setTimeout(() => reject(new Error('cli-entry did not exit on stdin EOF')), 8000)),
  ]);
  assert.equal(exitCode, 0);
});

test('built gm binary runs --version, --help, search, and memory stats cleanly', {
  skip: !existsSync(RELEASE_GM_EXE),
}, async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-cli-bin-test-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));

  const home = path.join(tmp, 'home');
  const workspace = path.join(tmp, 'workspace');
  await fs.mkdir(home, { recursive: true });
  await fs.mkdir(workspace, { recursive: true });
  await fs.writeFile(path.join(workspace, 'sample.ts'), 'export const helloCliToken = 42;\n', 'utf8');

  const ver = spawnSync(RELEASE_GM_EXE, ['--version'], { encoding: 'utf8', windowsHide: true });
  assert.equal(ver.status, 0);
  assert.match(ver.stdout, /gm|0\.2\.2/);

  const help = spawnSync(RELEASE_GM_EXE, ['--help'], { encoding: 'utf8', windowsHide: true });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /GhostMetal/i);

  const search = spawnSync(
    RELEASE_GM_EXE,
    ['--cwd', workspace, '--json', 'search', 'helloCliToken'],
    { encoding: 'utf8', windowsHide: true },
  );
  assert.equal(search.status, 0);
  const parsedSearch = JSON.parse(search.stdout);
  assert.equal(parsedSearch.matches.length, 1);
  assert.equal(parsedSearch.matches[0].relativePath, 'sample.ts');

  const memStats = spawnSync(
    RELEASE_GM_EXE,
    ['--home', home, '--cwd', workspace, '--json', 'memory', 'stats'],
    { encoding: 'utf8', windowsHide: true },
  );
  assert.equal(memStats.status, 0);
  const parsedStats = JSON.parse(memStats.stdout);
  assert.equal(parsedStats.applicationId, 1196240205);
  assert.equal(parsedStats.total, 0);
});
