import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sha256, applyOverlay } from './overlay.mjs';
import { npmCli, execute, buildEnvironment, validateRuntimeLock } from './npm.mjs';
import { inspectSource } from '../source-policy.mjs';
import { verifyCuratedPack } from './source-pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sourceExtensions = new Set(['.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.py', '.ps1', '.txt', '.css', '.svg', '.png', '.ico', '.woff2']);

export async function copyPlugins(source, destination, { prefix = 'plugins' } = {}) {
  async function collect() {
  const inventory = [];
  async function walk(directory, relative = '') {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (['node_modules', 'tests', '__tests__', '__pycache__', '.git', '.build', '.cache'].includes(entry.name)
        || /\.(?:test|spec)\.[mc]?js$/i.test(entry.name)
        || /^(?:tests?\.(?:[mc]?js|py)|test[-_].+\.(?:[mc]?js|py))$/i.test(entry.name)) continue;
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isSymbolicLink()) throw new Error('PLUGIN_SOURCE_LINK_FORBIDDEN');
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) { await walk(filename, name); continue; }
      if (!entry.isFile() || (!sourceExtensions.has(path.extname(entry.name)) && !/^(?:LICENSE|NOTICE|COPYING)(?:[._-].*)?$/.test(entry.name))) throw new Error(`UNREVIEWED_PLUGIN_RESOURCE: ${name}`);
      const bytes = await fs.readFile(filename);
      const findings = inspectSource(prefix + '/' + name, bytes.toString('utf8'));
      if (findings.length) throw new Error(`PLUGIN_SOURCE_POLICY_FAILED: ${name}: ${findings.join(',')}`);
      if (!['.png', '.ico', '.woff2'].includes(path.extname(entry.name))) {
        const text = bytes.toString('utf8');
        if (/(?:[A-Za-z]:[\\/]+Users[\\/]|gm1_[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{24,})/i.test(text)) throw new Error(`PRIVATE_OR_MACHINE_PATH_PLUGIN_SOURCE: ${name}`);
      }
      inventory.push({ path: name, sha256: sha256(bytes), bytes });
    }
  }
  await walk(source);
  return inventory.sort((a, b) => a.path.localeCompare(b.path));
  }
  const inventory = await collect();
  // Validation completes before any source file is copied.
  for (const item of inventory) {
    const filename = path.join(destination, item.path);
    await fs.mkdir(path.dirname(filename), { recursive: true }); await fs.writeFile(filename, item.bytes, { flag: 'wx' });
  }
  const after = await collect();
  const identity = list => list.map(({ bytes, ...item }) => item);
  if (JSON.stringify(identity(after)) !== JSON.stringify(identity(inventory))) throw new Error('PLUGIN_SOURCE_CHANGED_DURING_STAGING');
  for (const item of inventory) if (sha256(await fs.readFile(path.join(destination, item.path))) !== item.sha256) throw new Error('COPIED_PLUGIN_HASH_MISMATCH');
  return inventory.map(({ bytes, ...item }) => item);
}

export async function stage(id, { runtimeOnly = false } = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? '')) throw new Error('INVALID_CANDIDATE_ID');
  const patchesDirectory = path.join(ROOT, 'patches');
  const identity = JSON.parse(await fs.readFile(path.join(patchesDirectory, 'runtime-build.lock.json'), 'utf8'));
  const [projectBytes, lockBytes, overlayBytes] = await Promise.all(['runtime-package.json', 'runtime-package-lock.json', 'runtime-overlay.json'].map(name => fs.readFile(path.join(patchesDirectory, name))));
  if (sha256(projectBytes) !== identity.packageSha256 || sha256(lockBytes) !== identity.packageLockSha256 || sha256(overlayBytes) !== identity.overlaySha256) throw new Error('RUNTIME_BUILD_LOCK_MISMATCH');
  const project = JSON.parse(projectBytes), lock = JSON.parse(lockBytes), overlay = JSON.parse(overlayBytes);
  validateRuntimeLock(lock, project, overlay);
  const directory = path.join(ROOT, '.build/runtime', id);
  await fs.mkdir(path.dirname(directory), { recursive: true });
  await fs.mkdir(directory); // A candidate may never replace an existing directory or user profile.
  try {
    await fs.writeFile(path.join(directory, 'package.json'), projectBytes);
    await fs.writeFile(path.join(directory, 'package-lock.json'), lockBytes);
    await fs.writeFile(path.join(directory, '.npmrc.empty'), '');
    await fs.writeFile(path.join(directory, '.npmrc.global.empty'), '');
    if (!runtimeOnly) await verifyCuratedPack(ROOT);
    const plugins = runtimeOnly ? [] : await copyPlugins(path.join(ROOT, 'plugins'), path.join(directory, 'plugins'));
    const sourceAssets = [], assetRoots = [];
    if (!runtimeOnly) for (const name of ['skills', 'agents']) {
      try { await fs.access(path.join(ROOT, name)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      const inventory = await copyPlugins(path.join(ROOT, name), path.join(directory, name), { prefix: name });
      assetRoots.push(name); sourceAssets.push(...inventory.map(item => ({ ...item, path: name + '/' + item.path })));
    }
    const curatedPack = runtimeOnly ? { present: false } : await verifyCuratedPack(directory);
    const result = await execute(process.execPath, [await npmCli(), 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: directory, timeoutMs: 600000 });
    if (result.exitCode !== 0 || result.timedOut) {
      await fs.writeFile(path.join(directory, 'npm-error.txt'), result.output);
      throw new Error('RUNTIME_NPM_INSTALL_FAILED: inspect candidate npm-error.txt');
    }
    if (sha256(await fs.readFile(path.join(directory, 'package-lock.json'))) !== identity.packageLockSha256) throw new Error('NPM_CHANGED_RUNTIME_LOCK');
    const patchResult = await applyOverlay({ directory, manifest: overlay, patchesDirectory });
    await fs.mkdir(path.join(directory, 'profile'), { recursive: true });
    const cli = path.join(directory, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
    const smoke = await execute(process.execPath, [cli, '--help'], { cwd: directory, env: buildEnvironment(directory), timeoutMs: 30000 });
    await fs.writeFile(path.join(directory, 'cli-smoke.txt'), smoke.output);
    if (smoke.exitCode !== 0 || smoke.timedOut) throw new Error('RUNTIME_CLI_SMOKE_FAILED');
    const receipt = { schema: 1, status: 'RUNTIME_CANDIDATE_STAGED', candidate: id, platform: process.platform, arch: process.arch,
      runtimePackageLockSha256: identity.packageLockSha256, overlaySha256: identity.overlaySha256, ...patchResult,
      plugins, sourceAssets, assetRoots, curatedPack, cliSmoke: { command: 'dsh --help', exitCode: smoke.exitCode },
      pluginsIncluded: !runtimeOnly, profileConfigured: false, llmTested: false, desktopPackaged: false, releaseQualified: false };
    receipt.status = runtimeOnly ? 'RUNTIME_BASELINE_STAGED' : 'RUNTIME_CANDIDATE_STAGED';
    await fs.writeFile(path.join(directory, 'staging-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    return { ...receipt, plugins: { files: plugins.length }, directory, cli };
  } catch (error) {
    await fs.writeFile(path.join(directory, 'staging-failed.json'), JSON.stringify({ status: 'FAILED', error: error.message, releaseQualified: false }, null, 2));
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--runtime-only')) throw new Error('Usage: node scripts/runtime/stage.mjs <new-candidate-id> [--runtime-only]');
    console.log(JSON.stringify(await stage(process.argv[2], { runtimeOnly: process.argv[3] === '--runtime-only' }), null, 2));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
