import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assembleRelease } from '../scripts/desktop/assemble-release.mjs';
import { applySignedWindowsInstaller } from '../scripts/desktop/apply-signed-win.mjs';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

async function seedTarget(root, target, files, extra = {}) {
  const dir = path.join(root, `gm-desktop-${target}`, `ci-${target}`);
  await fs.mkdir(dir, { recursive: true });
  const artifacts = [];
  for (const [name, content] of Object.entries(files)) {
    const bytes = Buffer.from(content.repeat(200));
    await fs.writeFile(path.join(dir, name), bytes);
    artifacts.push({ file: name, bytes: bytes.length, sha256: sha(bytes) });
  }
  await fs.writeFile(path.join(dir, 'build.json'), JSON.stringify({
    schema: 1,
    id: `ci-${target}`,
    target,
    upstreamCommit: '9'.repeat(40),
    status: 'UNSIGNED_PREVIEW_PACKAGED',
    artifacts,
    ...extra,
  }, null, 2));
  return dir;
}

test('assembleRelease verifies hashes and emits canonical Alpha installers, SHA256SUMS.txt, manifest, and notes', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-rel-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const inputDir = path.join(root, 'in');
  const outputDir = path.join(root, 'out');

  await seedTarget(inputDir, 'win-x64', { 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe': 'WIN_NSIS_' });
  await seedTarget(inputDir, 'mac-arm64', { 'ghostmetal-preview-0.2.2-rc.5-mac-arm64-unsigned.dmg': 'MAC_ARM_' });
  await seedTarget(inputDir, 'mac-x64', { 'ghostmetal-preview-0.2.2-rc.5-mac-x64-unsigned.dmg': 'MAC_X64_' });
  await seedTarget(inputDir, 'linux-x64', {
    'ghostmetal-preview-0.2.2-rc.5-linux-x86_64-unsigned.AppImage': 'LNX_APPIMAGE_',
    'ghostmetal-preview-0.2.2-rc.5-linux-amd64-unsigned.deb': 'LNX_DEB_',
  });

  const res = await assembleRelease({
    inputDir,
    outputDir,
    tag: 'v0.2.2-alpha.1',
    repository: 'Ghostmetal-AI/ghostmetal-harness',
    commit: '74480fc',
    requireTargets: ['win-x64', 'mac-arm64', 'mac-x64', 'linux-x64'],
  });

  assert.equal(res.status, 'RELEASE_ASSEMBLED');
  assert.equal(res.assetCount, 5);
  assert.deepEqual(res.targets, ['linux-x64', 'mac-arm64', 'mac-x64', 'win-x64']);

  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.channel, 'alpha');
  assert.equal(manifest.signed, false);
  assert.equal(manifest.windowsSigned, false);
  assert.equal(manifest.downloads['win-x64'].file, 'GhostMetal-Alpha-win-x64-setup.exe');
  assert.equal(manifest.downloads['win-x64'].signed, false);
  assert.equal(manifest.downloads['mac-arm64'].file, 'GhostMetal-Alpha-mac-arm64.dmg');
  assert.equal(manifest.downloads['mac-x64'].file, 'GhostMetal-Alpha-mac-x64.dmg');
  assert.equal(manifest.downloads['linux-x64-appimage'].file, 'GhostMetal-Alpha-linux-x64.AppImage');
  assert.equal(manifest.downloads['linux-x64-deb'].file, 'GhostMetal-Alpha-linux-amd64.deb');

  const sums = await fs.readFile(path.join(outputDir, 'SHA256SUMS.txt'), 'utf8');
  assert.equal(sums.trim().split('\n').length, 5);
  assert.match(sums, /GhostMetal-Alpha-win-x64-setup\.exe/);

  const notes = await fs.readFile(path.join(outputDir, 'RELEASE_NOTES.md'), 'utf8');
  assert.match(notes, /GhostMetal Desktop v0\.2\.2-alpha\.1 \(Alpha\)/);
  assert.match(notes, /Sign in with browser/);
  assert.match(notes, /xattr -cr/);
  assert.match(notes, /gh attestation verify/);
});

test('applySignedWindowsInstaller verifies signature, updates build.json, and assembleRelease emits SignPath attribution', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-signpath-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const inputDir = path.join(root, 'in');
  const signedDir = path.join(root, 'signed');
  const outputDir = path.join(root, 'out');

  const winDir = await seedTarget(inputDir, 'win-x64', { 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe': 'WIN_UNSIGNED_' });
  await seedTarget(inputDir, 'mac-arm64', { 'ghostmetal-preview-0.2.2-rc.5-mac-arm64-unsigned.dmg': 'MAC_ARM_' });
  await fs.mkdir(path.join(signedDir, 'nested'), { recursive: true });
  const signedBytes = Buffer.from('WIN_SIGNPATH_SIGNED_'.repeat(200));
  await fs.writeFile(path.join(signedDir, 'nested', 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe'), signedBytes);

  // Invalid signature must fail closed before mutating build.json
  await assert.rejects(
    applySignedWindowsInstaller({
      receiptDir: winDir,
      signedDir,
      verifySignature: () => ({ status: 'NotSigned', subject: '' }),
    }),
    /AUTHENTICODE_SIGNATURE_INVALID:NotSigned/
  );

  // Valid signature updates artifact bytes, SHA-256, and receipt status
  const applied = await applySignedWindowsInstaller({
    receiptDir: winDir,
    signedDir,
    signingRequestId: 'sp-req-123',
    verifySignature: () => ({ status: 'Valid', subject: 'CN=SignPath Foundation' }),
  });
  assert.equal(applied.status, 'SIGNED_WIN_INSTALLER_APPLIED');
  assert.equal(applied.sha256, sha(signedBytes));

  const res = await assembleRelease({
    inputDir,
    outputDir,
    tag: 'v0.2.2-alpha.2',
    requireTargets: ['win-x64', 'mac-arm64'],
  });
  assert.equal(res.manifest.windowsSigned, true);
  assert.equal(res.manifest.windowsSigningProvider, 'SignPath Foundation');
  assert.equal(res.manifest.signed, false);
  assert.equal(res.manifest.downloads['win-x64'].signed, true);
  assert.equal(res.manifest.downloads['win-x64'].sha256, sha(signedBytes));
  assert.equal(res.manifest.downloads['mac-arm64'].signed, false);

  const notes = await fs.readFile(path.join(outputDir, 'RELEASE_NOTES.md'), 'utf8');
  assert.match(notes, /Free code signing provided by \[SignPath\.io\]/);
  assert.match(notes, /certificate by \[SignPath Foundation\]/);
  assert.doesNotMatch(notes, /SmartScreen warns/);
});

test('assembleRelease fails closed on tampered artifact bytes or missing required target', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-rel-fail-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const inputDir = path.join(root, 'in');
  const outputDir = path.join(root, 'out');

  const dir = await seedTarget(inputDir, 'win-x64', { 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe': 'WIN_NSIS_' });

  await assert.rejects(
    assembleRelease({ inputDir, outputDir, tag: 'v0.2.2-alpha.1', requireTargets: ['win-x64', 'mac-arm64'] }),
    /MISSING_REQUIRED_TARGET:mac-arm64/
  );

  await fs.appendFile(path.join(dir, 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe'), 'TAMPER');
  await assert.rejects(
    assembleRelease({ inputDir, outputDir, tag: 'v0.2.2-alpha.1', requireTargets: ['win-x64'] }),
    /ARTIFACT_HASH_MISMATCH/
  );
});

test('assembleRelease merges prior tag manifest when backfilling a late target without overwriting existing targets', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-rel-merge-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const firstIn = path.join(root, 'in-1');
  const firstOut = path.join(root, 'out-1');
  await seedTarget(firstIn, 'win-x64', { 'ghostmetal-preview-0.2.2-rc.5-win-x64-unsigned.exe': 'WIN_V1_' });
  await seedTarget(firstIn, 'linux-x64', { 'ghostmetal-preview-0.2.2-rc.5-linux-x64.AppImage': 'LIN_V1_' });
  await assembleRelease({ inputDir: firstIn, outputDir: firstOut, tag: 'v0.2.2-alpha.3', requireTargets: ['win-x64', 'linux-x64'] });

  const backfillIn = path.join(root, 'in-2');
  const backfillOut = path.join(root, 'out-2');
  await seedTarget(backfillIn, 'mac-arm64', { 'ghostmetal-preview-0.2.2-rc.5-mac-arm64.dmg': 'MAC_ARM_' });
  const merged = await assembleRelease({
    inputDir: backfillIn,
    outputDir: backfillOut,
    tag: 'v0.2.2-alpha.3',
    requireTargets: ['mac-arm64'],
    mergeManifest: path.join(firstOut, 'release-manifest.json'),
  });

  assert.equal(merged.assetCount, 3);
  assert.ok(merged.manifest.downloads['win-x64']);
  assert.ok(merged.manifest.downloads['linux-x64-appimage']);
  assert.ok(merged.manifest.downloads['mac-arm64']);
  const sums = await fs.readFile(path.join(backfillOut, 'SHA256SUMS.txt'), 'utf8');
  assert.match(sums, /GhostMetal-Alpha-win-x64-setup\.exe/);
  assert.match(sums, /GhostMetal-Alpha-linux-x64\.AppImage/);
  assert.match(sums, /GhostMetal-Alpha-mac-arm64\.dmg/);
  // Only the newly built binary is staged for upload; prior binaries stay on the existing GitHub Release
  const outFiles = await fs.readdir(backfillOut);
  assert.ok(outFiles.includes('GhostMetal-Alpha-mac-arm64.dmg'));
  assert.ok(!outFiles.includes('GhostMetal-Alpha-win-x64-setup.exe'));

  await assert.rejects(
    assembleRelease({
      inputDir: backfillIn,
      outputDir: path.join(root, 'out-3'),
      tag: 'v0.2.2-alpha.9',
      requireTargets: ['mac-arm64'],
      mergeManifest: path.join(firstOut, 'release-manifest.json'),
    }),
    /MERGE_MANIFEST_IDENTITY_MISMATCH/
  );
});
