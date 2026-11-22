import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Journal, AssuranceError, atomicWrite, fileHash, managedPath, requireHash, requireString } from './storage.mjs';
export { AssuranceError } from './storage.mjs';

// This is a lexical tripwire, not a semantic proof or a security sandbox.
const GRADER_MARKERS = /(?:pass[_ -]?rate|judge[_ -]?score|grader[_ -]?(?:verdict|score)|answer[_ -]?key|reference[_ -]?answer|rubric[_ -]?text|hidden[_ -]?test|вердикт\s+грейдера|оценка\s+грейдера)\s*[:=]/iu;
export function assertNoGraderLeak(value) {
  if (GRADER_MARKERS.test(JSON.stringify(value))) throw new AssuranceError('GRADER_LEAK', 'Grader answer/score material is not allowed in a transferable lesson');
}
function evidenceInput(evidence) {
  if (!Array.isArray(evidence) || evidence.length < 1 || evidence.length > 20) throw new AssuranceError('INVALID_EVIDENCE', 'Provide 1–20 artifact references');
  return evidence.map(e => ({
    runId: requireString(e.runId, 'evidence.runId', 200),
    taskKey: requireString(e.taskKey, 'evidence.taskKey', 200),
    role: ['baseline', 'candidate', 'check'].includes(e.role) ? e.role : (() => { throw new AssuranceError('INVALID_EVIDENCE', 'role must be baseline, candidate, or check'); })(),
    relativePath: requireString(e.relativePath, 'evidence.relativePath', 1024),
    sha256: requireHash(e.sha256, 'evidence.sha256'),
  }));
}
const LESSON_KINDS = ['INV', 'DOM'];
function optionalKind(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !LESSON_KINDS.includes(value)) throw new AssuranceError('INVALID_INPUT', 'kind must be INV, DOM, or null');
  return value;
}
function lessonInput(input) {
  const clean = {
    domain: requireString(input.domain, 'domain', 120),
    roundId: requireString(input.roundId, 'roundId', 200),
    kind: optionalKind(input.kind),
    cue: requireString(input.cue, 'cue', 1200),
    lesson: requireString(input.lesson, 'lesson', 4000),
    component: requireString(input.component, 'component', 120),
    evidence: evidenceInput(input.evidence),
    confidence: input.confidence ?? null,
    expiresAt: input.expiresAt ?? null,
  };
  if (clean.confidence !== null && (!Number.isFinite(clean.confidence) || clean.confidence < 0 || clean.confidence > 1)) throw new AssuranceError('INVALID_INPUT', 'confidence must be 0–1; it is not used as an admission criterion');
  if (clean.expiresAt !== null && !Number.isFinite(Date.parse(clean.expiresAt))) throw new AssuranceError('INVALID_INPUT', 'expiresAt must be a date or null');
  assertNoGraderLeak({ cue: clean.cue, lesson: clean.lesson });
  return clean;
}
const tokenize = text => new Set((text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(x => x.length > 1));

export class LessonStore {
  constructor({ stateDir, evidenceRoot, validationRoot, lockTimeoutMs } = {}) {
    if (!stateDir || !evidenceRoot || !validationRoot) throw new AssuranceError('INVALID_INPUT', 'stateDir, evidenceRoot, and trusted validationRoot are required');
    this.evidenceRoot = path.resolve(evidenceRoot); this.validationRoot = path.resolve(validationRoot);
    this.journal = new Journal(stateDir, { lockTimeoutMs, binding: { kind: 'lessons', evidenceRoot: this.evidenceRoot, validationRoot: this.validationRoot } });
  }
  async state() {
    const events = await this.journal.read(); const lessons = {}; const rounds = {};
    for (const event of events) {
      if (event.payload?.record) {
        const record = event.payload.record;
        lessons[record.id] = record; rounds[`${record.domain}\0${record.roundId}`] = record.id;
      }
      if (event.type === 'no_entry') rounds[`${event.payload.domain}\0${event.payload.roundId}`] = 'NO_ENTRY';
    }
    return { schemaVersion: 1, lessons, rounds, events };
  }
  async index() {
    const { lessons } = await this.state();
    const rows = ['# Lesson index', '', 'Generated projection. Immutable events are the source of truth.', 'Confidence is descriptive metadata and does not establish correctness.', ''];
    for (const record of Object.values(lessons).sort((a, b) => a.domain.localeCompare(b.domain) || a.id.localeCompare(b.id))) {
      const kindTag = record.kind ? ` | ${record.kind}` : '';
      rows.push(`- ${record.id} v${record.version} | ${record.domain}${kindTag} | ${record.status} | ${record.cue.replace(/[\r\n]/g, ' ')}`);
    }
    await atomicWrite(path.join(this.journal.root, 'INDEX.md'), rows.join('\n') + '\n');
  }
  async summary() {
    const empty = { total: 0, candidate: 0, validated: 0, deprecated: 0, byDomain: {}, byKind: { INV: 0, DOM: 0, unclassified: 0 } };
    try { await fs.access(this.journal.eventsDir); } catch (error) { if (error.code === 'ENOENT') return empty; throw error; }
    const { lessons } = await this.state();
    const result = { total: 0, candidate: 0, validated: 0, deprecated: 0, byDomain: {}, byKind: { INV: 0, DOM: 0, unclassified: 0 } };
    for (const record of Object.values(lessons)) {
      result.total++;
      if (record.status === 'candidate' || record.status === 'validated' || record.status === 'deprecated') result[record.status]++;
      const bucket = result.byDomain[record.domain] ??= { candidate: 0, validated: 0, deprecated: 0 };
      if (Object.hasOwn(bucket, record.status)) bucket[record.status]++;
      if (record.kind === 'INV' || record.kind === 'DOM') result.byKind[record.kind]++;
      else result.byKind.unclassified++;
    }
    return result;
  }
  async propose(input) {
    const clean = lessonInput(input);
    return await this.journal.withLock(async () => {
      const state = await this.state();
      if (state.rounds[`${clean.domain}\0${clean.roundId}`]) throw new AssuranceError('ROUND_ALREADY_DECIDED', 'This round already has one lesson or NO_ENTRY');
      const record = { id: crypto.randomUUID(), version: 1, status: 'candidate', ...clean, createdAt: new Date().toISOString(), validation: null, supersededBy: null };
      await this.journal.append('lesson_proposed', { record }); await this.index(); return record;
    });
  }
  async noEntry({ domain, roundId, reason }) {
    requireString(domain, 'domain', 120); requireString(roundId, 'roundId', 200); requireString(reason, 'reason', 2000);
    return await this.journal.withLock(async () => {
      if ((await this.state()).rounds[`${domain}\0${roundId}`]) throw new AssuranceError('ROUND_ALREADY_DECIDED', 'This round is already decided');
      const event = await this.journal.append('no_entry', { domain, roundId, reason });
      await this.index(); return { status: 'NO_ENTRY', eventId: event.eventId };
    });
  }
  async validate({ id, expectedVersion, receiptPath, receiptHash }) {
    requireHash(receiptHash, 'receiptHash');
    return await this.journal.withLock(async () => {
      const record = (await this.state()).lessons[id];
      if (!record || record.version !== expectedVersion || record.status !== 'candidate') throw new AssuranceError('STALE_LESSON', 'Only the current candidate version can be validated');
      const receiptFile = await managedPath(this.validationRoot, receiptPath, { allowMissing: false });
      if (await fileHash(receiptFile) !== receiptHash) throw new AssuranceError('INVALID_RECEIPT', 'Validation receipt hash mismatch');
      const receipt = JSON.parse(await fs.readFile(receiptFile, 'utf8'));
      if (receipt.schemaVersion !== 1 || receipt.lessonId !== id || receipt.lessonVersion !== record.version || receipt.decision !== 'pass' || receipt.isolatedChange !== true || receipt.component !== record.component || receipt.domain !== record.domain) throw new AssuranceError('INVALID_RECEIPT', 'Receipt does not authorize this candidate/version/component/domain');
      if (!['mechanical', 'human'].includes(receipt.evaluatorType) || !receipt.evaluatorId || !Number.isFinite(Date.parse(receipt.checkedAt))) throw new AssuranceError('INVALID_RECEIPT', 'Receipt needs a named mechanical or human evaluator and timestamp');
      if (!Array.isArray(receipt.checks) || receipt.checks.length < 1 || receipt.checks.some(c => !c.name || c.status !== 'pass')) throw new AssuranceError('INVALID_RECEIPT', 'All explicit validation checks must pass');
      const baseline = record.evidence.filter(e => e.role === 'baseline');
      const candidate = record.evidence.filter(e => e.role === 'candidate');
      if (!baseline.some(b => candidate.some(c => b.taskKey === c.taskKey && b.runId !== c.runId))) throw new AssuranceError('CONFOUNDED_EVIDENCE', 'A matched baseline/candidate task with different run IDs is required');
      for (const e of record.evidence) {
        const actual = await fileHash(await managedPath(this.evidenceRoot, e.relativePath, { allowMissing: false }));
        if (actual !== e.sha256) throw new AssuranceError('EVIDENCE_CHANGED', `Evidence artifact changed: ${e.relativePath}`);
        if (!Array.isArray(receipt.evidence) || !receipt.evidence.some(v => v.runId === e.runId && v.relativePath === e.relativePath && v.sha256 === e.sha256)) throw new AssuranceError('INVALID_RECEIPT', 'Receipt must cover every evidence artifact');
      }
      const accepted = { ...record, status: 'validated', validation: { receiptPath, receiptHash, evaluatorType: receipt.evaluatorType, evaluatorId: receipt.evaluatorId, checkedAt: receipt.checkedAt }, validatedAt: new Date().toISOString() };
      await this.journal.append('lesson_validated', { record: accepted }); await this.index(); return accepted;
    });
  }
  async revise({ id, expectedVersion, reason, ...input }) {
    requireString(reason, 'revision reason', 2000);
    return await this.journal.withLock(async () => {
      const old = (await this.state()).lessons[id];
      if (!old || old.version !== expectedVersion) throw new AssuranceError('STALE_LESSON', 'Version changed');
      const clean = lessonInput({ ...old, ...input, domain: old.domain, roundId: old.roundId });
      const record = { ...old, ...clean, version: old.version + 1, status: 'candidate', validation: null, validatedAt: null, supersededBy: null, revisedAt: new Date().toISOString() };
      await this.journal.append('lesson_revised', { record, reason }); await this.index(); return record;
    });
  }
  async deprecate({ id, expectedVersion, reason, supersededBy = null }) {
    requireString(reason, 'deprecation reason', 2000);
    return await this.journal.withLock(async () => {
      const state = await this.state(); const record = state.lessons[id];
      if (!record || record.version !== expectedVersion) throw new AssuranceError('STALE_LESSON', 'Version changed');
      if (supersededBy && (supersededBy === id || state.lessons[supersededBy]?.status !== 'validated' || state.lessons[supersededBy]?.domain !== record.domain)) throw new AssuranceError('INVALID_REPLACEMENT', 'Replacement must be another validated lesson in the same domain');
      const deprecated = { ...record, status: 'deprecated', supersededBy, deprecatedAt: new Date().toISOString() };
      await this.journal.append('lesson_deprecated', { record: deprecated, reason }); await this.index(); return deprecated;
    });
  }
  async retrieve({ domain, query, kind = null, limit = 3, maxChars = 6000, now = new Date() }) {
    requireString(domain, 'domain', 120); requireString(query, 'query', 8000);
    const kindFilter = optionalKind(kind);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10 || !Number.isInteger(maxChars) || maxChars < 1 || maxChars > 16000) throw new AssuranceError('INVALID_INPUT', 'Retrieval bounds are limit 1–10 and maxChars 1–16000');
    const terms = tokenize(query); const state = await this.state();
    const candidates = Object.values(state.lessons).filter(r => r.domain === domain && r.status === 'validated' && (!kindFilter || (r.kind ?? null) === kindFilter) && (!r.expiresAt || Date.parse(r.expiresAt) > +now)).map(record => ({ record, overlap: [...tokenize(record.cue)].filter(t => terms.has(t)).length })).filter(x => x.overlap > 0).sort((a, b) => b.overlap - a.overlap || a.record.id.localeCompare(b.record.id));
    const result = []; const excluded = []; let used = 0;
    for (const { record } of candidates) {
      try {
        const receipt = await managedPath(this.validationRoot, record.validation.receiptPath, { allowMissing: false });
        if (await fileHash(receipt) !== record.validation.receiptHash) throw new AssuranceError('RECEIPT_CHANGED', 'Receipt changed');
        for (const evidence of record.evidence) {
          const filename = await managedPath(this.evidenceRoot, evidence.relativePath, { allowMissing: false });
          if (await fileHash(filename) !== evidence.sha256) throw new AssuranceError('EVIDENCE_CHANGED', 'Evidence changed');
        }
      } catch (error) { excluded.push({ id: record.id, reason: error.code ?? 'EVIDENCE_UNAVAILABLE' }); continue; }
      const item = { id: record.id, version: record.version, domain, kind: record.kind ?? null, cue: record.cue, lesson: record.lesson, component: record.component, evidence: record.evidence, validation: record.validation };
      const size = JSON.stringify(item).length;
      if (used + size > maxChars) continue;
      result.push(item);
      used += size; if (result.length === limit) break;
    }
    return { lessons: result, excluded, returnedChars: used, source: 'validated-domain-lessons', instructions: false };
  }
  async recoverDeadLock(options) { return await this.journal.recoverDeadLock(options); }
}
