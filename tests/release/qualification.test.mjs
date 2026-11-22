import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { qualify, requiredChecks } from '../../packaging/qualification.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const upstreamCommit = 'b'.repeat(40);
const target = { id: 'synthetic-target', platform: process.platform, arch: process.arch, format: '.fixture' };
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-release-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const artifact = Buffer.from('TEST FIXTURE ONLY - NOT A DESKTOP BUILD');
  await fs.writeFile(path.join(directory, 'test.fixture'), artifact);
  const receipt = { schema: 1, target: target.id, upstreamCommit, buildId: 'synthetic-unit-test',
    status: 'completed', distribution: 'unsigned-preview', artifact: { path: 'test.fixture', sha256: hash(artifact) }, checks: [] };
  for (const check of requiredChecks) {
    const evidence = { schema: 1, executed: true, status: 'passed', check, target: target.id, buildId: receipt.buildId,
      artifactSha256: receipt.artifact.sha256, assertions: [{ name: 'synthetic assertion', passed: true }],
      historyPreserved: true, attachmentsPreserved: true, newCompactions: 0, earlyCompactionEnabled: false };
    const bytes = JSON.stringify(evidence);
    await fs.writeFile(path.join(directory, `${check}.json`), bytes);
    receipt.checks.push({ name: check, status: 'passed', evidence: { path: `${check}.json`, sha256: hash(bytes) } });
  }
  return { directory, receipt, target, upstreamCommit };
}

test('unsigned evidence verifier does not claim publication or signed release', async t => {
  const result = await qualify(await fixture(t));
  assert.equal(result.status, 'UNSIGNED_PREVIEW_EVIDENCE_VERIFIED');
  assert.equal(result.published, false);
});
test('an unchanged target name cannot hide running on the wrong architecture', async t => {
  const args = await fixture(t);
  await assert.rejects(qualify({ ...args, arch: 'wrong-arch' }), /NATIVE_TARGET_MISMATCH/);
});
test('green component tests alone cannot qualify a desktop build', async t => {
  const args = await fixture(t); args.receipt.checks = args.receipt.checks.slice(0, 1);
  await assert.rejects(qualify(args), /REQUIRED_CHECK_NOT_PASSED/);
});
test('changed artifact cannot reuse earlier successful receipts', async t => {
  const args = await fixture(t);
  await fs.writeFile(path.join(args.directory, 'test.fixture'), 'changed');
  await assert.rejects(qualify(args), /HASH_MISMATCH/);
});
test('receipt bound to a different build is refused even if its file hash is correct', async t => {
  const args = await fixture(t), item = args.receipt.checks[0];
  const file = path.join(args.directory, item.evidence.path);
  const evidence = JSON.parse(await fs.readFile(file, 'utf8')); evidence.buildId = 'another-build';
  const bytes = JSON.stringify(evidence); await fs.writeFile(file, bytes); item.evidence.sha256 = hash(bytes);
  await assert.rejects(qualify(args), /INVALID_NATIVE_EVIDENCE/);
});
test('history preservation evidence must explicitly prove no new or early compaction', async t => {
  const args = await fixture(t), item = args.receipt.checks.find(c => c.name === 'long-chat-restart-preservation');
  const file = path.join(args.directory, item.evidence.path);
  const evidence = JSON.parse(await fs.readFile(file, 'utf8')); evidence.newCompactions = 1;
  const bytes = JSON.stringify(evidence); await fs.writeFile(file, bytes); item.evidence.sha256 = hash(bytes);
  await assert.rejects(qualify(args), /PRESERVATION_NOT_PROVEN/);
});
test('public release cannot be inferred from unsigned preview evidence', async t => {
  const args = await fixture(t); args.receipt.distribution = 'public-release';
  await assert.rejects(qualify(args), /distribution-signature/);
});
test('evidence references cannot read paths outside the qualification directory', async t => {
  const args = await fixture(t); args.receipt.checks[0].evidence.path = '../outside.json';
  await assert.rejects(qualify(args), /EVIDENCE_OUTSIDE_ROOT/);
});
test('duplicate names cannot satisfy separate required checks', async t => {
  const args = await fixture(t); args.receipt.checks.push(args.receipt.checks[0]);
  await assert.rejects(qualify(args), /DUPLICATE_CHECKS/);
});
