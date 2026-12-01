import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { npmCli } from './runtime/npm.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PYTHON = process.env.GM_CHECK_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const NPM_CLI = await npmCli();

const LOCKFILES = [
  '.',
  'packaging/toolchain',
  'packaging/narb-toolchain',
  'packaging/electron-candidate',
];

function run(label, command, args, options = {}) {
  const start = Date.now();
  process.stdout.write(`\n==> ${label}\n`);
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    stdio: 'inherit',
    windowsHide: true,
    shell: options.shell ?? false,
  });
  const ms = Date.now() - start;
  if (result.error) {
    console.error(`FAIL (${ms}ms): ${label} - ${result.error.message}`);
    return { label, ok: false, ms };
  }
  if (result.status !== 0) {
    console.error(`FAIL (${ms}ms): ${label} (exit ${result.status})`);
    return { label, ok: false, ms };
  }
  console.log(`PASS (${ms}ms): ${label}`);
  return { label, ok: true, ms };
}

async function verifyLockfile(relDir) {
  const start = Date.now();
  const label = `Lockfile dry-run (${relDir === '.' ? 'root' : relDir})`;
  process.stdout.write(`\n==> ${label}\n`);
  const srcDir = path.join(ROOT, relDir);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-lock-check-'));
  try {
    await fs.copyFile(path.join(srcDir, 'package.json'), path.join(tmp, 'package.json'));
    await fs.copyFile(path.join(srcDir, 'package-lock.json'), path.join(tmp, 'package-lock.json'));
    const result = spawnSync(process.execPath, [NPM_CLI, 'ci', '--ignore-scripts', '--dry-run', '--no-audit', '--no-fund'], {
      cwd: tmp,
      stdio: 'pipe',
      encoding: 'utf8',
      windowsHide: true,
    });
    const ms = Date.now() - start;
    if (result.error || result.status !== 0) {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      console.error(`FAIL (${ms}ms): ${label}`);
      return { label, ok: false, ms };
    }
    console.log(`PASS (${ms}ms): ${label}`);
    return { label, ok: true, ms };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

async function verifyRuntimeBuildLock() {
  const start = Date.now();
  const label = 'Runtime build lock identity (patches/runtime-build.lock.json)';
  process.stdout.write(`\n==> ${label}\n`);
  try {
    const patchesDir = path.join(ROOT, 'patches');
    const lock = JSON.parse(await fs.readFile(path.join(patchesDir, 'runtime-build.lock.json'), 'utf8'));
    const sha = (buf) => createHash('sha256').update(buf).digest('hex');
    const checks = [
      ['runtime-package.json', lock.packageSha256],
      ['runtime-package-lock.json', lock.packageLockSha256],
      ['runtime-overlay.json', lock.overlaySha256],
    ];
    for (const [name, expected] of checks) {
      const actual = sha(await fs.readFile(path.join(patchesDir, name)));
      if (actual !== expected) {
        throw new Error(`RUNTIME_BUILD_LOCK_MISMATCH: ${name} (${actual} !== ${expected})`);
      }
    }
    const ms = Date.now() - start;
    console.log(`PASS (${ms}ms): ${label}`);
    return { label, ok: true, ms };
  } catch (err) {
    const ms = Date.now() - start;
    console.error(`FAIL (${ms}ms): ${label} - ${err.message}`);
    return { label, ok: false, ms };
  }
}

const results = [];
const skipLocks = process.argv.includes('--skip-locks');

results.push(await verifyRuntimeBuildLock());

if (!skipLocks && results.every(r => r.ok)) {
  for (const relDir of LOCKFILES) {
    const r = await verifyLockfile(relDir);
    results.push(r);
    if (!r.ok) break;
  }
}

const steps = [
  ['Node GM test suite (npm test)', process.execPath, ['scripts/test.mjs']],
  ['Release tests (npm run test:release)', process.execPath, ['--test', 'tests/release/python-ci.test.mjs', 'tests/release/qualification.test.mjs', 'tests/release/upstream.test.mjs']],
  ['Packaging & release safety tests', process.execPath, ['--test', 'packaging/desktop.test.mjs', 'packaging/narb-path-map.test.mjs', 'packaging/office-asar-compat.test.mjs', 'packaging/update-source.test.mjs', 'packaging/assemble-release.test.mjs']],
  ['Python quality tests', PYTHON, ['-B', '-m', 'unittest', 'discover', '-s', 'evals/quality/tests', '-p', 'test_*.py', '-v']],
  ['Python assurance tests', PYTHON, ['-B', '-m', 'unittest', 'discover', '-s', 'plugins/ghostmetal-assurance/tests', '-p', 'test_*.py', '-v']],
  ['Python control tests', PYTHON, ['-B', '-m', 'unittest', 'discover', '-s', 'evals/control/tests', '-p', 'test_*.py', '-v']],
  ['Python Laya tests', PYTHON, ['-B', '-m', 'unittest', 'discover', '-s', 'plugins/ghostmetal-laya/tests', '-p', 'test_*.py', '-v']],
  ['Python packaging tests', PYTHON, ['-B', '-m', 'unittest', 'discover', '-s', 'packaging', '-p', 'test_*.py', '-v']],
  ['Source distribution audit (npm run audit:source)', process.execPath, ['scripts/audit-source.mjs']],
];

if (results.every(r => r.ok)) {
  for (const [label, cmd, args] of steps) {
    const r = run(label, cmd, args);
    results.push(r);
    if (!r.ok) break;
  }
}

console.log('\n=== Local CI Check Summary ===');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${String(r.ms).padStart(6)}ms  ${r.label}`);
}
if (!results.every(r => r.ok)) process.exit(1);
