import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LessonStore } from '../lib/lessons.mjs';
import { sha256 } from '../lib/storage.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../operator.mjs', import.meta.url));

test('operator help needs no store; malformed invocation reports a JSON error', async () => {
  const help = await run(process.execPath, [cli, '--help']);
  assert.match(help.stdout, /promote ID VERSION/);
  await assert.rejects(run(process.execPath, [cli, 'status']), error => {
    assert.equal(error.code, 1);
    const payload = JSON.parse(error.stderr);
    assert.equal(payload.code, 'CLI_USAGE');
    return true;
  });
});

test('operator CLI promotes only a checked receipt, revises to candidate, and retires', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-operator-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('gm-operator-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const stateDir = path.join(root, 'state');
  const evidenceRoot = path.join(root, 'evidence');
  const validationRoot = path.join(root, 'validation');
  await fs.mkdir(evidenceRoot); await fs.mkdir(validationRoot);
  await fs.writeFile(path.join(evidenceRoot, 'base.txt'), 'base');
  await fs.writeFile(path.join(evidenceRoot, 'candidate.txt'), 'candidate');
  const store = new LessonStore({ stateDir, evidenceRoot, validationRoot });
  const record = await store.propose({ domain: 'code', roundId: 'test-round', cue: 'CSV conversion', lesson: 'Validate missing cells before numeric conversion.', component: 'csv-validator', evidence: [
    { runId: 'base', taskKey: 'csv', role: 'baseline', relativePath: 'base.txt', sha256: sha256('base') },
    { runId: 'changed', taskKey: 'csv', role: 'candidate', relativePath: 'candidate.txt', sha256: sha256('candidate') },
  ] });
  const options = ['--state-dir', stateDir, '--evidence-root', evidenceRoot, '--validation-root', validationRoot];
  await assert.rejects(run(process.execPath, [cli, ...options, 'promote', record.id, '1', 'missing.json', sha256('missing')]));
  assert.equal((await store.state()).lessons[record.id].status, 'candidate');
  const receipt = { schemaVersion: 1, lessonId: record.id, lessonVersion: 1, decision: 'pass', isolatedChange: true, component: record.component, domain: record.domain, evaluatorType: 'human', evaluatorId: 'test-operator', checkedAt: new Date().toISOString(), checks: [{ name: 'observed contrast', status: 'pass' }], evidence: record.evidence };
  const receiptText = JSON.stringify(receipt);
  await fs.writeFile(path.join(validationRoot, 'receipt.json'), receiptText);
  const promoted = await run(process.execPath, [cli, ...options, 'promote', record.id, '1', 'receipt.json', sha256(receiptText)]);
  assert.equal(JSON.parse(promoted.stdout).result.status, 'validated');
  const editFile = path.join(root, 'edit.json'); await fs.writeFile(editFile, JSON.stringify({ kind: 'DOM', lesson: 'Preserve missing CSV cells without coercing them to zero.' }));
  const revised = await run(process.execPath, [cli, ...options, 'revise', record.id, '1', '--input-file', editFile, '--reason', 'Narrow procedure']);
  assert.equal(JSON.parse(revised.stdout).result.status, 'candidate');
  assert.equal(JSON.parse(revised.stdout).result.kind, 'DOM');
  assert.equal(JSON.parse(revised.stdout).result.version, 2);
  const listStatus = JSON.parse((await run(process.execPath, [cli, ...options, 'status'])).stdout).result;
  assert.equal(listStatus.counts.candidate, 1);
  assert.equal(listStatus.counts.byKind.DOM, 1);
  assert.equal(listStatus.lessons[0].kind, 'DOM');
  assert.equal(listStatus.lessons[0].roundId, 'test-round');
  const retired = await run(process.execPath, [cli, ...options, 'retire', record.id, '2', '--reason', 'Test lifecycle complete']);
  assert.equal(JSON.parse(retired.stdout).result.status, 'deprecated');
  const status = await run(process.execPath, [cli, ...options, 'status', record.id]);
  assert.equal(JSON.parse(status.stdout).result.status, 'deprecated');
});
