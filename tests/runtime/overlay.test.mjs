import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { makePatch, applyPatch, applyOverlay, sha256, relativePath } from '../../scripts/runtime/overlay.mjs';
import { buildEnvironment, validateRuntimeLock } from '../../scripts/runtime/npm.mjs';
import { copyPlugins } from '../../scripts/runtime/stage.mjs';

async function temporary(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-runtime-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('patch roundtrip preserves Unicode, CRLF, repeated lines and missing final newline', () => {
  const cases = [
    ['', 'новый файл'], ['old\n', ''], ['a\r\nб\r\n', 'a\r\n🙂\r\nб\r\n'],
    ['same\nrepeat\nsame\nrepeat\nend', 'same\nchanged\nrepeat\nend'],
    ['one\ntwo\nthree\nfour\nfive\n', 'before\none\nthree\nchanged\nfive\nafter\n'],
  ];
  for (const [before, after] of cases) assert.deepEqual(applyPatch(Buffer.from(before), makePatch(Buffer.from(before), Buffer.from(after))), Buffer.from(after));
});

test('patch refuses unfamiliar preimage, altered edit and postimage identity', () => {
  const before = Buffer.from('before\n'), patch = makePatch(before, Buffer.from('after\n'));
  assert.throws(() => applyPatch(Buffer.from('different\n'), patch), /PREIMAGE/);
  assert.throws(() => applyPatch(before, { ...patch, edits: [{ offset: 0, remove: 'wrong', insert: 'new' }] }), /INVALID_PATCH/);
  assert.throws(() => applyPatch(before, { ...patch, afterSha256: '0'.repeat(64) }), /POSTIMAGE/);
});

test('relative source paths reject absolute, parent and drive escapes', () => {
  for (const file of ['../a', '/tmp/a', 'C:/x', 'a/../b', 'a\\b']) assert.throws(() => relativePath('/tmp/root', file), /PATH/);
});

async function fixture(t) {
  const directory = await temporary(t), patchesDirectory = path.join(directory, 'patches');
  const pkgRoot = path.join(directory, 'node_modules/example');
  await fs.mkdir(pkgRoot, { recursive: true }); await fs.mkdir(patchesDirectory);
  await fs.writeFile(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: 'example', version: '1.0.0' }));
  const files = [];
  for (const file of ['one.js', 'two.js']) {
    const before = Buffer.from(`export const value = '${file}';\n`), after = Buffer.from(`export const value = '${file}-patched';\n`);
    await fs.writeFile(path.join(pkgRoot, file), before);
    const patch = Buffer.from(JSON.stringify(makePatch(before, after)));
    await fs.writeFile(path.join(patchesDirectory, `${file}.json`), patch);
    files.push({ path: file, beforeSha256: sha256(before), afterSha256: sha256(after), patch: `${file}.json`, patchSha256: sha256(patch) });
  }
  const manifest = { schema: 1, packages: [{ name: 'example', version: '1.0.0', files }],
    guardRuntimePaths: files.map(f => `runtime/node_modules/example/${f.path}`) };
  return { directory, patchesDirectory, manifest, pkgRoot };
}

test('every preimage is checked before any candidate source is modified', async t => {
  const args = await fixture(t), first = await fs.readFile(path.join(args.pkgRoot, 'one.js'));
  await fs.writeFile(path.join(args.pkgRoot, 'two.js'), 'unfamiliar');
  await assert.rejects(applyOverlay(args), /BASELINE_HASH_MISMATCH/);
  assert.deepEqual(await fs.readFile(path.join(args.pkgRoot, 'one.js')), first);
});

test('all guarded files must be present in overlay coverage', async t => {
  const args = await fixture(t); args.manifest.packages[0].files.pop();
  await assert.rejects(applyOverlay(args), /INCOMPLETE_GUARD_COVERAGE/);
});

test('exact overlay applies once and refuses replay over already patched bytes', async t => {
  const args = await fixture(t), result = await applyOverlay(args);
  assert.equal(result.changedFiles, 2); assert.equal(result.checkedFiles, 2);
  await assert.rejects(applyOverlay(args), /BASELINE_HASH_MISMATCH/);
});

test('verified absent helper may be added but must not overwrite an existing file', async t => {
  const args = await fixture(t), bytes = Buffer.from('export const helper = true;\n');
  const patch = makePatch(Buffer.alloc(0), bytes); patch.beforeSha256 = null;
  const encoded = Buffer.from(JSON.stringify(patch)); await fs.writeFile(path.join(args.patchesDirectory, 'helper.json'), encoded);
  args.manifest.packages[0].files.push({ path: 'helper.mjs', beforeSha256: null, afterSha256: sha256(bytes), patch: 'helper.json', patchSha256: sha256(encoded) });
  args.manifest.guardRuntimePaths.push('runtime/node_modules/example/helper.mjs');
  await applyOverlay(args); assert.deepEqual(await fs.readFile(path.join(args.pkgRoot, 'helper.mjs')), bytes);
});

test('candidate subprocess does not inherit model credentials or active DSH_HOME', () => {
  const env = buildEnvironment(path.join(os.tmpdir(), 'gm-synthetic-stage'));
  for (const key of Object.keys(env)) assert.ok(!/API_KEY|TOKEN|SECRET|PASSWORD/.test(key));
  assert.equal(env.DSH_HOME, path.join(os.tmpdir(), 'gm-synthetic-stage/profile'));
  assert.equal(env.npm_config_ignore_scripts, 'true');
});

test('plugin copy rejects machine-specific paths before copying any file', async t => {
  const directory = await temporary(t), source = path.join(directory, 'source'), destination = path.join(directory, 'destination');
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, 'a.js'), 'export const portable = true;');
  await fs.writeFile(path.join(source, 'b.js'), 'export const state = "C:/Users/synthetic-user/state";');
  await assert.rejects(copyPlugins(source, destination), /PRIVATE_OR_MACHINE_PATH/);
  await assert.rejects(fs.stat(destination), { code: 'ENOENT' });
});

test('shipping inventory excludes executable test helpers and fixtures while preserving runtime sources', async t => {
  const directory = await temporary(t), source = path.join(directory, 'source'), destination = path.join(directory, 'destination');
  const shipped = ['index.mjs', 'documents/index.mjs', 'web/testable.mjs', 'web/latest.mjs', 'README.md'];
  const excluded = ['documents/test-fixtures.py', 'documents/tests.mjs', 'web/tests.mjs',
    'test_bridge.mjs', 'test.py', 'unit.test.mjs', 'unit.spec.js', 'tests/native-smoke.mjs', '__tests__/fixture.py'];
  for (const file of [...shipped, ...excluded]) {
    await fs.mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await fs.writeFile(path.join(source, file), 'synthetic source\n');
  }
  const inventory = await copyPlugins(source, destination);
  assert.deepEqual(inventory.map(row => row.path).sort(), [...shipped].sort());
  for (const file of shipped) assert.equal(await fs.readFile(path.join(destination, file), 'utf8'), 'synthetic source\n');
  for (const file of excluded) await assert.rejects(fs.stat(path.join(destination, file)), { code: 'ENOENT' });
  for (const file of excluded) assert.equal(await fs.readFile(path.join(source, file), 'utf8'), 'synthetic source\n');
});

test('runtime lock must bind exact overlay package integrity and reject nested unpatched copies', () => {
  const integrity = 'sha512-' + Buffer.alloc(64).toString('base64');
  const project = { dependencies: { example: '1.0.0' } };
  const pkg = { version: '1.0.0', resolved: 'https://registry.npmjs.org/example/-/example-1.0.0.tgz', integrity };
  const lock = { lockfileVersion: 3, packages: { '': project, 'node_modules/example': pkg } };
  const overlay = { packages: [{ name: 'example', version: '1.0.0', integrity, tarball: pkg.resolved }] };
  validateRuntimeLock(lock, project, overlay);
  assert.throws(() => validateRuntimeLock({ ...lock, packages: { ...lock.packages, 'node_modules/other/node_modules/example': pkg } }, project, overlay), /NESTED_UNPATCHED/);
  assert.throws(() => validateRuntimeLock({ ...lock, packages: { ...lock.packages, 'node_modules/example': { ...pkg, integrity: integrity + 'x' } } }, project, overlay), /UNPINNED|MISMATCH/);
});
