#!/usr/bin/env node
'use strict';

/**
 * GM Stop-guard wrapper for ECC plan-canvas-pending (Claude Code contract).
 * Reads the Stop payload from stdin, delegates to ECC's run(), and writes the
 * result to stdout: a {"decision":"block","reason":...} JSON when undelivered
 * canvas feedback exists, otherwise the original payload unchanged.
 * Never exits non-zero: any failure passes the payload through.
 */

const { run } = require('./plan-canvas-pending');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('error', () => { process.stdout.write(raw); });
process.stdin.on('end', async () => {
  try {
    const result = await run(raw);
    const out = result && typeof result.stdout === 'string' ? result.stdout : raw;
    process.stdout.write(out);
  } catch {
    process.stdout.write(raw);
  }
});
