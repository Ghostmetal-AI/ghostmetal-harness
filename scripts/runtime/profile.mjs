import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { sha256, relativePath } from './overlay.mjs';
import { buildEnvironment, execute } from './npm.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export async function isolatedPath(value) {
  const resolved = path.resolve(value);
  const build = path.join(ROOT, '.build');
  if (!resolved.startsWith(build + path.sep)) throw new Error('PROFILE_PATH_MUST_BE_IN_ISOLATED_BUILD_TREE');
  // Reject junctions/symlinks even when the final destination does not exist yet.
  let current = build;
  for (const part of ['', ...path.relative(build, resolved).split(path.sep)]) {
    if (part) current = path.join(current, part);
    try { if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('ISOLATED_PATH_SYMLINK_FORBIDDEN'); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
  return resolved;
}
export async function verifyCandidate(installRoot) {
  const directory = await isolatedPath(installRoot);
  const allowed = path.join(ROOT, '.build/runtime') + path.sep;
  if (!directory.startsWith(allowed)) throw new Error('ONLY_ISOLATED_RUNTIME_CANDIDATES_ALLOWED');
  const receipt = JSON.parse(await fs.readFile(path.join(directory, 'staging-receipt.json'), 'utf8'));
  if (!['RUNTIME_CANDIDATE_STAGED', 'RUNTIME_BASELINE_STAGED'].includes(receipt.status) || receipt.releaseQualified !== false) throw new Error('INVALID_STAGING_RECEIPT');
  if (!Array.isArray(receipt.files) || !receipt.files.length || receipt.checkedFiles !== receipt.files.length) throw new Error('INCOMPLETE_RUNTIME_RECEIPT');
  if (sha256(await fs.readFile(await isolatedPath(path.join(directory, 'package-lock.json')))) !== receipt.runtimePackageLockSha256) throw new Error('CANDIDATE_LOCK_CHANGED');
  for (const file of receipt.files) {
    const filename = await isolatedPath(relativePath(directory, `node_modules/${file.package}/${file.path}`));
    if (sha256(await fs.readFile(filename)) !== file.sha256) throw new Error('CANDIDATE_RUNTIME_CHANGED');
  }
  for (const file of receipt.plugins ?? []) {
    const filename = await isolatedPath(relativePath(directory, `plugins/${file.path}`));
    if (sha256(await fs.readFile(filename)) !== file.sha256) throw new Error('CANDIDATE_PLUGIN_CHANGED');
  }
  if (receipt.pluginsIncluded) {
    const actual = [];
    async function walk(relative = '') {
      for (const entry of await fs.readdir(path.join(directory, 'plugins', relative), { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error('CANDIDATE_PLUGIN_SYMLINK');
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await walk(child); else if (entry.isFile()) actual.push(child); else throw new Error('CANDIDATE_PLUGIN_SPECIAL_FILE');
      }
    }
    await walk();
    if (JSON.stringify(actual.sort()) !== JSON.stringify((receipt.plugins ?? []).map(file => file.path).sort())) throw new Error('CANDIDATE_PLUGIN_INVENTORY_CHANGED');
  }
  for (const file of receipt.sourceAssets ?? []) {
    const filename = await isolatedPath(relativePath(directory, file.path));
    if (sha256(await fs.readFile(filename)) !== file.sha256) throw new Error('CANDIDATE_ASSET_CHANGED');
  }
  for (const assetRoot of receipt.assetRoots ?? []) {
    if (!['skills', 'agents'].includes(assetRoot)) throw new Error('UNREVIEWED_CANDIDATE_ASSET_ROOT');
    const actual = [];
    async function walk(relative) {
      for (const entry of await fs.readdir(await isolatedPath(relativePath(directory, relative)), { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new Error('CANDIDATE_ASSET_SYMLINK');
        const child = relative + '/' + entry.name;
        if (entry.isDirectory()) await walk(child); else if (entry.isFile()) actual.push(child); else throw new Error('CANDIDATE_ASSET_SPECIAL_FILE');
      }
    }
    await walk(assetRoot);
    if (JSON.stringify(actual.sort()) !== JSON.stringify((receipt.sourceAssets ?? []).filter(file => file.path.startsWith(assetRoot + '/')).map(file => file.path).sort())) throw new Error('CANDIDATE_ASSET_INVENTORY_CHANGED');
  }
  return { directory, receipt, receiptSha256: sha256(await fs.readFile(path.join(directory, 'staging-receipt.json'))) };
}

export async function isolatedEnvironment(home, directory) {
  const root = await isolatedPath(home);
  const locations = { HOME: 'os-home', USERPROFILE: 'os-home', APPDATA: 'os-home/appdata-roaming', LOCALAPPDATA: 'os-home/appdata-local',
    XDG_DATA_HOME: 'os-home/data', XDG_CONFIG_HOME: 'os-home/config', XDG_CACHE_HOME: 'os-home/cache', TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp' };
  const env = { ...buildEnvironment(directory), DSH_HOME: root, GM_STATE_DIR: root, NODE_NO_WARNINGS: '1' };
  for (const [name, relative] of Object.entries(locations)) { env[name] = path.join(root, relative); await fs.mkdir(env[name], { recursive: true }); }
  return env;
}

export async function createProfile({ home, profile, bundles, entries = [] }) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(profile)) throw new Error('INVALID_PROFILE_NAME');
  const directory = path.join(await isolatedPath(home), 'profiles', profile);
  await fs.mkdir(directory, { recursive: true });
  const packageJson = { name: `gm-isolated-${profile}`, private: true, dependencies: {}, dsh: { profile: { bundles } } };
  for (const [name, value] of [['package.json', JSON.stringify(packageJson, null, 2)], ['cordis.yml', '[]'], ['cordis.patch.yml', JSON.stringify(entries, null, 2)]]) {
    await fs.writeFile(path.join(directory, name), value + '\n', { flag: 'wx' });
  }
  await fs.writeFile(path.join(path.resolve(home), 'AGENTS.md'), 'This isolated qualification profile uses synthetic data only. Preserve history and attachments. Do not enable early compaction.\n', { flag: 'wx' });
  return directory;
}

export async function composeProfile({ installRoot, home, profile, output, patch }) {
  const candidate = await verifyCandidate(installRoot);
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(profile)) throw new Error('INVALID_PROFILE_NAME');
  const prepared = await isolatedPath(home), destination = await isolatedPath(output);
  if (patch) await isolatedPath(patch);
  const preparedStat = await fs.stat(path.join(prepared, 'profiles', profile, 'package.json'));
  if (!preparedStat.isFile()) throw new Error('PREPARED_PROFILE_REQUIRED');
  // Explicit caller-owned prepared profiles only; no fallback to an operator's home.
  // Native DSH regenerates cordis.yml unconditionally; it is output, not an input.
  const names = ['AGENTS.md', 'cordis.patch.yml', `profiles/${profile}/package.json`, `profiles/${profile}/cordis.patch.yml`];
  async function inputIdentity() {
    const files = [];
    for (const name of names) {
      try { files.push({ path: name, sha256: sha256(await fs.readFile(await isolatedPath(path.join(prepared, name)))) }); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (patch) files.push({ path: 'explicit-overlay', sha256: sha256(await fs.readFile(path.resolve(patch))) });
    return files;
  }
  const inputs = await inputIdentity();
  const args = [path.join(candidate.directory, 'node_modules/@deepseek-ai/dsh/lib/bin.js'), '--profile', profile, '--dump-config', ...(patch ? ['--patch', path.resolve(patch)] : [])];
  const result = await execute(process.execPath, args, { cwd: candidate.directory, env: await isolatedEnvironment(prepared, candidate.directory), timeoutMs: 60000 });
  if (result.exitCode !== 0 || result.timedOut || result.outputTruncated) throw new Error('NATIVE_PROFILE_COMPOSE_FAILED');
  if (JSON.stringify(inputs) !== JSON.stringify(await inputIdentity())) throw new Error('PROFILE_CHANGED_DURING_COMPOSITION');
  const yaml = createRequire(path.join(candidate.directory, 'package.json'))('yaml');
  const document = yaml.parseDocument(result.output, { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => ({ $expression: value }) }] });
  if (document.errors.length || document.warnings.length) throw new Error('UNSUPPORTED_COMPOSED_YAML');
  const entries = document.toJS();
  if (!Array.isArray(entries)) throw new Error('INVALID_COMPOSED_ENTRY_LIST');
  const envelope = { schema: 1, entries, provenance: { mode: 'native-composed-config', candidateReceiptSha256: candidate.receiptSha256,
    runtimePackageLockSha256: candidate.receipt.runtimePackageLockSha256, overlaySha256: candidate.receipt.overlaySha256,
    inputs, yamlSha256: sha256(Buffer.from(result.output)), evaluatedExpressions: false } };
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, JSON.stringify(envelope, null, 2) + '\n');
  await fs.writeFile(destination.replace(/\.json$/i, '') + '.yml', result.output);
  return { status: 'NATIVE_CONFIG_COMPOSED', output: destination, entries: entries.length, sha256: sha256(Buffer.from(JSON.stringify(envelope, null, 2) + '\n')) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv[2] !== 'compose') throw new Error('Usage: profile.mjs compose --install-root <candidate> --home <prepared-home> --profile <name> --output <file> [--patch <file>]');
    const { values } = parseArgs({ args: process.argv.slice(3), options: { 'install-root': { type: 'string' }, home: { type: 'string' }, profile: { type: 'string' }, output: { type: 'string' }, patch: { type: 'string' } } });
    if (!values['install-root'] || !values.home || !values.profile || !values.output) throw new Error('MISSING_COMPOSE_ARGUMENT');
    console.log(JSON.stringify(await composeProfile({ installRoot: values['install-root'], home: values.home, profile: values.profile, output: values.output, patch: values.patch }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
