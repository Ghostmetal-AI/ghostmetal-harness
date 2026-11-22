import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ArtifactLedger, sha256 } from '../lib/team-ledger.mjs';
import { LessonStore } from '../lib/lessons.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-assurance-test-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('gm-assurance-test-'));
    await fs.rm(root, { recursive: true, force: true });
  });
  const workspace = path.join(root, 'workspace');
  const evidenceRoot = path.join(root, 'evidence');
  const validationRoot = path.join(root, 'validation');
  await Promise.all([workspace, evidenceRoot, validationRoot].map(x => fs.mkdir(x)));
  const task = { teamId: 'team-one', taskId: 'task-one', revision: 1 };
  const board = { revision: 1, owner: 'worker-one', status: 'in_progress' };
  const getTask = async (team, taskId) => team === task.teamId && taskId === task.taskId ? { ...board } : null;
  return { root, workspace, evidenceRoot, validationRoot, task, board, getTask };
}
function ledger(f, extra = {}) { return new ArtifactLedger({ stateDir: path.join(f.root, 'ledger'), workspaceRoot: f.workspace, getTask: f.getTask, ...extra }); }
async function bind(f, l) {
  await fs.writeFile(path.join(f.workspace, 'artifact.txt'), 'base');
  return await l.bindArtifact({ task: f.task, owner: 'worker-one', relativePath: 'artifact.txt', expectedHash: sha256('base') });
}
const rejectCode = code => error => error?.code === code;

test('task board authorisation remains authoritative; ledger does not manage task status', async t => {
  const f = await fixture(t); const l = ledger(f); const artifact = await bind(f, l);
  f.board.revision = 2;
  await assert.rejects(l.stageCandidate({ artifactId: artifact.id, task: f.task, owner: 'worker-one', expectedBaseHash: artifact.acceptedHash, content: 'new' }), rejectCode('TASK_STALE'));
  assert.equal((await l.state()).taskStatusesManaged, false);
  assert.equal(f.board.status, 'in_progress');
  const unconfigured = new ArtifactLedger({ stateDir: path.join(f.root, 'unconfigured'), workspaceRoot: f.workspace });
  await assert.rejects(unconfigured.bindArtifact({ task: f.task, owner: 'worker-one', relativePath: 'artifact.txt', expectedHash: sha256('base') }), rejectCode('TASK_AUTHORITY_REQUIRED'));
});

test('two concurrent publications from the same base cannot both commit', async t => {
  const f = await fixture(t); const l = ledger(f); const a = await bind(f, l);
  const [first, second] = await Promise.all(['first', 'second'].map(content => l.stageCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', expectedBaseHash: a.acceptedHash, content })));
  const results = await Promise.allSettled([first, second].map(c => l.publishCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', candidateHash: c.candidateHash, expectedBaseHash: a.acceptedHash })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.code === 'STALE_ARTIFACT').length, 1);
  const current = (await l.state()).artifacts[a.id];
  assert.equal(current.generation, 1);
  assert.equal(sha256(await fs.readFile(path.join(f.workspace, 'artifact.txt'))), current.acceptedHash);
});

test('filesystem lock and stale hash also serialize different Node processes', async t => {
  const f = await fixture(t); const l = ledger(f); const a = await bind(f, l);
  const candidates = await Promise.all(['process-one', 'process-two'].map(content => l.stageCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', expectedBaseHash: a.acceptedHash, content })));
  const moduleUrl = new URL('../lib/team-ledger.mjs', import.meta.url).href;
  const run = promisify(execFile);
  const results = await Promise.all(candidates.map(async candidate => {
    const source = `import {ArtifactLedger} from ${JSON.stringify(moduleUrl)}; const l = new ArtifactLedger({stateDir:${JSON.stringify(path.join(f.root, 'ledger'))},workspaceRoot:${JSON.stringify(f.workspace)},getTask:async()=>({owner:'worker-one',revision:1,status:'in_progress'})}); try { await l.publishCandidate(${JSON.stringify({ artifactId: a.id, task: f.task, owner: 'worker-one', candidateHash: candidate.candidateHash, expectedBaseHash: a.acceptedHash })}); console.log('committed'); } catch(e) {console.log(e.code);}`;
    return (await run(process.execPath, ['--input-type=module', '-e', source])).stdout.trim();
  }));
  assert.deepEqual(results.sort(), ['STALE_ARTIFACT', 'committed'].sort());
});

test('external edit refuses publish and rebind without clobbering user content', async t => {
  const f = await fixture(t); const l = ledger(f); const a = await bind(f, l);
  const c = await l.stageCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', expectedBaseHash: a.acceptedHash, content: 'candidate' });
  await fs.writeFile(path.join(f.workspace, 'artifact.txt'), 'external');
  await assert.rejects(l.publishCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', candidateHash: c.candidateHash, expectedBaseHash: a.acceptedHash }), rejectCode('STALE_ARTIFACT'));
  await assert.rejects(l.bindArtifact({ task: f.task, owner: 'worker-one', relativePath: 'artifact.txt', expectedHash: sha256('external') }), rejectCode('STALE_ARTIFACT'));
  assert.equal(await fs.readFile(path.join(f.workspace, 'artifact.txt'), 'utf8'), 'external');
});

test('interrupted publish recovers from actual bytes; journal history survives', async t => {
  const f = await fixture(t); const l = ledger(f, { faultHook: () => { throw new Error('simulated process failure'); } }); const a = await bind(f, l);
  const c = await l.stageCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', expectedBaseHash: a.acceptedHash, content: 'candidate' });
  await assert.rejects(l.publishCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', candidateHash: c.candidateHash, expectedBaseHash: a.acceptedHash }), /simulated/);
  const restarted = ledger(f);
  assert.ok((await restarted.state()).artifacts[a.id].pendingPublish);
  assert.equal((await restarted.recoverPublication({ artifactId: a.id, task: f.task, owner: 'worker-one' })).disposition, 'committed');
  assert.equal((await restarted.state()).artifacts[a.id].generation, 1);
  assert.equal((await restarted.state()).events.filter(e => e.type === 'publish_started').length, 1);
});

test('recovery refuses a third content version after interrupted publish', async t => {
  const f = await fixture(t); const l = ledger(f, { faultHook: () => { throw new Error('crash'); } }); const a = await bind(f, l);
  const c = await l.stageCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', expectedBaseHash: a.acceptedHash, content: 'candidate' });
  await assert.rejects(l.publishCandidate({ artifactId: a.id, task: f.task, owner: 'worker-one', candidateHash: c.candidateHash, expectedBaseHash: a.acceptedHash }));
  await fs.writeFile(path.join(f.workspace, 'artifact.txt'), 'third-version');
  await assert.rejects(ledger(f).recoverPublication({ artifactId: a.id, task: f.task, owner: 'worker-one' }), rejectCode('RECOVERY_CONFLICT'));
  assert.equal(await fs.readFile(path.join(f.workspace, 'artifact.txt'), 'utf8'), 'third-version');
});

test('journal corruption and path escape are refused', async t => {
  const f = await fixture(t); const l = ledger(f); await bind(f, l);
  await assert.rejects(l.bindArtifact({ task: f.task, owner: 'worker-one', relativePath: '../outside', expectedHash: null }), rejectCode('PATH_ESCAPE'));
  const event = path.join(f.root, 'ledger/events/0000000001.json');
  const data = JSON.parse(await fs.readFile(event, 'utf8')); data.payload.artifact.owner = 'tampered'; await fs.writeFile(event, JSON.stringify(data));
  await assert.rejects(l.state(), rejectCode('JOURNAL_CORRUPT'));
});

async function lessonFixture(t) {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.evidenceRoot, 'baseline.txt'), 'before');
  await fs.writeFile(path.join(f.evidenceRoot, 'candidate.txt'), 'after');
  const store = new LessonStore({ stateDir: path.join(f.root, 'lessons'), evidenceRoot: f.evidenceRoot, validationRoot: f.validationRoot });
  const input = { domain: 'documents', roundId: 'round-one', cue: 'Таблицы документа', lesson: 'Проверять перенос строк таблицы в конечном документе.', component: 'document-validation', confidence: 1, evidence: [
    { runId: 'base-run', taskKey: 'doc-task', role: 'baseline', relativePath: 'baseline.txt', sha256: sha256('before') },
    { runId: 'candidate-run', taskKey: 'doc-task', role: 'candidate', relativePath: 'candidate.txt', sha256: sha256('after') },
  ] };
  const receipt = async (record, overrides = {}) => {
    const value = { schemaVersion: 1, lessonId: record.id, lessonVersion: record.version, decision: 'pass', isolatedChange: true, component: record.component, domain: record.domain, evaluatorType: 'mechanical', evaluatorId: 'fixture-evaluator-v1', checkedAt: new Date().toISOString(), checks: [{ name: 'artifact-boundary-validation', status: 'pass' }], evidence: record.evidence, ...overrides };
    const bytes = JSON.stringify(value); const filename = `${record.id}-v${record.version}.json`; await fs.writeFile(path.join(f.validationRoot, filename), bytes);
    return { receiptPath: filename, receiptHash: sha256(bytes) };
  };
  return { ...f, store, input, receipt };
}

test('confidence alone never promotes; absent, failed, and confounded receipts are rejected', async t => {
  const f = await lessonFixture(t); const record = await f.store.propose(f.input);
  assert.deepEqual((await f.store.retrieve({ domain: 'documents', query: 'Таблицы' })).lessons, []);
  await assert.rejects(f.store.validate({ id: record.id, expectedVersion: 1, receiptPath: 'missing.json', receiptHash: sha256('missing') }));
  const failed = await f.receipt(record, { decision: 'fail' });
  await assert.rejects(f.store.validate({ id: record.id, expectedVersion: 1, ...failed }), rejectCode('INVALID_RECEIPT'));
  const confounded = await f.receipt(record, { isolatedChange: false });
  await assert.rejects(f.store.validate({ id: record.id, expectedVersion: 1, ...confounded }), rejectCode('INVALID_RECEIPT'));
});

test('artifact changes invalidate an otherwise valid receipt', async t => {
  const f = await lessonFixture(t); const record = await f.store.propose(f.input); const receipt = await f.receipt(record);
  await fs.writeFile(path.join(f.evidenceRoot, 'candidate.txt'), 'changed');
  await assert.rejects(f.store.validate({ id: record.id, expectedVersion: 1, ...receipt }), rejectCode('EVIDENCE_CHANGED'));
});

test('retrieval excludes a previously validated lesson after evidence changes', async t => {
  const f = await lessonFixture(t); const record = await f.store.propose(f.input); const receipt = await f.receipt(record);
  await f.store.validate({ id: record.id, expectedVersion: 1, ...receipt });
  await fs.writeFile(path.join(f.evidenceRoot, 'candidate.txt'), 'changed after validation');
  const result = await f.store.retrieve({ domain: 'documents', query: 'Таблицы' });
  assert.equal(result.lessons.length, 0);
  assert.deepEqual(result.excluded, [{ id: record.id, reason: 'EVIDENCE_CHANGED' }]);
});

test('stored state cannot be silently reused for another workspace or evidence root', async t => {
  const f = await fixture(t); const l = ledger(f); await l.state();
  const another = new ArtifactLedger({ stateDir: path.join(f.root, 'ledger'), workspaceRoot: f.evidenceRoot, getTask: f.getTask });
  await assert.rejects(another.state(), rejectCode('STORE_BINDING_MISMATCH'));
});

test('promotion, bounded domain retrieval, revision and deprecation preserve audit history', async t => {
  const f = await lessonFixture(t); const record = await f.store.propose(f.input); const receipt = await f.receipt(record);
  await f.store.validate({ id: record.id, expectedVersion: 1, ...receipt });
  assert.equal((await f.store.retrieve({ domain: 'documents', query: 'ТАБЛИЦЫ' })).lessons.length, 1);
  assert.equal((await f.store.retrieve({ domain: 'firmware', query: 'Таблицы' })).lessons.length, 0);
  assert.equal((await f.store.retrieve({ domain: 'documents', query: 'Таблицы', maxChars: 10 })).lessons.length, 0);
  const revised = await f.store.revise({ id: record.id, expectedVersion: 1, reason: 'Narrow scope', lesson: 'Проверять строки таблицы на границе страниц.' });
  assert.equal(revised.status, 'candidate'); assert.equal(revised.version, 2); assert.equal(revised.validation, null);
  assert.equal((await f.store.retrieve({ domain: 'documents', query: 'Таблицы' })).lessons.length, 0);
  await assert.rejects(f.store.validate({ id: record.id, expectedVersion: 1, ...receipt }), rejectCode('STALE_LESSON'));
  await f.store.validate({ id: record.id, expectedVersion: 2, ...await f.receipt(revised) });
  await f.store.deprecate({ id: record.id, expectedVersion: 2, reason: 'No longer applicable' });
  assert.equal((await f.store.retrieve({ domain: 'documents', query: 'Таблицы' })).lessons.length, 0);
  assert.equal((await f.store.state()).events.filter(e => e.type === 'lesson_validated').length, 2);
});

test('one round admits at most one lesson or NO_ENTRY, and grader material is rejected', async t => {
  const f = await lessonFixture(t);
  await assert.rejects(f.store.propose({ ...f.input, lesson: 'judge_score: 0.95' }), rejectCode('GRADER_LEAK'));
  await f.store.noEntry({ domain: 'documents', roundId: 'round-one', reason: 'No isolated evidence' });
  await assert.rejects(f.store.propose(f.input), rejectCode('ROUND_ALREADY_DECIDED'));
  const other = await f.store.propose({ ...f.input, roundId: 'round-two' });
  await assert.rejects(f.store.noEntry({ domain: 'documents', roundId: 'round-two', reason: 'late duplicate' }), rejectCode('ROUND_ALREADY_DECIDED'));
  assert.equal(other.status, 'candidate');
});

test('dead lock can be recovered explicitly; live lock is never stolen', async t => {
  const f = await fixture(t); const l = ledger(f, { lockTimeoutMs: 40 }); await l.state();
  const lock = path.join(f.root, 'ledger/.writer-lock'); await fs.mkdir(lock);
  const owner = { pid: process.pid, host: os.hostname(), createdAt: '2000-01-01T00:00:00Z' };
  await fs.writeFile(path.join(lock, 'owner.json'), JSON.stringify(owner));
  await assert.rejects(l.recoverDeadLock({ minimumAgeMs: 0, reason: 'test live process' }), rejectCode('LOCK_RECOVERY_REFUSED'));
  await fs.writeFile(path.join(lock, 'owner.json'), JSON.stringify({ ...owner, pid: 99999999 }));
  const recovered = await l.recoverDeadLock({ minimumAgeMs: 0, reason: 'test dead process recovery' });
  assert.ok(recovered.quarantine.includes('recovered-lock-'));
  assert.equal((await l.state()).events.at(-1).type, 'lock_recovered');
});

test('lessons support optional INV/DOM kind filtering and zero-mutation summary counts', async t => {
  const f = await lessonFixture(t);
  const eventsDir = path.join(f.root, 'lessons', 'events');
  const emptySummary = await f.store.summary();
  assert.deepEqual(emptySummary, { total: 0, candidate: 0, validated: 0, deprecated: 0, byDomain: {}, byKind: { INV: 0, DOM: 0, unclassified: 0 } });
  assert.equal(await fs.stat(eventsDir).catch(() => null), null);

  await assert.rejects(f.store.propose({ ...f.input, kind: 'UNKNOWN' }), rejectCode('INVALID_INPUT'));
  const inv = await f.store.propose({ ...f.input, roundId: 'round-inv', kind: 'INV', cue: 'Таблицы сбоя', lesson: 'Проверять код возврата перед выходом.' });
  const dom = await f.store.propose({ ...f.input, roundId: 'round-dom', kind: 'DOM', cue: 'Таблицы отчёта', lesson: 'Сохранять порядок колонок отчёта.' });
  assert.equal(inv.kind, 'INV'); assert.equal(dom.kind, 'DOM');

  const pendingSummary = await f.store.summary();
  assert.equal(pendingSummary.total, 2);
  assert.equal(pendingSummary.candidate, 2);
  assert.equal(pendingSummary.validated, 0);
  assert.deepEqual(pendingSummary.byKind, { INV: 1, DOM: 1, unclassified: 0 });
  assert.equal(pendingSummary.byDomain.documents.candidate, 2);

  await f.store.validate({ id: inv.id, expectedVersion: 1, ...await f.receipt(inv) });
  await f.store.validate({ id: dom.id, expectedVersion: 1, ...await f.receipt(dom) });

  const all = await f.store.retrieve({ domain: 'documents', query: 'Таблицы' });
  assert.equal(all.lessons.length, 2);
  const onlyInv = await f.store.retrieve({ domain: 'documents', query: 'Таблицы', kind: 'INV' });
  assert.equal(onlyInv.lessons.length, 1); assert.equal(onlyInv.lessons[0].id, inv.id); assert.equal(onlyInv.lessons[0].kind, 'INV');
  const onlyDom = await f.store.retrieve({ domain: 'documents', query: 'Таблицы', kind: 'DOM' });
  assert.equal(onlyDom.lessons.length, 1); assert.equal(onlyDom.lessons[0].id, dom.id); assert.equal(onlyDom.lessons[0].kind, 'DOM');
  await assert.rejects(f.store.retrieve({ domain: 'documents', query: 'Таблицы', kind: 'BAD' }), rejectCode('INVALID_INPUT'));

  const indexText = await fs.readFile(path.join(f.root, 'lessons', 'INDEX.md'), 'utf8');
  assert.match(indexText, /\| documents \| INV \| validated \|/);
  assert.match(indexText, /\| documents \| DOM \| validated \|/);
});
