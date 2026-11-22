import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryStore, normalizeProject } from '../store.mjs';

const project = 'C:\\Work\\Medical';
const record = overrides => ({ key: 'lecture-style', text: 'Медицинская лекция: крупные подписи, подробные заметки.',
  category: 'preference', scope: 'global', keywords: ['презентации', 'биохимия'],
  source: { sessionId: 'chat-1', eventId: 'user-2', quote: 'Для лекций нужны крупные подписи.' },
  confidence: 1, ...overrides });
function fixture(fn) {
  const directory = mkdtempSync(path.join(tmpdir(), 'gm-memory-store-'));
  const databasePath = path.join(directory, 'memory.sqlite');
  const store = new MemoryStore({ databasePath });
  try { fn(store, databasePath); } finally { try { store.close(); } catch {} rmSync(directory, { recursive: true, force: true }); }
}

test('persists across independent stores and shares current updates', () => fixture((first, databasePath) => {
  const saved = first.put(record());
  const second = new MemoryStore({ databasePath });
  try {
    assert.equal(second.search({ query: 'лекции' })[0].id, saved.id);
    second.put(record({ text: 'Лекции содержат редактируемые подписи.' }));
    assert.equal(first.list()[0].text, 'Лекции содержат редактируемые подписи.');
  } finally { second.close(); }
}));

test('global and project scope never expose other projects', () => fixture(store => {
  store.put(record());
  store.put(record({ scope: 'project', project, key: 'local', text: 'Лекции для первого проекта.' }));
  store.put(record({ scope: 'project', project: 'C:\\Work\\Other', key: 'other', text: 'Лекции другого проекта.' }));
  assert.equal(store.search({ query: 'лекции', project: 'c:/work/MEDICAL/' }).length, 2);
  assert.equal(store.search({ query: 'лекции' }).length, 1);
  assert.equal(store.list({ project, scope: 'project' }).length, 1);
  assert.equal(store.list({ scope: 'project' }).length, 0);
  assert.equal(normalizeProject('C:/Work/MEDICAL/'), normalizeProject(project));
}));

test('correction preserves ID and replaces old text, keywords and evidence', () => fixture(store => {
  const original = store.put(record({ text: 'Старый термин альфа', keywords: ['древний'] }));
  const corrected = store.put(record({ text: 'Новый термин омега', keywords: ['свежий'],
    source: { sessionId: 'chat-2', eventId: 'user-3', quote: 'Исправь правило: омега.' } }));
  assert.equal(corrected.id, original.id);
  assert.equal(corrected.createdAt, original.createdAt);
  assert.equal(store.stats().records, 1);
  assert.deepEqual(store.search({ query: 'альфа древний' }), []);
  assert.equal(store.search({ query: 'омега свежий' })[0].id, original.id);
  assert.equal(store.list()[0].source.eventId, 'user-3');
}));

test('forget enforces scope and removes record, source evidence and search data', () => fixture((store, databasePath) => {
  const saved = store.put(record({ scope: 'project', project,
    source: { sessionId: 'chat-1', eventId: 'user-2', quote: 'UniqueForgetEvidence998877' } }));
  assert.deepEqual(store.forget({ id: saved.id, scope: 'project', project: 'C:\\Wrong' }), { deleted: false });
  assert.deepEqual(store.forget({ id: saved.id, scope: 'project', project }), { deleted: true });
  assert.deepEqual(store.search({ query: 'лекции', project }), []);
  assert.equal(store.stats().records, 0);
  assert.equal(readFileSync(databasePath).includes(Buffer.from('UniqueForgetEvidence998877')), false);
  assert.deepEqual(store.forget({ id: saved.id, scope: 'project', project }), { deleted: false });
}));

test('Russian inflection, case and yo normalize in text and keyword search', () => fixture(store => {
  store.put(record({ text: 'Учебная медицинская лекция: чёткая схема.' }));
  for (const query of ['ЛЕКЦИИ', 'презентацию', 'медицинские', 'четкая']) {
    assert.equal(store.search({ query }).length, 1, query);
  }
}));

test('common Russian and English words do not recall unrelated preferences', () => fixture(store => {
  store.put(record({ text: 'Пользователь просит обращаться на вы.', keywords: ['обращение'] }));
  store.put(record({ key: 'english-style', text: 'The user prefers concise answers in English.', keywords: ['English'] }));
  assert.deepEqual(store.search({ query: 'Как приготовить борщ на ужин?' }), []);
  assert.deepEqual(store.search({ query: 'How do I cook soup in the evening?' }), []);
  assert.deepEqual(store.search({ query: 'а на по в с к у и or in to of' }), []);
  assert.equal(store.search({ query: 'Как обращаться к пользователю?' })[0].key, 'lecture-style');
}));

test('boilerplate is removed before the search cap and useful short topics survive', () => fixture(store => {
  store.put(record({ text: 'GM создаёт иллюстрации ДНК и РНК.', keywords: ['GM', 'ДНК', 'РНК'] }));
  const query = 'Пожалуйста расскажи мне как можно это сделать и объясни почему что где когда зачем вообще хочу узнать ДНК';
  assert.equal(store.search({ query })[0].key, 'lecture-style');
  assert.equal(store.search({ query: 'GM' })[0].key, 'lecture-style');
  assert.equal(store.search({ query: 'РНК' })[0].key, 'lecture-style');
}));

test('SQL and FTS-like query is tokenized, never executed, and cannot bypass scope', () => fixture(store => {
  store.put(record());
  store.put(record({ scope: 'project', project: 'C:\\Private', key: 'private', text: 'Лекции секретного проекта.' }));
  const results = store.search({ query: 'лекции\" OR 1=1; DROP TABLE memories; -- NEAR(\"foo\")' });
  assert.equal(results.length, 1);
  assert.equal(results[0].scope, 'global');
  assert.equal(store.stats().records, 2);
  assert.deepEqual(store.search({ query: '* " )' }), []);
}));

test('source processing is idempotent and survives a second connection without storing source text', () => fixture((store, databasePath) => {
  assert.equal(store.isProcessed('chat:12'), false);
  store.markProcessed('chat:12'); store.markProcessed('chat:12', 'no-memory');
  assert.equal(store.isProcessed('chat:12'), true);
  assert.equal(store.stats().processed, 1);
  const other = new MemoryStore({ databasePath });
  try { assert.equal(other.isProcessed('chat:12'), true); } finally { other.close(); }
}));

test('limits, evidence, scope and credential-like values are validated', () => fixture(store => {
  for (let i = 0; i < 110; i++) store.put(record({ key: `item-${i}` }));
  assert.equal(store.list({ limit: 10000 }).length, 100);
  assert.equal(store.search({ query: 'лекция', limit: 2 }).length, 2);
  for (const value of [0, -1, 1.5, NaN]) assert.throws(() => store.list({ limit: value }));
  assert.throws(() => store.put(record({ source: undefined })), /source/);
  assert.throws(() => store.put(record({ text: 'x'.repeat(1601) })), /text/);
  assert.throws(() => store.put(record({ scope: 'project' })), /requires a project/);
  assert.throws(() => store.put(record({ project })), /must not/);
  assert.throws(() => store.put(record({ project: 'relative', scope: 'project' })), /absolute/);
  assert.throws(() => store.put(record({ text: 'API_KEY=abcdefghijklmnopqrstuv' })), /credential/);
  assert.throws(() => store.put(record({ source: { sessionId: 'a', eventId: 'b', quote: 'Bearer abcdefghijklmnopqrst' } })), /credential/);
  assert.throws(() => store.forget({ id: 'missing' }), /scope/);
}));

test('refuses another application database or a future schema without changing it', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gm-memory-ownership-'));
  try {
    const databasePath = path.join(directory, 'other.sqlite');
    const existing = new DatabaseSync(databasePath);
    existing.exec('CREATE TABLE important(value TEXT); INSERT INTO important VALUES (\'keep\')');
    existing.close();
    assert.throws(() => new MemoryStore({ databasePath }), /another application/);
    const check = new DatabaseSync(databasePath);
    assert.equal(check.prepare('SELECT value FROM important').get().value, 'keep');
    assert.equal(check.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
    check.close();
    const futurePath = path.join(directory, 'future.sqlite');
    const futureStore = new MemoryStore({ databasePath: futurePath });
    futureStore.put(record()); futureStore.close();
    const future = new DatabaseSync(futurePath);
    future.exec('PRAGMA user_version=99'); future.close();
    assert.throws(() => new MemoryStore({ databasePath: futurePath }), /newer/);
    const retained = new DatabaseSync(futurePath);
    assert.equal(retained.prepare('PRAGMA user_version').get().user_version, 99);
    assert.equal(retained.prepare('SELECT COUNT(*) AS n FROM memories').get().n, 1);
    retained.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
