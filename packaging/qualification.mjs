import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const requiredChecks = Object.freeze([
  'component-tests', 'dependency-audit', 'package-integrity', 'fresh-profile-launch', 'credential-store', 'gm-key-login',
  'coding-task', 'image-generation', 'image-editing', 'cancel-and-retry',
  'long-chat-restart-preservation', 'update-rollback-preservation',
]);

async function verifiedFile(root, reference) {
  if (!reference || typeof reference.path !== 'string' || !/^[a-f0-9]{64}$/.test(reference.sha256 ?? '')) throw new Error('INVALID_EVIDENCE_REFERENCE');
  const filename = path.resolve(root, reference.path);
  const relative = path.relative(root, filename);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) throw new Error('EVIDENCE_OUTSIDE_ROOT');
  const real = await fs.realpath(filename), realRoot = await fs.realpath(root), realRelative = path.relative(realRoot, real);
  if (!realRelative || realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) throw new Error('EVIDENCE_LINK_OUTSIDE_ROOT');
  const stat = await fs.stat(filename);
  if (!stat.isFile() || stat.size === 0) throw new Error('EMPTY_OR_INVALID_EVIDENCE');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  if (hash.digest('hex') !== reference.sha256) throw new Error('EVIDENCE_HASH_MISMATCH');
  return filename;
}

export async function qualify({ receipt, directory, target, upstreamCommit, platform = process.platform, arch = process.arch }) {
  if (!target || target.platform !== platform || target.arch !== arch) throw new Error('NATIVE_TARGET_MISMATCH');
  if (receipt?.schema !== 1 || receipt.target !== target.id || receipt.upstreamCommit !== upstreamCommit
    || typeof receipt.buildId !== 'string' || !receipt.buildId.trim() || receipt.status !== 'completed') throw new Error('INVALID_BUILD_RECEIPT');
  if (!['unsigned-preview', 'public-release'].includes(receipt.distribution)) throw new Error('INVALID_DISTRIBUTION_MODE');
  if (receipt.carrier !== undefined && !['electron', 'tauri-v2'].includes(receipt.carrier)) throw new Error('INVALID_CARRIER');
  if (receipt.retiredElectronGates !== undefined) {
    if (receipt.carrier !== 'tauri-v2' || !receipt.retiredElectronGates || typeof receipt.retiredElectronGates !== 'object' || Array.isArray(receipt.retiredElectronGates)) {
      throw new Error('INVALID_RETIRED_ELECTRON_GATES');
    }
    const entries = Object.entries(receipt.retiredElectronGates);
    if (entries.length === 0 || entries.some(([name, state]) => typeof name !== 'string' || !name.trim() || state !== 'retired_in_tauri_v2')) {
      throw new Error('INVALID_RETIRED_ELECTRON_GATES');
    }
  }
  const root = path.resolve(directory);
  const artifact = await verifiedFile(root, receipt.artifact);
  if (!artifact.endsWith(target.format)) throw new Error('WRONG_ARTIFACT_FORMAT');
  const checks = [...requiredChecks];
  if (receipt.distribution === 'public-release') {
    checks.push('distribution-signature');
    if (target.platform === 'darwin') checks.push('macos-notarization');
  }
  if (!Array.isArray(receipt.checks) || new Set(receipt.checks.map(c => c.name)).size !== receipt.checks.length) throw new Error('INVALID_OR_DUPLICATE_CHECKS');
  for (const name of checks) {
    const record = receipt.checks.find(item => item.name === name);
    if (!record || record.status !== 'passed') throw new Error(`REQUIRED_CHECK_NOT_PASSED: ${name}`);
    const evidence = JSON.parse(await fs.readFile(await verifiedFile(root, record.evidence), 'utf8'));
    if (evidence.schema !== 1 || evidence.executed !== true || evidence.status !== 'passed'
      || evidence.check !== name || evidence.target !== target.id || evidence.buildId !== receipt.buildId
      || evidence.artifactSha256 !== receipt.artifact.sha256 || !Array.isArray(evidence.assertions)
      || evidence.assertions.length === 0 || evidence.assertions.some(a => a.passed !== true || typeof a.name !== 'string' || !a.name.trim())) {
      throw new Error(`INVALID_NATIVE_EVIDENCE: ${name}`);
    }
    if (name.includes('preservation') && (evidence.historyPreserved !== true || evidence.attachmentsPreserved !== true
      || evidence.newCompactions !== 0 || evidence.earlyCompactionEnabled !== false)) throw new Error(`PRESERVATION_NOT_PROVEN: ${name}`);
  }
  return { schema: 1, status: receipt.distribution === 'public-release' ? 'RELEASE_EVIDENCE_VERIFIED' : 'UNSIGNED_PREVIEW_EVIDENCE_VERIFIED',
    target: target.id, buildId: receipt.buildId, ...(receipt.carrier !== undefined ? { carrier: receipt.carrier } : {}),
    checks: checks.length, artifactSha256: receipt.artifact.sha256,
    published: false, note: 'Checks artifact/evidence identity from a trusted native runner; does not independently perform the recorded tests or establish receipt authorship.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node packaging/qualification.mjs <native-receipt.json>');
    const filename = path.resolve(process.argv[2]);
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const receipt = JSON.parse(await fs.readFile(filename, 'utf8'));
    const policy = JSON.parse(await fs.readFile(path.join(root, 'packaging/targets.json'), 'utf8'));
    const lock = JSON.parse(await fs.readFile(path.join(root, 'upstream.lock.json'), 'utf8'));
    const target = policy.targets.find(item => item.id === receipt.target);
    console.log(JSON.stringify(await qualify({ receipt, directory: path.dirname(filename), target, upstreamCommit: lock.commit }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
