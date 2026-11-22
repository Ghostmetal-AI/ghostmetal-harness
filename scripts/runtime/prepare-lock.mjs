import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sha256 } from './overlay.mjs';
import { npmCli, execute, validateRuntimeLock } from './npm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
try {
  if (process.argv.length !== 2) throw new Error('Usage: node scripts/runtime/prepare-lock.mjs');
  const overlayBytes = await fs.readFile(path.join(root, 'patches/runtime-overlay.json')), overlay = JSON.parse(overlayBytes);
  const rootPackage = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const dependencies = Object.fromEntries(Object.entries({ '@deepseek-ai/dsh': '0.2.2-rc.5', ...rootPackage.dependencies,
    ...Object.fromEntries(overlay.packages.map(p => [p.name, p.version])) }).sort(([a], [b]) => a.localeCompare(b)));
  if (Object.values(dependencies).some(version => !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version))) throw new Error('RUNTIME_REQUIRES_EXACT_DEPENDENCY_VERSIONS');
  const securityOverrides = rootPackage.overrides ?? {};
  if (Object.values(securityOverrides).some(version => typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version))) throw new Error('RUNTIME_REQUIRES_EXACT_OVERRIDE_VERSIONS');
  const project = { name: '@ghostmetal/runtime-candidate', version: rootPackage.version, private: true, type: 'module',
    engines: { node: '>=24.9.0' }, dependencies, overrides: { ...securityOverrides, ...Object.fromEntries(overlay.packages.map(p => [p.name, p.version])) } };
  const directory = path.join(root, '.build/runtime-lock', randomUUID());
  await fs.mkdir(directory, { recursive: true });
  const projectBytes = Buffer.from(JSON.stringify(project, null, 2) + '\n');
  await fs.writeFile(path.join(directory, 'package.json'), projectBytes);
  await fs.writeFile(path.join(directory, '.npmrc.empty'), '');
  await fs.writeFile(path.join(directory, '.npmrc.global.empty'), '');
  const result = await execute(process.execPath, [await npmCli(), 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: directory, timeoutMs: 300000 });
  if (result.exitCode !== 0 || result.timedOut) {
    // npm output is retained only in ignored candidate storage, not published logs.
    await fs.writeFile(path.join(directory, 'npm-error.txt'), result.output);
    throw new Error('RUNTIME_LOCK_RESOLUTION_FAILED: inspect ignored candidate npm-error.txt');
  }
  const lockBytes = await fs.readFile(path.join(directory, 'package-lock.json')), lock = JSON.parse(lockBytes);
  validateRuntimeLock(lock, project, overlay);
  await fs.writeFile(path.join(root, 'patches/runtime-package.json'), projectBytes);
  await fs.writeFile(path.join(root, 'patches/runtime-package-lock.json'), lockBytes);
  const identity = { schema: 1, packageSha256: sha256(projectBytes), packageLockSha256: sha256(lockBytes), overlaySha256: sha256(overlayBytes),
    npmVersion: (await execute(process.execPath, [await npmCli(), '--version'], { cwd: directory })).output.trim(),
    nodeVersion: process.version, packages: Object.keys(lock.packages).length - 1 };
  await fs.writeFile(path.join(root, 'patches/runtime-build.lock.json'), JSON.stringify(identity, null, 2) + '\n');
  console.log(JSON.stringify({ status: 'RUNTIME_DEPENDENCIES_LOCKED', ...identity, staged: false }, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
