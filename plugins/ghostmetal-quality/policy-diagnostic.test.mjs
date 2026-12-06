import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from './policy-diagnostic.mjs';

test('policy-diagnostic ignores null or missing config instead of crashing', () => {
  const ctx = { get: () => null };
  assert.doesNotThrow(() => apply(ctx));
  assert.doesNotThrow(() => apply(ctx, null));
  assert.doesNotThrow(() => apply(ctx, {}));
});

test('policy-diagnostic writes JSON when output path is provided', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-policy-diag-'));
  const output = path.join(dir, 'diag.json');
  try {
    const ctx = { get: name => (name === 'loader' ? { entries: () => [] } : null) };
    apply(ctx, { output });
    const parsed = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(parsed.pid, process.pid);
    assert.deepEqual(parsed.rows, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
