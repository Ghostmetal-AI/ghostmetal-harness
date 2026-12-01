import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function findExeFiles(dir, found = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await findExeFiles(full, found);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) found.push(full);
  }
  return found;
}

export function verifyWindowsAuthenticode(filePath) {
  if (process.platform !== 'win32') {
    throw new Error('AUTHENTICODE_VERIFY_REQUIRES_WIN32');
  }
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$sig = Get-AuthenticodeSignature -FilePath $env:GM_SIGN_CHECK_FILE',
    '[pscustomobject]@{ status = [string]$sig.Status; subject = [string]$sig.SignerCertificate.Subject; thumbprint = [string]$sig.SignerCertificate.Thumbprint } | ConvertTo-Json -Compress',
  ].join('; ');
  const res = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, GM_SIGN_CHECK_FILE: filePath },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  if (res.error || res.status !== 0) {
    throw new Error(`AUTHENTICODE_VERIFY_FAILED:${res.error?.message || res.stderr || res.status}`);
  }
  const parsed = JSON.parse((res.stdout || '').trim());
  if (parsed.status !== 'Valid') {
    throw new Error(`AUTHENTICODE_SIGNATURE_INVALID:${parsed.status}`);
  }
  return parsed;
}

export async function applySignedWindowsInstaller({
  receiptDir,
  signedDir,
  provider = 'SignPath Foundation',
  signingRequestId = '',
  signingRequestUrl = '',
  verifySignature = verifyWindowsAuthenticode,
}) {
  if (!receiptDir || !signedDir) throw new Error('RECEIPT_AND_SIGNED_DIR_REQUIRED');
  const receiptPath = path.join(path.resolve(receiptDir), 'build.json');
  const receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
  if (receipt.target !== 'win-x64') throw new Error(`EXPECTED_WIN_X64_RECEIPT:${receipt.target}`);
  if (!Array.isArray(receipt.artifacts)) throw new Error('RECEIPT_MISSING_ARTIFACTS');

  const exeIndex = receipt.artifacts.findIndex((a) => typeof a.file === 'string' && a.file.toLowerCase().endsWith('.exe'));
  if (exeIndex < 0) throw new Error('RECEIPT_MISSING_WIN_EXE');

  const signedCandidates = await findExeFiles(path.resolve(signedDir));
  if (signedCandidates.length !== 1) {
    throw new Error(`EXPECTED_EXACTLY_ONE_SIGNED_EXE:found=${signedCandidates.length}`);
  }
  const signedSrc = signedCandidates[0];
  const stat = await fs.stat(signedSrc);
  if (!stat.isFile() || stat.size < 1024) throw new Error('INVALID_SIGNED_EXE_SIZE');

  const verification = await verifySignature(signedSrc);
  if (!verification || verification.status !== 'Valid') {
    throw new Error(`AUTHENTICODE_SIGNATURE_INVALID:${verification?.status || 'missing'}`);
  }

  const targetName = receipt.artifacts[exeIndex].file;
  const destPath = path.join(path.resolve(receiptDir), targetName);
  await fs.copyFile(signedSrc, destPath);
  const newSha = await sha256File(destPath);
  const newStat = await fs.stat(destPath);

  receipt.artifacts[exeIndex] = {
    ...receipt.artifacts[exeIndex],
    bytes: newStat.size,
    sha256: newSha,
    signed: true,
    signingProvider: provider,
    signerSubject: verification.subject || undefined,
  };
  receipt.signed = true;
  receipt.signingProvider = provider;
  if (signingRequestId) receipt.signingRequestId = signingRequestId;
  if (signingRequestUrl) receipt.signingRequestUrl = signingRequestUrl;
  receipt.status = 'SIGNED_PREVIEW_PACKAGED';

  await fs.writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  return {
    status: 'SIGNED_WIN_INSTALLER_APPLIED',
    file: targetName,
    bytes: newStat.size,
    sha256: newSha,
    provider,
    subject: verification.subject || '',
  };
}

function readArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  applySignedWindowsInstaller({
    receiptDir: readArg('--receipt-dir'),
    signedDir: readArg('--signed-dir'),
    provider: readArg('--provider') || 'SignPath Foundation',
    signingRequestId: readArg('--request-id') || '',
    signingRequestUrl: readArg('--request-url') || '',
  })
    .then((res) => { console.log(JSON.stringify(res, null, 2)); })
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}
