import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fetchUpstream, validateLock } from '../../scripts/upstream/fetch.mjs';

const content = Buffer.from('synthetic source archive fixture, never executable');
const commit = 'a'.repeat(40);
const lock = { schema: 1, repository: 'https://github.com/deepseek-ai/deepseek-harness', commit,
  archive: { url: `https://codeload.github.com/deepseek-ai/deepseek-harness/tar.gz/${commit}`,
    sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length, maxBytes: content.length + 8 },
  installedBaseline: { sourceParity: 'UNVERIFIED' } };

async function directory(t) {
  const result = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-upstream-test-'));
  t.after(() => fs.rm(result, { recursive: true, force: true }));
  return result;
}

test('source receipt requires full bytes and hash; offline recheck performs no fetch', async t => {
  const dir = await directory(t);
  const first = await fetchUpstream({ lock, directory: dir, fetchImpl: async () => new Response(content) });
  assert.equal(first.status, 'SOURCE_ARCHIVE_VERIFIED');
  assert.equal(first.sourceParity, 'UNVERIFIED');
  assert.equal(first.releaseQualified, false);
  const second = await fetchUpstream({ lock, directory: dir, verifyOnly: true, fetchImpl: () => assert.fail('network') });
  assert.equal(second.cached, true);
  assert.equal(second.sha256, lock.archive.sha256);
});

test('truncated transport cannot promote a partial source archive', async t => {
  const dir = await directory(t);
  await assert.rejects(fetchUpstream({ lock, directory: dir, fetchImpl: async () => new Response(content.subarray(0, 4)) }), /SIZE_MISMATCH/);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('same-length wrong bytes fail checksum and leave no cache', async t => {
  const dir = await directory(t);
  await assert.rejects(fetchUpstream({ lock, directory: dir, fetchImpl: async () => new Response(Buffer.alloc(content.length)) }), /HASH_MISMATCH/);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('interrupted stream cannot become a successful source receipt', async t => {
  const dir = await directory(t);
  const body = new ReadableStream({ start(controller) { controller.enqueue(content.subarray(0, 8)); controller.error(new Error('synthetic reset')); } });
  await assert.rejects(fetchUpstream({ lock, directory: dir, fetchImpl: async () => new Response(body) }), /synthetic reset/);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('oversized source is refused before cache promotion', async t => {
  const dir = await directory(t);
  await assert.rejects(fetchUpstream({ lock, directory: dir, fetchImpl: async () => new Response(Buffer.alloc(lock.archive.maxBytes + 1)) }), /TOO_LARGE/);
  assert.deepEqual(await fs.readdir(dir), []);
});

test('unfamiliar existing cache is retained and never silently replaced', async t => {
  const dir = await directory(t);
  const file = path.join(dir, `deepseek-harness-${commit}.tar.gz`);
  await fs.writeFile(file, 'do not replace');
  await assert.rejects(fetchUpstream({ lock, directory: dir, fetchImpl: () => assert.fail('network') }), /SIZE_MISMATCH/);
  assert.equal(await fs.readFile(file, 'utf8'), 'do not replace');
});

test('untrusted download origin and unbounded archive sizes are rejected', () => {
  assert.throws(() => validateLock({ ...lock, archive: { ...lock.archive, url: 'https://example.invalid/archive' } }), /ORIGIN/);
  assert.throws(() => validateLock({ ...lock, archive: { ...lock.archive, maxBytes: 1024 ** 4 } }), /LOCK/);
});

test('verify-only never creates a cache or performs a network call', async t => {
  const dir = await directory(t), missing = path.join(dir, 'missing');
  await assert.rejects(fetchUpstream({ lock, directory: missing, verifyOnly: true, fetchImpl: () => assert.fail('network') }), /MISSING/);
  assert.deepEqual(await fs.readdir(dir), []);
});
