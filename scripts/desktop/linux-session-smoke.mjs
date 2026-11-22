// Executed by the Linux Desktop workflow after installing its session services.
// This is a session isolation/lifecycle check, not a model or login test.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

assert.equal(process.platform, 'linux', 'Native Linux qualification required');
assert.notEqual(process.getuid(), 0, 'Unprivileged Linux runner required');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-linux-session-smoke-'));
const callerHome = path.join(temporary, 'caller-home');
await fs.mkdir(callerHome, { mode: 0o700 });
const sentinel = path.join(callerHome, 'existing-keyring-sentinel');
await fs.writeFile(sentinel, 'synthetic unchanged caller data', { flag: 'wx', mode: 0o600 });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const original = sha(await fs.readFile(sentinel));
const wrapper = path.join(import.meta.dirname, 'linux-session.sh');
const command = `
  const fs = require('node:fs'), cp = require('node:child_process');
  const keys = ['HOME','DSH_HOME','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_STATE_HOME','XDG_CACHE_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','DISPLAY'];
  const values = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const service = cp.execFileSync('dbus-send', ['--session','--dest=org.freedesktop.DBus','--type=method_call','--print-reply','/org/freedesktop/DBus','org.freedesktop.DBus.GetConnectionUnixProcessID','string:org.freedesktop.secrets'], {encoding:'utf8',timeout:2000});
  const daemonPid = Number(service.match(/uint32\\s+(\\d+)/)?.[1]);
  if (!Number.isSafeInteger(daemonPid) || daemonPid <= 1) throw Error('REAL_SECRET_SERVICE_PID_MISSING');
  fs.writeFileSync(process.argv[1], JSON.stringify({values,pid:process.pid,daemonPid,legacyControl:process.env.GNOME_KEYRING_CONTROL??null,previewHome:process.env.GM_PREVIEW_HOME??null}), {flag:'wx',mode:0o600});
  console.log('SESSION_READY');
  if (process.argv[2] === 'cancel') setInterval(() => {}, 1000);
  else process.exit(process.argv[2] === 'fail' ? 23 : 0);
`;
const phases = [];
try {
  for (const mode of ['success', 'fail', 'cancel']) {
    const output = path.join(temporary, mode + '.json');
    const child = spawn('bash', [wrapper, '--', process.execPath, '-e', command, output, mode], {
      env: { ...process.env, HOME: callerHome, TMPDIR: temporary, XDG_DATA_HOME: path.join(callerHome, 'data'),
        XDG_CONFIG_HOME: path.join(callerHome, 'config'), GM_PREVIEW_HOME: callerHome,
        GNOME_KEYRING_CONTROL: path.join(callerHome, 'legacy-control'), GNOME_KEYRING_PID: '999999' },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '', stderr = '', ready = false, expired = false;
    const deadline = setTimeout(() => { expired = true; child.kill('SIGTERM'); }, 30000);
    const hardDeadline = setTimeout(() => child.kill('SIGKILL'), 35000);
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (!ready && stdout.includes('SESSION_READY')) { ready = true; if (mode === 'cancel') child.kill('SIGTERM'); }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    }).finally(() => { clearTimeout(deadline); clearTimeout(hardDeadline); });
    assert.equal(expired, false, 'Session check exceeded its deadline');
    assert.equal(ready, true, stderr);
    assert.equal(result.signal, null);
    assert.equal(result.code, mode === 'success' ? 0 : mode === 'fail' ? 23 : 143, stderr);
    const report = JSON.parse(await fs.readFile(output, 'utf8'));
    const sessionRoot = path.dirname(report.values.HOME);
    assert.equal(path.dirname(sessionRoot), temporary);
    assert(path.basename(sessionRoot).startsWith('gm-linux-qualification.'));
    assert.notEqual(report.values.HOME, callerHome);
    assert.match(report.values.DBUS_SESSION_BUS_ADDRESS, /^unix:/);
    assert.match(report.values.DISPLAY, /^:/);
    for (const name of ['HOME','DSH_HOME','XDG_DATA_HOME','XDG_CONFIG_HOME','XDG_STATE_HOME','XDG_CACHE_HOME','XDG_RUNTIME_DIR']) {
      assert.equal(path.dirname(report.values[name]), sessionRoot, name);
    }
    assert.equal(report.legacyControl, null);
    assert.equal(report.previewHome, null);
    await assert.rejects(fs.stat(sessionRoot), { code: 'ENOENT' });
    assert.equal(sha(await fs.readFile(sentinel)), original, 'Caller home was modified');
    for (const pid of [report.pid, report.daemonPid]) {
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'Owned test process survived session cleanup');
    }
    phases.push({ mode, commandExitPreserved: true, realSecretService: true, isolatedHome: true, callerHomeUnchanged: true, ownedProcessesStopped: true, temporaryStateRemoved: true });
  }
  console.log(JSON.stringify({ status: 'LINUX_QUALIFICATION_SESSION_PASSED', phases, modelCalls: 0, applicationSandboxDisabled: false }));
} finally {
  assert(path.basename(temporary).startsWith('gm-linux-session-smoke-'));
  await fs.rm(temporary, { recursive: true, force: true });
}
