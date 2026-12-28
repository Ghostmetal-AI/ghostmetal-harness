import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ensurePythonArchive,
  pythonDownloadUrl,
  resolvePythonTarget,
  stageBundledPython,
} from '../../scripts/tauri/stage-python.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test('packaging/python-runtime.json declares locked CPython 3.12.14 SHA-256 and HTTPS URLs for all 5 targets', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'packaging/python-runtime.json'), 'utf8'));
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.pythonVersion, '3.12.14');
  assert.equal(manifest.pythonRelease, '20260901');
  const expectedTargets = ['win-x64', 'linux-x64', 'linux-arm64', 'mac-arm64', 'mac-x64'];
  assert.deepEqual(Object.keys(manifest.targets).sort(), expectedTargets.sort());
  for (const target of expectedTargets) {
    const spec = manifest.targets[target];
    assert.match(spec.sha256, /^[a-f0-9]{64}$/, `Invalid sha256 for ${target}`);
    assert.ok(spec.pythonTarget && typeof spec.pythonTarget === 'string');
    const url = pythonDownloadUrl(manifest, target);
    assert.match(url, /^https:\/\/github\.com\/astral-sh\/python-build-standalone\/releases\/download\/20260901\//);
    assert.match(url, /cpython-3\.12\.14/);
  }
  assert.equal(resolvePythonTarget('win32', 'x64'), 'win-x64');
  assert.equal(resolvePythonTarget('linux', 'x64'), 'linux-x64');
  assert.equal(resolvePythonTarget('linux', 'arm64'), 'linux-arm64');
  assert.equal(resolvePythonTarget('darwin', 'arm64'), 'mac-arm64');
  assert.equal(resolvePythonTarget('darwin', 'x64'), 'mac-x64');
});

test('stageBundledPython extracts synthetic archive, reuses verified cache, and rejects SHA-256 mismatch', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-py-bundle-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));

  const fakeRoot = path.join(tmp, 'repo');
  const srcTree = path.join(tmp, 'archive-src');
  const relBin = process.platform === 'win32' ? 'python.exe' : 'bin/python3';
  const pyExeSrc = path.join(srcTree, 'python', relBin);
  await fs.mkdir(path.dirname(pyExeSrc), { recursive: true });
  await fs.writeFile(pyExeSrc, 'synthetic-python-binary');
  await fs.writeFile(path.join(srcTree, 'python', 'LICENSE.txt'), 'PSF');

  const tarPath = path.join(tmp, 'fake-python.tar.gz');
  execFileSync('tar', ['-czf', tarPath, '-C', srcTree, 'python'], { windowsHide: true });
  const archiveBytes = await fs.readFile(tarPath);
  const archiveSha = sha256(archiveBytes);

  const cacheDir = path.join(tmp, 'cache');
  await fs.mkdir(cacheDir, { recursive: true });
  await fs.writeFile(path.join(cacheDir, archiveSha), archiveBytes);

  const target = resolvePythonTarget(process.platform, process.arch);
  const manifestPath = path.join(tmp, 'manifest.json');
  const manifest = {
    schema: 1,
    pythonVersion: '3.12.14',
    pythonRelease: '20260901',
    targets: {
      [target]: {
        pythonTarget: 'synthetic-target',
        sha256: archiveSha,
      },
    },
  };
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const outputDir = path.join(tmp, 'staged');
  const staged = await stageBundledPython({
    outputDir,
    platform: process.platform,
    arch: process.arch,
    root: fakeRoot,
    manifestPath,
    cacheDirs: [cacheDir],
    stageWorkers: false,
    fetchImpl: async () => { throw new Error('MUST_NOT_FETCH_WHEN_CACHED'); },
  });
  assert.equal(staged.downloaded, false);
  assert.equal(staged.archiveSha256, archiveSha);
  assert.equal(staged.executableRelPath, `runtime/primary-runtime/dependencies/python/${relBin}`);
  assert.equal(staged.executableSha256, sha256(Buffer.from('synthetic-python-binary')));
  assert.equal(
    await fs.readFile(path.join(outputDir, staged.executableRelPath), 'utf8'),
    'synthetic-python-binary',
  );

  // Mismatched SHA-256 on download must be rejected
  const badManifest = {
    ...manifest,
    targets: {
      [target]: {
        pythonTarget: 'synthetic-target',
        sha256: '0'.repeat(64),
      },
    },
  };
  await assert.rejects(
    ensurePythonArchive({
      target,
      manifest: badManifest,
      root: fakeRoot,
      cacheDirs: [cacheDir],
      fetchImpl: async () => new Response(archiveBytes, { status: 200 }),
    }),
    /PYTHON_ARCHIVE_SHA256_MISMATCH/,
  );
});
