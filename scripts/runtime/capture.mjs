import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makePatch, sha256, relativePath, verifyPlainFile } from './overlay.mjs';
import { inspectSource } from '../source-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sourceReason = {
  '@earendil-works/pi-ai': 'Preserve transport cause details and replay semantics.',
  '@deepseek-ai/dsh-token-meter': 'Preserve observed token/cache usage accounting.',
  '@deepseek-ai/dsh-llm-pi-ai': 'Preserve image/history context and stable replay; reject over-budget requests without silently dropping images.',
  '@deepseek-ai/dsh-agent-loop': 'Recover interrupted inputs and retain accepted user messages across turn recovery.',
  '@deepseek-ai/dsh-api-session-controller': 'Retain ingress request identity and avoid lost/duplicate user inputs.',
  '@deepseek-ai/dsh-client-ui-chat': 'Render partial responses and standalone status replies.',
  '@deepseek-ai/dsh-client-ui-conversation': 'Retain drafts and quoted text across UI lifecycle.',
  '@deepseek-ai/dsh-tool-fs': 'Resolve attached artifact reads in the active session.',
  '@deepseek-ai/dsh-llm': 'Preserve request/response metadata and transport failure evidence.',
  '@deepseek-ai/dsh-llm-retry': 'Never automatically repeat a request with an uncertain paid outcome.',
  '@deepseek-ai/dsh-pwsh-local': 'Preserve tested local PowerShell invocation behavior.',
  '@deepseek-ai/dsh-client-ui-layout': 'GhostMetal product title.',
  'openai': 'Keep exact SDK baseline; upstream already preserves transport causes.',
};

async function responseBytes(url, max = 67108864) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'registry.npmjs.org' || parsed.username || parsed.password) throw new Error('UNEXPECTED_NPM_ORIGIN');
  const response = await fetch(url, { signal: AbortSignal.timeout(90000), redirect: 'error' });
  if (!response.ok || !response.body) throw new Error(`NPM_HTTP_${response.status}`);
  let length = 0; const chunks = [];
  for await (const chunk of response.body) { length += chunk.length; if (length > max) throw new Error('NPM_ARCHIVE_TOO_LARGE'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

export async function capture(install) {
  const guardBytes = await fs.readFile(path.join(install, 'patch-protection/manifest.json'));
  const guard = JSON.parse(guardBytes), groups = new Map();
  for (const file of guard.files) {
    if (!file.path.startsWith('runtime/node_modules/')) continue;
    const parts = file.path.slice('runtime/node_modules/'.length).split('/');
    const name = parts[0].startsWith('@') ? parts.splice(0, 2).join('/') : parts.shift();
    if (!(name in sourceReason)) throw new Error(`UNREVIEWED_PACKAGE: ${name}`);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push({ path: parts.join('/'), guardedSha256: file.sha256 });
  }
  const output = path.join(ROOT, 'patches/runtime');
  await fs.mkdir(output, { recursive: true });
  const packages = [];
  for (const [name, files] of groups) {
    const installedRoot = relativePath(install, `runtime/node_modules/${name}`);
    const pkg = JSON.parse(await fs.readFile(await verifyPlainFile(installedRoot, 'package.json'), 'utf8'));
    const metadata = JSON.parse(await responseBytes(`https://registry.npmjs.org/${encodeURIComponent(name)}/${pkg.version}`, 2097152));
    if (metadata.name !== name || metadata.version !== pkg.version || !/^sha512-[A-Za-z0-9+/]+=*$/.test(metadata.dist?.integrity ?? '')) throw new Error('INVALID_NPM_METADATA');
    const slug = name.replace('@', '').replaceAll('/', '--') + '@' + pkg.version;
    const cache = path.join(ROOT, '.build/runtime-source', slug); await fs.mkdir(cache, { recursive: true });
    const tarball = await responseBytes(metadata.dist.tarball);
    if ('sha512-' + createHash('sha512').update(tarball).digest('base64') !== metadata.dist.integrity) throw new Error('NPM_INTEGRITY_MISMATCH');
    const archive = path.join(cache, 'package.tgz'); await fs.writeFile(archive, tarball);
    const listing = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', windowsHide: true, maxBuffer: 16777216 });
    if (listing.status !== 0) throw new Error('NPM_TAR_LIST_FAILED');
    const names = listing.stdout.split(/\r?\n/).filter(Boolean);
    const notices = names.filter(s => /^package\/(?:LICENSE|LICENCE|COPYING|NOTICE)(?:\.[A-Za-z0-9_-]+)?$/i.test(s));
    const wanted = ['package/package.json', ...files.map(f => 'package/' + f.path).filter(member => names.includes(member)), ...notices];
    for (const member of wanted) { relativePath(cache, member); if (!names.includes(member)) throw new Error('NPM_SOURCE_MEMBER_MISSING'); }
    const extracted = spawnSync('tar', ['-xzf', archive, '-C', cache, '--', ...wanted], { encoding: 'utf8', windowsHide: true, maxBuffer: 1048576 });
    if (extracted.status !== 0) throw new Error('NPM_SOURCE_EXTRACTION_FAILED');
    const baselineRoot = path.join(cache, 'package');
    const baselinePkg = JSON.parse(await fs.readFile(await verifyPlainFile(baselineRoot, 'package.json'), 'utf8'));
    if (baselinePkg.name !== name || baselinePkg.version !== pkg.version) throw new Error('NPM_PACKAGE_IDENTITY_MISMATCH');
    const captured = [];
    for (const entry of files) {
      const baselineExists = names.includes('package/' + entry.path);
      const before = baselineExists ? await fs.readFile(await verifyPlainFile(baselineRoot, entry.path)) : Buffer.alloc(0);
      const after = await fs.readFile(await verifyPlainFile(installedRoot, entry.path));
      if (sha256(after) !== entry.guardedSha256) throw new Error(`INSTALLED_GUARD_MISMATCH: ${name}/${entry.path}`);
      const patch = makePatch(before, after);
      if (!baselineExists) patch.beforeSha256 = null;
      // Do not export a machine-specific path or a credential into the public patch source.
      const serial = JSON.stringify(patch, null, 2) + '\n';
      if (inspectSource(`patches/runtime/${slug}/${entry.path}.json`, serial).length) throw new Error('SOURCE_POLICY_REJECTED_PATCH');
      if (/(?:[A-Za-z]:[\\/]+Users[\\/]|gm1_[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{24,})/i.test(serial)) throw new Error('PRIVATE_DATA_IN_PATCH');
      const record = { path: entry.path, beforeSha256: patch.beforeSha256, afterSha256: patch.afterSha256, guardVerified: true };
      if (patch.edits.length) {
        const patchPath = `runtime/${slug}/${entry.path.replaceAll('/', '__')}.patch.json`;
        const destination = relativePath(path.join(ROOT, 'patches'), patchPath);
        await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.writeFile(destination, serial);
        Object.assign(record, { patch: patchPath, patchSha256: sha256(Buffer.from(serial)) });
      }
      captured.push(record);
    }
    const licenses = [];
    for (const notice of notices) {
      const filename = notice.slice('package/'.length), bytes = await fs.readFile(await verifyPlainFile(baselineRoot, filename));
      const target = `runtime/${slug}/${filename}`; const dest = relativePath(path.join(ROOT, 'patches'), target);
      await fs.mkdir(path.dirname(dest), { recursive: true }); await fs.writeFile(dest, bytes);
      licenses.push({ path: target, sha256: sha256(bytes) });
    }
    if (!licenses.length) {
      const url = name === '@earendil-works/pi-ai'
        ? 'https://raw.githubusercontent.com/earendil-works/pi/71023aec1546d6d677a65669c5665c0927ce0dd0/LICENSE'
        : name.startsWith('@deepseek-ai/')
          ? 'https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/9c2670d3bce5275e0d1610272958121af87787bb/LICENSE' : null;
      if (!url || metadata.license !== 'MIT') throw new Error(`LICENSE_MISSING: ${name}`);
      const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error' });
      if (!response.ok) throw new Error('SOURCE_LICENSE_UNAVAILABLE');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 32768 || !bytes.toString('utf8').startsWith('MIT License')) throw new Error('UNEXPECTED_SOURCE_LICENSE');
      const target = `runtime/${slug}/LICENSE.upstream`; const destination = relativePath(path.join(ROOT, 'patches'), target);
      await fs.mkdir(path.dirname(destination), { recursive: true }); await fs.writeFile(destination, bytes);
      licenses.push({ path: target, sha256: sha256(bytes), sourceUrl: url, origin: 'pinned-source-license-not-present-in-npm-tarball' });
    }
    packages.push({ name, version: pkg.version, license: metadata.license ?? baselinePkg.license,
      tarball: metadata.dist.tarball, integrity: metadata.dist.integrity, tarballSha256: sha256(tarball),
      reason: sourceReason[name], review: 'CAPTURED_FOR_COMPATIBILITY_REVIEW', licenses, files: captured });
  }
  const manifest = { schema: 1, base: '@deepseek-ai/dsh@0.2.2-rc.5', origin: 'guard-verified-local-runtime',
    guardManifestSha256: sha256(guardBytes), guardRuntimePaths: guard.files.filter(f => f.path.startsWith('runtime/node_modules/')).map(f => f.path).sort(), sourceParity: 'UNVERIFIED',
    description: 'Exact public npm preimages and existing installed JS postimages. Capturing preserves prior changes; it does not independently requalify their behavior or port them to TypeScript source.', packages };
  await fs.writeFile(path.join(ROOT, 'patches/runtime-overlay.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { packages: packages.length, files: packages.reduce((n, p) => n + p.files.length, 0),
    changed: packages.reduce((n, p) => n + p.files.filter(f => f.patch).length, 0) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/runtime/capture.mjs <installed-root>');
    console.log(JSON.stringify(await capture(path.resolve(process.argv[2])), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
