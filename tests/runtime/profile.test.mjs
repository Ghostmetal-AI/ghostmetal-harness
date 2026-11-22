import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedPath, verifyCandidate, createProfile, isolatedEnvironment } from '../../scripts/runtime/profile.mjs';
import { sha256 } from '../../scripts/runtime/overlay.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
async function temporary(t) {
  const parent = path.join(root, '.build/runtime'); await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'profile-test-'));
  t.after(async () => { assert(directory.startsWith(parent + path.sep)); await fs.rm(directory, { recursive: true, force: true }); });
  return directory;
}
async function fixture(t) {
  const directory = await temporary(t), source = Buffer.from('export const fixture = true;\n'), lock = Buffer.from('{}');
  await fs.mkdir(path.join(directory, 'node_modules/fixture'), { recursive: true });
  await fs.mkdir(path.join(directory, 'plugins/fixture'), { recursive: true });
  await fs.writeFile(path.join(directory, 'node_modules/fixture/index.js'), source);
  await fs.writeFile(path.join(directory, 'plugins/fixture/index.js'), source);
  await fs.writeFile(path.join(directory, 'package-lock.json'), lock);
  const receipt = { status: 'RUNTIME_CANDIDATE_STAGED', releaseQualified: false, checkedFiles: 1,
    runtimePackageLockSha256: sha256(lock), files: [{ package: 'fixture', path: 'index.js', sha256: sha256(source) }],
    pluginsIncluded: true, plugins: [{ path: 'fixture/index.js', sha256: sha256(source) }] };
  await fs.writeFile(path.join(directory, 'staging-receipt.json'), JSON.stringify(receipt)); return directory;
}
test('isolated profiles refuse external paths and junction escapes before writes', async t => {
  const directory = await temporary(t);
  await assert.rejects(isolatedPath(root), /ISOLATED_BUILD_TREE/);
  const link = path.join(directory, 'escape'); await fs.symlink(root, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(isolatedPath(path.join(link, 'never-created/file')), /SYMLINK/);
});
test('candidate verification checks frozen dependency lock and both source inventories', async t => {
  const directory = await fixture(t);
  await verifyCandidate(directory);
  await fs.writeFile(path.join(directory, 'plugins/fixture/extra.js'), 'extra');
  await assert.rejects(verifyCandidate(directory), /INVENTORY_CHANGED/);
  await fs.unlink(path.join(directory, 'plugins/fixture/extra.js'));
  await fs.writeFile(path.join(directory, 'plugins/fixture/index.js'), 'changed');
  await assert.rejects(verifyCandidate(directory), /PLUGIN_CHANGED/);
});
test('candidate lock cannot drift independently of staging receipt', async t => {
  const directory = await fixture(t); await fs.writeFile(path.join(directory, 'package-lock.json'), '{"different":true}');
  await assert.rejects(verifyCandidate(directory), /LOCK_CHANGED/);
});
test('candidate skills and personas are immutable once included in staging', async t => {
  const directory = await fixture(t), skill = Buffer.from('synthetic skill');
  await fs.mkdir(path.join(directory, 'skills/example'), { recursive: true });
  await fs.writeFile(path.join(directory, 'skills/example/SKILL.md'), skill);
  const filename = path.join(directory, 'staging-receipt.json');
  const receipt = JSON.parse(await fs.readFile(filename)); receipt.assetRoots = ['skills'];
  receipt.sourceAssets = [{ path: 'skills/example/SKILL.md', sha256: sha256(skill) }];
  await fs.writeFile(filename, JSON.stringify(receipt)); await verifyCandidate(directory);
  await fs.writeFile(path.join(directory, 'skills/example/untracked.md'), 'extra');
  await assert.rejects(verifyCandidate(directory), /ASSET_INVENTORY_CHANGED/);
});
test('prepared profile never imports an operator profile and uses isolated OS paths', async t => {
  const directory = await temporary(t), home = path.join(directory, 'home');
  await createProfile({ home, profile: 'headless', bundles: ['fixture-bundle'], entries: [] });
  const pkg = JSON.parse(await fs.readFile(path.join(home, 'profiles/headless/package.json')));
  assert.deepEqual(pkg.dsh.profile.bundles, ['fixture-bundle']);
  const env = await isolatedEnvironment(home, directory);
  for (const key of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME']) assert(env[key].startsWith(home + path.sep));
  assert.equal(env.DSH_HOME, home);
  assert(!Object.keys(env).some(key => /API_KEY|TOKEN|SECRET/.test(key)));
  await assert.rejects(createProfile({ home, profile: 'headless', bundles: [] }), /EEXIST/);
});
