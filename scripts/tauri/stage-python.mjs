import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { stagePythonWorkers } from '../python-workers/stage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_MANIFEST = path.join(ROOT, 'packaging/python-runtime.json');

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function resolvePythonTarget(platform = process.platform, arch = process.arch) {
  const osKey = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : null;
  if (!osKey) throw new Error(`PYTHON_PLATFORM_UNSUPPORTED: ${platform}`);
  const target = `${osKey}-${arch}`;
  if (!['win-x64', 'linux-x64', 'linux-arm64', 'mac-arm64', 'mac-x64'].includes(target)) {
    throw new Error(`PYTHON_TARGET_UNSUPPORTED: ${target}`);
  }
  return target;
}

export function pythonDownloadUrl(manifest, target) {
  const spec = manifest?.targets?.[target];
  if (!spec || typeof spec.pythonTarget !== 'string' || !spec.pythonTarget) {
    throw new Error(`PYTHON_MANIFEST_TARGET_MISSING: ${target}`);
  }
  const filename = `cpython-${manifest.pythonVersion}+${manifest.pythonRelease}-${spec.pythonTarget}-install_only_stripped.tar.gz`;
  return `https://github.com/astral-sh/python-build-standalone/releases/download/${manifest.pythonRelease}/${encodeURIComponent(filename)}`;
}

async function verifyCachedFile(filePath, expectedSha256) {
  try {
    const bytes = await fs.readFile(filePath);
    return sha256(bytes) === expectedSha256;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

export async function ensurePythonArchive({
  target,
  manifest,
  root = ROOT,
  cacheDirs,
  fetchImpl = fetch,
  timeoutMs = 300000,
} = {}) {
  const spec = manifest?.targets?.[target];
  if (!spec || typeof spec.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(spec.sha256)) {
    throw new Error(`PYTHON_MANIFEST_SHA256_INVALID: ${target}`);
  }
  const dirs = [
    ...(Array.isArray(cacheDirs) ? cacheDirs : []),
    path.join(root, '.build/desktop-cache/downloads'),
    path.join(root, '.build/python-runtime-cache'),
  ];
  for (const dir of dirs) {
    const candidate = path.join(dir, spec.sha256);
    if (await verifyCachedFile(candidate, spec.sha256)) {
      return { archivePath: candidate, downloaded: false, sha256: spec.sha256 };
    }
  }

  const url = pythonDownloadUrl(manifest, target);
  if (!url.startsWith('https://')) {
    throw new Error(`PYTHON_DOWNLOAD_HTTPS_REQUIRED: ${url}`);
  }
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    throw new Error(`PYTHON_DOWNLOAD_FAILED: HTTP ${response.status} ${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualSha256 = sha256(bytes);
  if (actualSha256 !== spec.sha256) {
    throw new Error(`PYTHON_ARCHIVE_SHA256_MISMATCH: expected ${spec.sha256}, got ${actualSha256}`);
  }

  const writeDir = path.join(root, '.build/python-runtime-cache');
  await fs.mkdir(writeDir, { recursive: true });
  const destination = path.join(writeDir, spec.sha256);
  const temp = path.join(writeDir, `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx' });
    await fs.rename(temp, destination);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
  return { archivePath: destination, downloaded: true, sha256: actualSha256 };
}

export async function stageBundledPython({
  outputDir,
  platform = process.platform,
  arch = process.arch,
  root = ROOT,
  manifestPath = DEFAULT_MANIFEST,
  cacheDirs,
  stageWorkers = true,
  fetchImpl = fetch,
} = {}) {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest?.schema !== 1 || !manifest.pythonVersion || !manifest.pythonRelease || !manifest.targets) {
    throw new Error('PYTHON_RUNTIME_MANIFEST_INVALID');
  }
  const target = resolvePythonTarget(platform, arch);
  const { archivePath, downloaded, sha256: archiveSha256 } = await ensurePythonArchive({
    target,
    manifest,
    root,
    cacheDirs,
    fetchImpl,
  });

  const destDir = path.join(outputDir, 'runtime/primary-runtime/dependencies/python');
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-py-stage-'));
  try {
    execFileSync('tar', ['-xzf', archivePath, '-C', tempDir], { windowsHide: true, stdio: 'pipe' });
    const extractedPythonDir = path.join(tempDir, 'python');
    const st = await fs.lstat(extractedPythonDir);
    if (!st.isDirectory()) throw new Error('PYTHON_ARCHIVE_MISSING_PYTHON_DIR');
    await fs.rm(destDir, { recursive: true, force: true });
    await fs.mkdir(path.dirname(destDir), { recursive: true });
    await fs.cp(extractedPythonDir, destDir, {
      recursive: true,
      dereference: true,
      force: true,
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }

  const relBin = platform === 'win32' ? 'python.exe' : 'bin/python3';
  const executableRelPath = `runtime/primary-runtime/dependencies/python/${relBin}`;
  const pythonBin = path.join(destDir, relBin);
  const exeBytes = await fs.readFile(pythonBin);
  const executableSha256 = sha256(exeBytes);

  let workerLayer = null;
  if (stageWorkers && platform === process.platform && arch === process.arch) {
    workerLayer = await stagePythonWorkers({
      runtimeRoot: path.join(outputDir, 'runtime'),
      python: pythonBin,
      target,
      cacheDir: path.join(root, '.build/python-worker-cache'),
    });
  }

  return {
    version: manifest.pythonVersion,
    release: manifest.pythonRelease,
    target,
    archiveSha256,
    downloaded,
    executableRelPath,
    executableSha256,
    workerLayer,
  };
}
