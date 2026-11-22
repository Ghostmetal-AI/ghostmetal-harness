import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCandidate, isolatedEnvironment } from './profile.mjs';
import { execute } from './npm.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
try {
  const id = process.argv[2];
  if (process.argv.length !== 3 || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? '')) throw new Error('Usage: security-smoke.mjs <staged-candidate-id>');
  const candidate = await verifyCandidate(path.join(root, '.build/runtime', id));
  const result = await execute(process.execPath, [path.join(root, 'tests/runtime/fixtures/security-probe.mjs'), candidate.directory],
    { cwd: candidate.directory, env: await isolatedEnvironment(path.join(candidate.directory, 'security-smoke-home'), candidate.directory), timeoutMs: 8000 });
  if (result.exitCode !== 0 || result.timedOut || result.outputTruncated) throw new Error('SECURITY_SMOKE_FAILED: ' + result.output.slice(0, 1500));
  const checks = JSON.parse(result.output);
  const receipt = { schema: 1, status: 'SECURITY_REGRESSION_SMOKE_PASSED', candidateReceiptSha256: candidate.receiptSha256, checks, releaseQualified: false };
  await fs.writeFile(path.join(candidate.directory, 'security-smoke-result.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
