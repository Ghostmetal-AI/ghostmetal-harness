import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function buildEnvironment(directory) {
  const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'LANG', 'LC_ALL']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toUpperCase())));
  return { ...env, DSH_HOME: path.join(directory, 'profile'), DSH_TELEMETRY_MODE: 'DISABLED',
    npm_config_registry: 'https://registry.npmjs.org/', npm_config_userconfig: path.join(directory, '.npmrc.empty'),
    npm_config_globalconfig: path.join(directory, '.npmrc.global.empty'),
    npm_config_cache: path.resolve(import.meta.dirname, '../../.build/npm-cache'), npm_config_audit: 'false', npm_config_fund: 'false',
    npm_config_ignore_scripts: 'true', CI: 'true' };
}

export async function npmCli() {
  const bin = path.dirname(process.execPath);
  const candidates = [process.env.npm_execpath, path.join(bin, 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js'), path.resolve(bin, '../node_modules/npm/bin/npm-cli.js')].filter(Boolean);
  for (const candidate of candidates) {
    if (!candidate.endsWith('npm-cli.js')) continue;
    try { if ((await fs.stat(candidate)).isFile()) return candidate; } catch { /* Try the next declared toolchain path. */ }
  }
  throw new Error('NPM_CLI_NOT_FOUND: run this command with a standard Node/npm installation');
}

export async function execute(command, args, { cwd, env = buildEnvironment(cwd), timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let bytes = 0, timedOut = false;
    const retain = chunk => { bytes += chunk.length; if (bytes <= 1048576) chunks.push(chunk); };
    child.stdout.on('data', retain); child.stderr.on('data', retain);
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('close', code => { clearTimeout(timeout); resolve({ exitCode: code, timedOut, output: Buffer.concat(chunks).toString('utf8'), outputTruncated: bytes > 1048576 }); });
  });
}

export function validateRuntimeLock(lock, project, overlay) {
  if (lock.lockfileVersion !== 3 || !lock.packages || JSON.stringify(lock.packages['']?.dependencies) !== JSON.stringify(project.dependencies)) throw new Error('RUNTIME_LOCK_PROJECT_MISMATCH');
  for (const [location, pkg] of Object.entries(lock.packages)) {
    if (!location) continue;
    if (pkg.link || !pkg.version || !/^sha512-[A-Za-z0-9+/]+=*$/.test(pkg.integrity ?? '')) throw new Error(`UNPINNED_RUNTIME_PACKAGE: ${location}`);
    const url = new URL(pkg.resolved);
    if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.username || url.password) throw new Error('UNEXPECTED_RUNTIME_PACKAGE_ORIGIN');
  }
  for (const pkg of overlay.packages) {
    const locked = lock.packages[`node_modules/${pkg.name}`];
    if (!locked || locked.version !== pkg.version || locked.integrity !== pkg.integrity || locked.resolved !== pkg.tarball) throw new Error(`OVERLAY_PACKAGE_LOCK_MISMATCH: ${pkg.name}`);
    if (Object.keys(lock.packages).some(location => location.endsWith(`/node_modules/${pkg.name}`))) throw new Error(`NESTED_UNPATCHED_PACKAGE: ${pkg.name}`);
  }
}
