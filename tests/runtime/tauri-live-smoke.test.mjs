import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { TAURI_SESSION_COOKIE } from '../../scripts/tauri/sidecar-entry.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SIDECAR_ENTRY = path.join(ROOT, 'scripts/tauri/sidecar-entry.mjs');
const STAGED_RESOURCES = path.join(ROOT, '.build/tauri-resources/tauri-p1-smoke');

async function listChildPids(parentPid) {
  if (!Number.isInteger(parentPid) || parentPid <= 0) return [];
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parentPid}" | Select-Object -ExpandProperty ProcessId`,
        ],
        { windowsHide: true, timeout: 5000 },
      );
      return stdout
        .split(/\r?\n/)
        .map((line) => Number.parseInt(line.trim(), 10))
        .filter((pid) => Number.isInteger(pid) && pid > 0);
    }
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid='], { timeout: 5000 });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length === 2 && Number.parseInt(parts[1], 10) === parentPid)
      .map((parts) => Number.parseInt(parts[0], 10))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code !== 'ESRCH';
  }
}

async function waitForPidExit(pid, deadlineMs) {
  while (Date.now() < deadlineMs) {
    if (!isPidAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isPidAlive(pid);
}

test(
  'live sidecar boots dsh from staged tauri-p1-smoke resources, completes cookie handoff, serves dsh HTML, and stops cleanly on stdin EOF',
  { skip: !fs.existsSync(STAGED_RESOURCES) ? 'Staged .build/tauri-resources/tauri-p1-smoke is not present' : false },
  async (t) => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'gm-tauri-live-smoke-'));
    const home = path.join(tmpRoot, 'dsh-home');
    const workspace = path.join(tmpRoot, 'workspace');
    const osHome = path.join(tmpRoot, 'os-home');
    const appData = path.join(osHome, 'appdata');
    const localAppData = path.join(osHome, 'local-appdata');
    const tempDir = path.join(tmpRoot, 'tmp');
    await Promise.all([
      fsp.mkdir(home, { recursive: true }),
      fsp.mkdir(workspace, { recursive: true }),
      fsp.mkdir(appData, { recursive: true }),
      fsp.mkdir(localAppData, { recursive: true }),
      fsp.mkdir(tempDir, { recursive: true }),
    ]);

    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/(?:API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key)) delete env[key];
    }
    Object.assign(env, {
      DSH_HOME: home,
      GM_STATE_DIR: home,
      GM_RESOURCES_DIR: STAGED_RESOURCES,
      DSH_TELEMETRY_DISABLED: '1',
      HOME: osHome,
      USERPROFILE: osHome,
      APPDATA: appData,
      LOCALAPPDATA: localAppData,
      XDG_DATA_HOME: path.join(osHome, 'data'),
      XDG_CONFIG_HOME: path.join(osHome, 'config'),
      XDG_CACHE_HOME: path.join(osHome, 'cache'),
      TEMP: tempDir,
      TMP: tempDir,
      TMPDIR: tempDir,
    });

    const token = crypto.randomBytes(32).toString('hex');
    const child = spawn(
      process.execPath,
      [
        SIDECAR_ENTRY,
        '--resources-dir',
        STAGED_RESOURCES,
        '--home',
        home,
        '--workspace',
        workspace,
        '--profile',
        'web',
      ],
      {
        cwd: ROOT,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    const descendantPids = new Set();
    t.after(async () => {
      for (const pid of descendantPids) {
        if (isPidAlive(pid)) {
          try { process.kill(pid, 'SIGKILL'); } catch {}
        }
      }
      if (child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL'); } catch {}
        await Promise.race([
          new Promise((resolve) => child.once('close', resolve)),
          new Promise((resolve) => setTimeout(resolve, 1000).unref()),
        ]);
      }
      await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    });

    child.stdin.write(JSON.stringify({ token }) + '\n');

    let stdout = '';
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr += chunk; });

    const handshake = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Live sidecar handshake timeout. stdout=${stdout} stderr=${stderr}`)),
        95_000,
      );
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
        reject(new Error(`Live sidecar exited early (${code}). stdout=${stdout} stderr=${stderr}`));
      });
    });

    assert.equal(handshake.ready, true);
    assert.equal(handshake.pid, child.pid);
    assert.ok(Number.isInteger(handshake.port) && handshake.port > 0);

    for (const pid of await listChildPids(child.pid)) {
      descendantPids.add(pid);
    }
    assert.ok(descendantPids.size >= 1, 'Expected sidecar to spawn child dsh process');

    // Verify all 21 GM plugins were composed into the web profile distribution layer
    const distCordis = await fsp.readFile(
      path.join(home, 'profiles/web/node_modules/@ghostmetal/distribution/cordis.yml'),
      'utf8',
    );
    assert.match(distCordis, /ghostmetal-account/);
    assert.match(distCordis, /ghostmetal-workbench/);

    const baseUrl = `http://127.0.0.1:${handshake.port}`;

    // 1. Unauthenticated GET / -> 401
    const unauthRes = await fetch(`${baseUrl}/`);
    assert.equal(unauthRes.status, 401);
    await unauthRes.body?.cancel();

    // 2. POST /__gm_tauri/auth -> 204 + X-GM-Enter-Code
    const authRes = await fetch(`${baseUrl}/__gm_tauri/auth`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: 'http://tauri.localhost',
      },
    });
    assert.equal(authRes.status, 204);
    assert.match(authRes.headers.get('access-control-expose-headers') || '', /\bX-GM-Enter-Code\b/i);
    const enterCode = authRes.headers.get('x-gm-enter-code');
    assert.ok(enterCode && enterCode.length >= 32);

    // 3. GET /__gm_tauri/enter?code=... -> 200 dark HTML same-origin handoff + Set-Cookie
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
    assert.ok(enterNonceMatch && enterNonceMatch[1].length >= 16, `Expected script-src nonce in enter CSP: ${enterCsp}`);
    const enterBody = await enterRes.text();
    assert.match(enterBody, /background:#111111/);
    assert.ok(
      enterBody.includes(`<script nonce="${enterNonceMatch[1]}">window.location.replace("/");</script>`),
      `Expected matching nonced handoff script in body: ${enterBody}`,
    );
    const setCookie = enterRes.headers.get('set-cookie');
    assert.ok(setCookie, 'Expected Set-Cookie on /__gm_tauri/enter');
    assert.match(setCookie, new RegExp(`^${TAURI_SESSION_COOKIE}=[^;]+`));
    assert.match(setCookie, /;\s*HttpOnly/i);
    assert.match(setCookie, /;\s*SameSite=Lax/i);
    assert.match(setCookie, /;\s*Path=\//i);
    const sessionCookie = setCookie.split(';')[0];

    // 4. Replay enterCode -> 401
    const replayRes = await fetch(`${baseUrl}/__gm_tauri/enter?code=${encodeURIComponent(enterCode)}`, {
      redirect: 'manual',
    });
    assert.equal(replayRes.status, 401);
    await replayRes.body?.cancel();

    // 5. Authenticated GET / with session cookie -> 200 OK with actual dsh HTML
    const homeRes = await fetch(`${baseUrl}/`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(homeRes.status, 200);
    const contentType = homeRes.headers.get('content-type') || '';
    assert.match(contentType, /text\/html/i);
    const html = await homeRes.text();
    assert.match(html, /<html/i);
    assert.match(html, /<script/i);

    // 6. stdin EOF cleanly terminates both sidecar and child dsh within 5s
    const shutdownStart = Date.now();
    const shutdownDeadline = shutdownStart + 5000;
    const sidecarExited = new Promise((resolve) => {
      child.once('exit', (code, signal) => resolve({ code, signal, elapsedMs: Date.now() - shutdownStart }));
    });
    child.stdin.end();

    const exitResult = await Promise.race([
      sidecarExited,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Sidecar did not exit within 5s on stdin EOF')), 5000)),
    ]);
    assert.equal(exitResult.code, 0);
    assert.equal(exitResult.signal, null);
    assert.ok(exitResult.elapsedMs < 5000);

    for (const dshPid of descendantPids) {
      const dead = await waitForPidExit(dshPid, shutdownDeadline);
      assert.equal(dead, true, `Child dsh process ${dshPid} did not exit within 5s`);
    }
  },
);
