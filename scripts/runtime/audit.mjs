import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCandidate } from './profile.mjs';
import { npmCli, execute } from './npm.mjs';
import { sha256 } from './overlay.mjs';
import { auditEmbedded } from './embedded-audit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
try {
  const id = process.argv[2];
  if (process.argv.length !== 3 || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? '')) throw new Error('Usage: node scripts/runtime/audit.mjs <staged-candidate-id>');
  const candidate = await verifyCandidate(path.join(root, '.build/runtime', id));
  const result = await execute(process.execPath, [await npmCli(), 'audit', '--json', '--omit=dev'], { cwd: candidate.directory, timeoutMs: 120000 });
  if (result.timedOut || result.outputTruncated) throw new Error('INCOMPLETE_DEPENDENCY_AUDIT');
  const report = JSON.parse(result.output);
  if (report.error || !report.metadata?.vulnerabilities || ![0, 1].includes(result.exitCode)) throw new Error('DEPENDENCY_AUDIT_UNAVAILABLE');
  await fs.writeFile(path.join(candidate.directory, 'npm-audit.json'), result.output);
  const {rawReport,...embedded}=await auditEmbedded(candidate.directory);
  await fs.writeFile(path.join(candidate.directory,'embedded-vendor-audit.json'),rawReport);
  const direct = Object.values(report.vulnerabilities ?? {}).flatMap(item => (item.via ?? [])
    .filter(via => typeof via === 'object').map(via => ({ package: item.name, severity: via.severity, range: via.range, url: via.url })));
  const receipt = { schema: 1, status: report.metadata.vulnerabilities.total === 0 && embedded.status === 'EMBEDDED_VENDOR_AUDIT_PASSED' ? 'DEPENDENCY_AUDIT_PASSED' : 'DEPENDENCY_AUDIT_FAILED',
    candidateReceiptSha256: candidate.receiptSha256, packageLockSha256: candidate.receipt.runtimePackageLockSha256,
    reportSha256: sha256(Buffer.from(result.output)), checkedAt: new Date().toISOString(), vulnerabilities: report.metadata.vulnerabilities,
    directAdvisories: direct, embedded, releaseQualified: false };
  await fs.writeFile(path.join(candidate.directory, 'dependency-audit-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify(receipt, null, 2));
  if (receipt.status !== 'DEPENDENCY_AUDIT_PASSED') process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
