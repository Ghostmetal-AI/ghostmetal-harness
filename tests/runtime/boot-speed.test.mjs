import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prefetchBootFiles, readBootFileList } from '../../scripts/tauri/boot-prefetch.mjs';
import { createFastRealpath } from '../../scripts/tauri/fast-realpath.mjs';

function temp(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gm-boot-speed-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('shipped boot file list is relative, portable and non-trivial', () => {
  const files = readBootFileList();
  assert.ok(files.length > 500);
  assert.equal(new Set(files).size, files.length);
  assert.ok(files.includes('runtime/node_modules/@deepseek-ai/dsh/lib/bin.js'));
});

test('boot file list drops paths that leave the resources directory', (t) => {
  const listFile = path.join(temp(t), 'list.json');
  fs.writeFileSync(listFile, JSON.stringify({ schema: 1, files: ['a.js', '../b.js', 'x/../../c.js', '/etc/passwd', 'C:/d.js', 'e\\f.js', 7, ''] }));
  assert.deepEqual(readBootFileList(listFile), ['a.js']);
});

test('prefetch reads existing files and tolerates missing files and lists', async (t) => {
  const dir = temp(t);
  const listFile = path.join(dir, 'list.json');
  fs.writeFileSync(path.join(dir, 'a.js'), 'a');
  fs.writeFileSync(path.join(dir, 'b.js'), 'b');
  fs.writeFileSync(listFile, JSON.stringify({ schema: 1, files: ['a.js', 'gone.js', 'b.js'] }));
  assert.equal(await prefetchBootFiles({ resourcesDir: dir, listFile, workers: 2, env: {} }), 2);
  assert.equal(await prefetchBootFiles({ resourcesDir: dir, listFile, workers: 2, env: {}, unref: true }), 2);
  assert.equal(await prefetchBootFiles({ resourcesDir: '', listFile, env: {} }), 0);
  assert.equal(await prefetchBootFiles({ listFile, env: {} }), 0);
  assert.equal(await prefetchBootFiles({ resourcesDir: dir, listFile, env: { GM_NO_BOOT_PREFETCH: '1' } }), 0);
  assert.equal(await prefetchBootFiles({ resourcesDir: dir, listFile: path.join(dir, 'none.json'), env: {} }), 0);
});

test('fast realpath matches fs.realpathSync, including links and errors', (t) => {
  const dir = temp(t);
  const root = path.join(dir, 'node_modules');
  fs.mkdirSync(path.join(root, 'pkg/lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'elsewhere'));
  fs.writeFileSync(path.join(root, 'pkg/lib/index.js'), '');
  fs.writeFileSync(path.join(dir, 'elsewhere/file.js'), '');
  fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(root, 'linked'), 'junction');
  let calls = 0;
  const lstatSync = (file) => { calls += 1; return fs.lstatSync(file); };
  const fast = createFastRealpath(fs.realpathSync, { root, lstatSync });
  for (const file of [root, path.join(root, 'pkg'), path.join(root, 'pkg/lib/index.js'), path.join(root, 'linked'),
    path.join(root, 'linked/file.js'), path.join(dir, 'elsewhere/file.js')]) {
    assert.equal(fast(file), fs.realpathSync(file));
    assert.equal(fast(file, {}), fs.realpathSync(file));
    assert.equal(fast(file, 'utf8'), fs.realpathSync(file, 'utf8'));
    assert.equal(fast(file, 'utf-8'), fs.realpathSync(file, 'utf-8'));
    assert.equal(fast(file, { encoding: 'utf-8' }), fs.realpathSync(file, { encoding: 'utf-8' }));
  }
  assert.throws(() => fast(path.join(root, 'pkg/none.js')), { code: 'ENOENT' });
  assert.ok(Buffer.isBuffer(fast(path.join(root, 'pkg'), 'buffer')));
  assert.equal(typeof fast.native, 'function');
  calls = 0;
  fast(path.join(root, 'pkg/lib/index.js'));
  fast(path.join(root, 'pkg/lib/index.js'), 'utf8');
  fast(path.join(root, 'pkg/lib/index.js'), { encoding: 'utf-8' });
  assert.equal(calls, 3);
});
