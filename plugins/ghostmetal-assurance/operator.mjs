#!/usr/bin/env node
import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { LessonStore, AssuranceError } from './lib/lessons.mjs';

const HELP = `GhostMetal lesson operator (local CLI, not a model tool)

Usage:
  node operator.mjs --help
  node operator.mjs --state-dir DIR --evidence-root DIR --validation-root DIR status [ID]
  node operator.mjs --state-dir DIR --evidence-root DIR --validation-root DIR promote ID VERSION RECEIPT_PATH RECEIPT_SHA256
  node operator.mjs --state-dir DIR --evidence-root DIR --validation-root DIR retire ID VERSION --reason TEXT [--superseded-by ID]
  node operator.mjs --state-dir DIR --evidence-root DIR --validation-root DIR revise ID VERSION --input-file JSON --reason TEXT

RECEIPT_PATH is relative to validation-root. Revised lesson fields are read from JSON.
Only kind, cue, lesson, component, evidence, confidence, expiresAt may be revised.
Promotion requires the existing trusted validation receipt and matching evidence hashes.
This CLI is an operator interface only; filesystem/OS permissions must enforce separation.
`;

function invalid(message) { throw new AssuranceError('CLI_USAGE', message); }
function version(value) {
  if (!/^[1-9]\d*$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) invalid('VERSION must be a positive safe integer');
  return Number(value);
}
function requiredOptions(values) {
  for (const name of ['state-dir', 'evidence-root', 'validation-root']) if (!values[name]?.trim()) invalid(`--${name} is required`);
}

export async function runOperator(args, { stdout = text => process.stdout.write(text) } = {}) {
  const { values, positionals } = parseArgs({ args, strict: true, allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' },
    'state-dir': { type: 'string' },
    'evidence-root': { type: 'string' },
    'validation-root': { type: 'string' },
    'input-file': { type: 'string' },
    reason: { type: 'string' },
    'superseded-by': { type: 'string' },
  } });
  if (values.help) { stdout(HELP); return { help: true }; }
  const [command, ...rest] = positionals;
  if (!['status', 'promote', 'retire', 'revise'].includes(command)) invalid('Choose status, promote, retire, or revise; use --help');
  requiredOptions(values);
  if (command === 'status' && rest.length > 1) invalid('status accepts at most one ID');
  if (command === 'promote' && rest.length !== 4) invalid('promote requires ID VERSION RECEIPT_PATH RECEIPT_SHA256');
  if ((command === 'retire' || command === 'revise') && rest.length !== 2) invalid(`${command} requires ID VERSION`);
  if ((command === 'retire' || command === 'revise') && !values.reason?.trim()) invalid('--reason is required');
  if (command === 'revise' && !values['input-file']) invalid('--input-file is required for revise');
  if (command !== 'revise' && values['input-file']) invalid('--input-file is only accepted for revise');
  if (command !== 'retire' && values['superseded-by']) invalid('--superseded-by is only accepted for retire');

  const store = new LessonStore({ stateDir: values['state-dir'], evidenceRoot: values['evidence-root'], validationRoot: values['validation-root'] });
  let result;
  if (command === 'status') {
    const state = await store.state();
    if (rest[0]) {
      result = state.lessons[rest[0]];
      if (!result) throw new AssuranceError('LESSON_NOT_FOUND', `No lesson ${rest[0]}`);
    } else {
      const counts = await store.summary();
      result = { schemaVersion: state.schemaVersion, eventCount: state.events.length, counts, lessons: Object.values(state.lessons).map(({ id, version, status, domain, roundId, kind, component, cue, validation, supersededBy }) => ({ id, version, status, domain, roundId, kind: kind ?? null, component, cue, validation, supersededBy })) };
    }
  } else if (command === 'promote') {
    result = await store.validate({ id: rest[0], expectedVersion: version(rest[1]), receiptPath: rest[2], receiptHash: rest[3] });
  } else if (command === 'retire') {
    result = await store.deprecate({ id: rest[0], expectedVersion: version(rest[1]), reason: values.reason, supersededBy: values['superseded-by'] ?? null });
  } else {
    const payload = JSON.parse(await fs.readFile(values['input-file'], 'utf8'));
    if (!payload || Array.isArray(payload) || typeof payload !== 'object') invalid('Revision JSON must be an object');
    const allowed = new Set(['kind', 'cue', 'lesson', 'component', 'evidence', 'confidence', 'expiresAt']);
    for (const key of Object.keys(payload)) if (!allowed.has(key)) invalid(`Revision field ${key} is not supported`);
    if (!Object.keys(payload).length) invalid('Revision JSON must change at least one supported field');
    result = await store.revise({ ...payload, id: rest[0], expectedVersion: version(rest[1]), reason: values.reason });
  }
  stdout(JSON.stringify({ ok: true, command, result }, null, 2) + '\n');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await runOperator(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write(JSON.stringify({ ok: false, code: error.code ?? 'OPERATOR_ERROR', error: error.message }) + '\n');
    process.exitCode = 1;
  }
}
