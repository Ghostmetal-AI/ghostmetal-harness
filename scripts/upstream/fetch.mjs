import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function validateLock(lock) {
  if (lock?.schema !== 1 || !/^[a-f0-9]{40}$/.test(lock.commit ?? '')) throw new Error('INVALID_UPSTREAM_LOCK');
  const a = lock.archive;
  if (!a || !/^[a-f0-9]{64}$/.test(a.sha256 ?? '') || !Number.isSafeInteger(a.bytes) || a.bytes <= 0
    || !Number.isSafeInteger(a.maxBytes) || a.maxBytes < a.bytes || a.maxBytes > 268435456) throw new Error('INVALID_ARCHIVE_LOCK');
  if (lock.repository !== 'https://github.com/deepseek-ai/deepseek-harness'
    || a.url !== `https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/${lock.commit}`) throw new Error('UNEXPECTED_UPSTREAM_ORIGIN');
  return lock;
}

export async function verifyArchive(filename, lock) {
  validateLock(lock);
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== lock.archive.bytes) throw new Error('ARCHIVE_SIZE_MISMATCH');
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(filename)) {
    bytes += chunk.length;
    if (bytes > lock.archive.maxBytes) throw new Error('ARCHIVE_TOO_LARGE');
    hash.update(chunk);
  }
  const sha256 = hash.digest('hex');
  if (bytes !== lock.archive.bytes || sha256 !== lock.archive.sha256) throw new Error('ARCHIVE_HASH_MISMATCH');
  return { bytes, sha256 };
}

export async function fetchUpstream({ lock, directory, fetchImpl = globalThis.fetch, verifyOnly = false, timeoutMs = 120000 }) {
  validateLock(lock);
  const root = path.resolve(directory);
  const filename = path.join(root, `deepseek-harness-${lock.commit}.tar.gz`);
  let cached = true;
  try { await fs.lstat(filename); }
  catch (error) { if (error.code !== 'ENOENT') throw error; cached = false; }
  if (!cached) {
    if (verifyOnly) throw new Error('UPSTREAM_ARCHIVE_MISSING');
    await fs.mkdir(root, { recursive: true });
    const temporary = `${filename}.${randomUUID()}.partial`;
    let output;
    try {
      const response = await fetchImpl(lock.archive.url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`UPSTREAM_DOWNLOAD_HTTP_${response.status}`);
      }
      const declared = response.headers.get('content-length');
      if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > lock.archive.maxBytes)) {
        await response.body.cancel();
        throw new Error('ARCHIVE_TOO_LARGE');
      }
      output = await fs.open(temporary, 'wx', 0o600);
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const value of response.body) {
        const chunk = Buffer.from(value);
        bytes += chunk.length;
        if (bytes > lock.archive.maxBytes) throw new Error('ARCHIVE_TOO_LARGE');
        hash.update(chunk);
        let offset = 0;
        while (offset < chunk.length) {
          const result = await output.write(chunk, offset, chunk.length - offset);
          if (result.bytesWritten === 0) throw new Error('INCOMPLETE_ARCHIVE_WRITE');
          offset += result.bytesWritten;
        }
      }
      if (bytes !== lock.archive.bytes) throw new Error('ARCHIVE_SIZE_MISMATCH');
      if (hash.digest('hex') !== lock.archive.sha256) throw new Error('ARCHIVE_HASH_MISMATCH');
      await output.sync();
      await output.close(); output = undefined;
      // Atomic create without replacing a concurrent or unfamiliar cached archive.
      try { await fs.link(temporary, filename); }
      catch (error) { if (error.code !== 'EEXIST') throw error; await verifyArchive(filename, lock); }
    } finally {
      await output?.close();
      await fs.rm(temporary, { force: true });
    }
  }
  const checked = await verifyArchive(filename, lock);
  return { schema: 1, status: 'SOURCE_ARCHIVE_VERIFIED', commit: lock.commit, archive: filename,
    ...checked, cached, sourceParity: lock.installedBaseline?.sourceParity ?? 'UNVERIFIED',
    built: false, installed: false, releaseQualified: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const args = process.argv.slice(2);
    if (args.some(arg => arg !== '--verify-only')) throw new Error('Usage: node scripts/upstream/fetch.mjs [--verify-only]');
    const lock = JSON.parse(await fs.readFile(path.join(root, 'upstream.lock.json'), 'utf8'));
    console.log(JSON.stringify(await fetchUpstream({ lock, directory: path.join(root, '.build/upstream'), verifyOnly: args.includes('--verify-only') }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
