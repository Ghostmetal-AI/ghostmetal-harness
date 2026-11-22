import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMemories, redactSecrets } from '../extractor.mjs';

const user = 'Я всегда хочу краткие тезисы на слайдах и подробные заметки докладчика.';
const candidate = { key: 'preference.presentation.notes', text: 'Пользователь предпочитает краткие тезисы на слайдах и подробные заметки докладчика.', category: 'preference', scope: 'global', keywords: ['презентация', 'заметки', 'slides'], evidence: { messageIndex: 0, quote: user }, confidence: 0.98 };
const run = (memories, extra = {}) => extractMemories({ userMessages: [{ text: user }], project: 'C:/project', source: {sessionId:'s1',eventId:'e1'}, complete: async () => JSON.stringify({memories}), ...extra });

test('extracts only quoted explicit user evidence and preserves provenance', async () => {
  const result = await run([candidate]);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].source.quote, user);
  assert.equal(result.records[0].source.sessionId, 's1');
  assert.equal(result.records[0].project, '');
});
test('rejects invented evidence, low confidence and unknown scope', async () => {
  const result = await run([{...candidate,evidence:{messageIndex:0,quote:'Вымышленное утверждение'}}, {...candidate,confidence:0.4}, {...candidate,scope:'system'}]);
  assert.equal(result.records.length, 0);
  assert.equal(result.rejected, 3);
});
test('assistant context cannot serve as user evidence', async () => {
  const result = await run([{...candidate,evidence:{messageIndex:1,quote:user}}], {assistantText:user});
  assert.equal(result.records.length, 0);
});
test('removes credentials before a model request and rejects redacted evidence', async () => {
  let sent = '';
  const input = 'Мой API_KEY=' + 'sk-' + '1234567890'.repeat(2) + '\nЯ предпочитаю русский язык.';
  const result = await run([], {userMessages:[input],complete:async({prompt})=>{sent=prompt;return '{"memories":[]}';}});
  assert.equal(result.records.length,0);
  assert.ok(!sent.includes('12345678901234567890'));
  assert.ok(sent.includes('[REDACTED]'));
  assert.equal(redactSecrets('Authorization: Bearer abcdefghijklmnop'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redactSecrets('https://example.test/?token=abcdefghijklmnop'), 'https://example.test/?token=[REDACTED]');
  assert.equal(redactSecrets('gho_' + 'abcdefghijklmnopqrstu'), '[REDACTED]');
  assert.equal(redactSecrets('пароль: abcdefghijklmnop'), 'пароль: [REDACTED]');
});
test('forget and do-not-save turns never trigger extraction', async () => {
  for (const text of ['Не сохраняй мой предыдущий адрес в память.', 'Забудь мой старый проект целиком.']) {
    await run([], {userMessages:[text],complete:async()=>{throw Error('must not call');}});
  }
});
test('project facts receive only the current project', async () => {
  const result = await run([{...candidate,scope:'project',project:'C:/other',category:'project'}]);
  assert.equal(result.records[0].project,'C:/project');
});
test('invalid output never creates partial memories', async () => {
  await assert.rejects(run([], {complete:async()=>'{invalid'}), /invalid JSON/);
  await assert.rejects(run([], {complete:async()=>'{}'}), /invalid schema/);
});
test('caps input and result size, accepts a JSON code fence', async () => {
  let sent;
  const result = await run([], {userMessages:[user],complete:async({prompt})=>{sent=prompt;return '```json\n'+JSON.stringify({memories:[candidate]})+'\n```';}});
  assert.equal(result.records.length,1);
  assert.ok(sent.length<16000);
  const many = await run(Array.from({length:10},(_,index)=>({...candidate,key:`preference.unique.${index}`,text:`${candidate.text} Вариант ${index}.`})));
  assert.equal(many.records.length,6);
  assert.equal(many.rejected,4);
});

test('recall-only checks and presuppositions do not invoke the memory model', async () => {
  const prompts = [
    'Проверка сохранённого контекста проекта. Без дополнительных файлов кратко назови: тему моей диссертации, три согласованные группы по Нугенту и правила презентаций.',
    'Напомни мои три согласованные группы по Нугенту.',
    'Какие группы мы используем в моей диссертации?',
    'What are my three agreed study groups?',
    'Do you remember what I prefer for lecture slides?',
    'Memory test. List my saved presentation preferences.',
  ];
  for (const prompt of prompts) {
    const result = await run([], { userMessages: [prompt], complete: async () => { throw new Error('recall-only query must not call model'); } });
    assert.deepEqual(result, { records: [], rejected: 0 });
  }
});

test('mixed message permits a separate correction but rejects evidence from its question', async () => {
  const question = 'три согласованные группы по Нугенту';
  const correction = 'Теперь я предпочитаю редактируемые подписи на слайдах';
  const input = `Напомни ${question}. ${correction}.`;
  const result = await run([
    { ...candidate, key: 'groups.presupposed', text: 'В исследовании согласованы три группы по Нугенту.', evidence: { messageIndex: 0, quote: question } },
    { ...candidate, evidence: { messageIndex: 0, quote: correction } },
  ], { userMessages: [input] });
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].source.quote, correction);
  assert.equal(result.rejected, 1);
});

test('already represented memory and duplicates in the same output are not saved again', async () => {
  const result = await run([candidate, { ...candidate, key: 'duplicate.new.key' }], { existing: [{ key: 'existing.notes', text: candidate.text }] });
  assert.equal(result.records.length, 0);
  assert.equal(result.rejected, 2);
  const withinBatch = await run([candidate, { ...candidate, key: 'duplicate.new.key' }]);
  assert.equal(withinBatch.records.length, 1);
  assert.equal(withinBatch.rejected, 1);
});

test('an explicit changed preference can update an existing key', async () => {
  const correction = 'Теперь я хочу развёрнутые тезисы на слайдах вместо кратких.';
  const result = await run([{ ...candidate, text: 'Пользователь предпочитает развёрнутые тезисы на слайдах.', evidence: { messageIndex: 0, quote: correction } }],
    { userMessages: [correction], existing: [{ key: candidate.key, text: candidate.text }] });
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].key, candidate.key);
});
