// Executed by the macOS Desktop workflow before the long native build.
// Verifies that the disposable CI Keychain works for generic-password reads/writes
// even when a child process isolates HOME to an empty temporary directory.
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

assert.equal(process.platform, 'darwin', 'Native macOS qualification required');
assert.notEqual(process.getuid(), 0, 'Unprivileged macOS runner required');
const wrapper = path.join(import.meta.dirname, 'macos-session.sh');
const probe = `
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const keychain = process.env.GM_QUALIFICATION_MACOS_KEYCHAIN;
  const plist = process.env.GM_QUALIFICATION_MACOS_PLIST;
  if (!keychain || !fs.existsSync(keychain)) throw Error('MACOS_QUALIFICATION_KEYCHAIN_MISSING');
  const isoHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-macos-iso-home-'));
  try {
    fs.mkdirSync(path.join(isoHome, 'Library', 'Keychains'), { recursive: true });
    fs.mkdirSync(path.join(isoHome, 'Library', 'Preferences'), { recursive: true });
    if (plist && fs.existsSync(plist)) {
      fs.copyFileSync(plist, path.join(isoHome, 'Library', 'Preferences', 'com.apple.security.plist'));
    }
    const env = { ...process.env, HOME: isoHome, DSH_HOME: isoHome };
    const defaultKc = execFileSync('security', ['default-keychain', '-d', 'user'], { env, encoding: 'utf8', timeout: 10000 }).trim();
    if (!defaultKc.includes(path.basename(keychain))) throw Error('ISOLATED_DEFAULT_KEYCHAIN_MISMATCH: ' + defaultKc);
    const svc = 'io.ghostmetal.desktop.ci-probe';
    const acct = 'probe-' + process.pid;
    execFileSync('security', ['add-generic-password', '-a', acct, '-s', svc, '-w', 'synthetic-ci-probe-value'], { env, encoding: 'utf8', timeout: 10000 });
    const got = execFileSync('security', ['find-generic-password', '-a', acct, '-s', svc, '-w'], { env, encoding: 'utf8', timeout: 10000 }).trim();
    if (got !== 'synthetic-ci-probe-value') throw Error('KEYCHAIN_ROUNDTRIP_MISMATCH');
    execFileSync('security', ['delete-generic-password', '-a', acct, '-s', svc], { env, encoding: 'utf8', timeout: 10000 });
    console.log(JSON.stringify({ status: 'MACOS_QUALIFICATION_SESSION_PASSED', isolatedHome: true, keychainRoundtrip: true, keychainPath: path.basename(keychain) }));
  } finally {
    fs.rmSync(isoHome, { recursive: true, force: true });
  }
`;
const stdout = execFileSync('bash', [wrapper, '--', process.execPath, '-e', probe], {
  encoding: 'utf8',
  timeout: 30000,
});
const parsed = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
assert.equal(parsed.status, 'MACOS_QUALIFICATION_SESSION_PASSED');
console.log(JSON.stringify(parsed));
