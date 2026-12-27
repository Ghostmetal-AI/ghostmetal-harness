import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyCandidate, isolatedPath } from '../runtime/profile.mjs';
import { sha256, verifyPlainFile } from '../runtime/overlay.mjs';
import { sanitizeBytecode } from '../desktop/sanitize-bytecode.mjs';
import { stageBundledPython } from './stage-python.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function exists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

async function copyDirectoryPlain(src, dst, { dereference = false } = {}) {
  await fs.mkdir(dst, { recursive: true });
  await fs.cp(src, dst, {
    recursive: true,
    dereference,
    errorOnExist: false,
    force: true,
  });
}

export function isPosixExecutablePath(relPath, mode = 0) {
  const normalized = String(relPath ?? '').replaceAll('\\', '/');
  if (normalized === 'runtime/node/bin/node' || normalized.endsWith('.sh')) return true;
  if (normalized.includes('node_modules/.bin/') && !/\.(?:cmd|ps1|bat)$/i.test(normalized)) return true;
  if (/^(?:python(?:\d+(?:\.\d+)?)?)$/i.test(path.posix.basename(normalized)) && normalized.includes('/bin/')) return true;
  return (Number(mode) & 0o100) !== 0;
}

export async function normalizePosixPermissions(rootDir, { platform = process.platform } = {}) {
  if (platform === 'win32') return { adjustedDirs: 0, adjustedFiles: 0 };
  let adjustedDirs = 0;
  let adjustedFiles = 0;
  async function walk(dir) {
    await fs.chmod(dir, 0o755);
    adjustedDirs++;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).replaceAll('\\', '/');
        const st = await fs.lstat(full);
        const targetMode = isPosixExecutablePath(rel, st.mode) ? 0o755 : 0o644;
        await fs.chmod(full, targetMode);
        adjustedFiles++;
      }
    }
  }
  await walk(rootDir);
  return { adjustedDirs, adjustedFiles };
}

const TS_ENTRY_REF_RE = /(?<!\.d)\.(?:tsx?|mts|cts)\b/i;
const PROTECTED_DOC_RE = /^(?:LICENSE|LICENCE|NOTICE|COPYING)/i;

async function readPkgPrunePolicy(pkgDir) {
  let referencesTsInEntry = false;
  let hasCompiledSibling = false;
  try {
    const pkgJson = JSON.parse(await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8'));
    const entryFields = JSON.stringify({
      main: pkgJson.main,
      module: pkgJson.module,
      bin: pkgJson.bin,
      exports: pkgJson.exports,
    });
    referencesTsInEntry = TS_ENTRY_REF_RE.test(entryFields);
  } catch {}
  for (const compiledDir of ['lib', 'dist']) {
    try {
      const st = await fs.lstat(path.join(pkgDir, compiledDir));
      if (st.isDirectory()) {
        hasCompiledSibling = true;
        break;
      }
    } catch {}
  }
  return { pruneSrcTs: !referencesTsInEntry && hasCompiledSibling };
}

function parseSemverTriplet(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[+-].*)?$/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major < 1 || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
  return { major, minor, patch };
}

function compareSemverTriplet(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

async function readPackageVersion(pkgDir) {
  try {
    const raw = await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8');
    return parseSemverTriplet(JSON.parse(raw)?.version);
  } catch {
    return null;
  }
}

async function measureDirectoryStats(dirPath) {
  let files = 0;
  let bytes = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else {
        files += 1;
        try {
          const st = await fs.lstat(fullPath);
          bytes += st.size;
        } catch {
          // ignore transient stat error
        }
      }
    }
  }
  return { files, bytes };
}

async function listNodeModulesPackages(nmDir) {
  const packages = [];
  let entries;
  try {
    entries = await fs.readdir(nmDir, { withFileTypes: true });
  } catch {
    return packages;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      const scopeDir = path.join(nmDir, entry.name);
      let scopedEntries;
      try {
        scopedEntries = await fs.readdir(scopeDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const scoped of scopedEntries) {
        if (!scoped.isDirectory() || scoped.name.startsWith('.')) continue;
        packages.push({
          name: `${entry.name}/${scoped.name}`,
          dir: path.join(scopeDir, scoped.name),
          scopeDir,
        });
      }
    } else {
      packages.push({
        name: entry.name,
        dir: path.join(nmDir, entry.name),
        scopeDir: null,
      });
    }
  }
  return packages;
}

async function removeDirIfEmpty(dirPath) {
  try {
    const remaining = await fs.readdir(dirPath);
    if (remaining.length === 0) {
      await fs.rmdir(dirPath);
    }
  } catch {
    // ignore missing or non-empty directory
  }
}

async function hasIntermediateNodeModulesCopy(rootNodeModules, nestedNmDir, pkgName) {
  const rel = path.relative(rootNodeModules, nestedNmDir);
  const parts = rel.split(path.sep);
  let cursor = rootNodeModules;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cursor = path.join(cursor, parts[i]);
    if (parts[i] === 'node_modules' && cursor !== rootNodeModules && cursor !== nestedNmDir) {
      try {
        await fs.access(path.join(cursor, pkgName));
        return true;
      } catch {
        // not present at this ancestor node_modules
      }
    }
  }
  return false;
}

/**
 * Remove duplicate nested packages from runtime node_modules when top-level
 * carries the same major version and >= semver triplet.
 */
export async function dedupeNestedNodeModules(nodeModulesDir, { protectedRelPaths = new Set() } = {}) {
  const topPackages = await listNodeModulesPackages(nodeModulesDir);
  const topVersions = new Map();
  for (const pkg of topPackages) {
    const ver = await readPackageVersion(pkg.dir);
    if (ver) topVersions.set(pkg.name, ver);
  }

  const protectedDirPrefixes = new Set();
  for (const rel of protectedRelPaths) {
    const normalized = String(rel).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!normalized) continue;
    const segments = normalized.split('/');
    for (let i = 1; i <= segments.length; i += 1) {
      protectedDirPrefixes.add(segments.slice(0, i).join('/'));
    }
  }

  let dedupedPackages = 0;
  let dedupedFiles = 0;
  let dedupedBytes = 0;

  // Traverse package trees top-down so intermediate ancestor checks stay accurate.
  const queue = topPackages.map((pkg) => pkg.dir);
  while (queue.length > 0) {
    const pkgDir = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(pkgDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const childPath = path.join(pkgDir, entry.name);
      if (entry.name !== 'node_modules') {
        queue.push(childPath);
        continue;
      }

      const nestedPackages = await listNodeModulesPackages(childPath);
      for (const nested of nestedPackages) {
        const relPkg = path.relative(nodeModulesDir, nested.dir).replace(/\\/g, '/');
        const topVer = topVersions.get(nested.name);
        const nestedVer = topVer ? await readPackageVersion(nested.dir) : null;
        const canDedupe =
          Boolean(topVer && nestedVer) &&
          !protectedDirPrefixes.has(relPkg) &&
          nestedVer.major === topVer.major &&
          compareSemverTriplet(topVer, nestedVer) >= 0 &&
          !(await hasIntermediateNodeModulesCopy(nodeModulesDir, childPath, nested.name));

        if (canDedupe) {
          const stats = await measureDirectoryStats(nested.dir);
          await fs.rm(nested.dir, { recursive: true, force: true });
          dedupedPackages += 1;
          dedupedFiles += stats.files;
          dedupedBytes += stats.bytes;
          if (nested.scopeDir) {
            await removeDirIfEmpty(nested.scopeDir);
          }
        } else {
          queue.push(nested.dir);
        }
      }
      await removeDirIfEmpty(childPath);
    }
  }

  return { dedupedPackages, dedupedFiles, dedupedBytes };
}

export async function pruneNonRuntimeNodeModules(nodeModulesDir, { protectedRelPaths = new Set() } = {}) {
  let prunedCount = 0;
  let prunedBytes = 0;

  async function walkNodeModulesDir(nmDir) {
    let entries;
    try {
      entries = await fs.readdir(nmDir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const full = path.join(nmDir, entry.name);
      if (entry.name.startsWith('@')) {
        let scopedEntries;
        try {
          scopedEntries = await fs.readdir(full, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const sub of scopedEntries) {
          if (!sub.isDirectory() || sub.isSymbolicLink()) continue;
          const pkgDir = path.join(full, sub.name);
          await walkPackageDir(pkgDir, pkgDir, await readPkgPrunePolicy(pkgDir));
        }
        try {
          if ((await fs.readdir(full)).length === 0) await fs.rmdir(full);
        } catch {}
      } else {
        await walkPackageDir(full, full, await readPkgPrunePolicy(full));
      }
    }
  }

  async function walkPackageDir(dir, pkgRoot, policy) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') {
          await walkNodeModulesDir(full);
        } else {
          await walkPackageDir(full, pkgRoot, policy);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (PROTECTED_DOC_RE.test(entry.name)) continue;
      const relRoot = path.relative(nodeModulesDir, full).replaceAll('\\', '/');
      if (protectedRelPaths.has(relRoot)) continue;

      const low = entry.name.toLowerCase();
      const relPkg = path.relative(pkgRoot, full).replaceAll('\\', '/');
      const inSrcSubdir = relPkg.startsWith('src/') || relPkg.includes('/src/');
      const isDts = low.endsWith('.d.ts') || low.endsWith('.d.mts') || low.endsWith('.d.cts');
      const isMapOrBuildInfo = low.endsWith('.map') || low.endsWith('.tsbuildinfo');
      const isMarkdown = low.endsWith('.md') || low.endsWith('.markdown');
      const isPrunableSrcTs = policy.pruneSrcTs
        && inSrcSubdir
        && !isDts
        && (low.endsWith('.ts') || low.endsWith('.tsx') || low.endsWith('.mts') || low.endsWith('.cts'));

      if (isDts || isMapOrBuildInfo || isMarkdown || isPrunableSrcTs) {
        const st = await fs.lstat(full);
        await fs.unlink(full);
        prunedCount++;
        prunedBytes += st.size;
      }
    }
    if (dir !== nodeModulesDir) {
      try {
        if ((await fs.readdir(dir)).length === 0) await fs.rmdir(dir);
      } catch {}
    }
  }

  await walkNodeModulesDir(nodeModulesDir);
  return { prunedCount, prunedBytes };
}

async function scanStagedTree(rootDir) {
  let fileCount = 0;
  let asarCount = 0;
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (/\.asar(?:\.unpacked)?$/i.test(entry.name)) {
        asarCount++;
      }
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`TAURI_STAGE_SYMLINK_FORBIDDEN: ${path.relative(rootDir, full)}`);
      }
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        fileCount++;
      } else {
        throw new Error(`TAURI_STAGE_SPECIAL_FILE_FORBIDDEN: ${path.relative(rootDir, full)}`);
      }
    }
  }
  await walk(rootDir);
  if (asarCount > 0) throw new Error('TAURI_STAGE_ASAR_FORBIDDEN');
  return { fileCount, asarCount };
}

export async function stageTauriResources(id, options = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? '')) {
    throw new Error('INVALID_CANDIDATE_ID');
  }
  const root = path.resolve(options.root ?? ROOT);
  const candidateDir = options.candidateDir
    ? path.resolve(options.candidateDir)
    : path.join(root, '.build/runtime', id);
  const outputDir = options.outputDir
    ? path.resolve(options.outputDir)
    : path.join(root, '.build/tauri-resources', id);
  const scopeRoot = options.scopeRoot
    ? path.resolve(options.scopeRoot)
    : path.join(root, '.build');

  let candidateReceiptSha256;
  let candidateReceipt;
  if (!options.candidateDir && root === ROOT) {
    const checked = await verifyCandidate(candidateDir);
    candidateReceipt = checked.receipt;
    candidateReceiptSha256 = checked.receiptSha256;
  } else {
    const receiptBytes = await fs.readFile(path.join(candidateDir, 'staging-receipt.json'));
    candidateReceipt = JSON.parse(receiptBytes.toString('utf8'));
    if (!['RUNTIME_CANDIDATE_STAGED', 'RUNTIME_BASELINE_STAGED'].includes(candidateReceipt.status)) {
      throw new Error('INVALID_STAGING_RECEIPT');
    }
    candidateReceiptSha256 = sha256(receiptBytes);
  }

  if (!options.outputDir && root === ROOT) {
    await isolatedPath(outputDir);
  }

  if (options.force && await exists(outputDir)) {
    const rel = path.relative(scopeRoot, outputDir);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error('TAURI_STAGE_OUTPUT_OUTSIDE_SCOPE');
    }
    await fs.rm(outputDir, { recursive: true, force: true });
  }

  await fs.mkdir(path.dirname(outputDir), { recursive: true });
  await fs.mkdir(outputDir, { recursive: false });

  const stagedEntries = [];

  const stagedNodeModulesDir = path.join(outputDir, 'runtime/node_modules');
  const nodeModulesSrc = path.join(candidateDir, 'node_modules');
  if (!(await exists(nodeModulesSrc))) throw new Error('CANDIDATE_NODE_MODULES_MISSING');
  await copyDirectoryPlain(nodeModulesSrc, stagedNodeModulesDir, { dereference: true });
  stagedEntries.push('runtime/node_modules');

  const retiredPackages = {
    'node-pty': 'retired_in_tauri_v2',
  };
  const retiredNodePtyDir = path.join(stagedNodeModulesDir, 'node-pty');
  if (await exists(retiredNodePtyDir)) {
    await fs.rm(retiredNodePtyDir, { recursive: true, force: true });
  }

  // Prune redundant WASM LibreOffice engine when the native platform kit is bundled.
  const targetArch = candidateReceipt.arch || process.arch;
  const nativeLoKitDir = path.join(
    stagedNodeModulesDir,
    `@deepseek-ai/libreoffice-kit-${process.platform}-${targetArch}`,
  );
  const wasmLoKitDir = path.join(stagedNodeModulesDir, '@deepseek-ai/libreoffice-kit-wasm');
  if ((await exists(nativeLoKitDir)) && (await exists(wasmLoKitDir))) {
    await fs.rm(wasmLoKitDir, { recursive: true, force: true });
    retiredPackages['@deepseek-ai/libreoffice-kit-wasm'] = 'redundant_with_native_libreoffice_kit';
  }

  // Prune unused experimental inspector package.
  const inspectorDir = path.join(stagedNodeModulesDir, '@deepseek-ai/dsh-experimental-inspector');
  if (await exists(inspectorDir)) {
    await fs.rm(inspectorDir, { recursive: true, force: true });
    retiredPackages['@deepseek-ai/dsh-experimental-inspector'] = 'unused_experimental_inspector';
  }

  // Prune native @napi-rs/keyring-* binaries (replaced by Rust vault).
  const napiRsScopeDir = path.join(stagedNodeModulesDir, '@napi-rs');
  if (await exists(napiRsScopeDir)) {
    const scopeEntries = await fs.readdir(napiRsScopeDir, { withFileTypes: true });
    for (const scopeEntry of scopeEntries) {
      if (!scopeEntry.isDirectory() || !scopeEntry.name.startsWith('keyring-')) continue;
      await fs.rm(path.join(napiRsScopeDir, scopeEntry.name), { recursive: true, force: true });
      retiredPackages[`@napi-rs/${scopeEntry.name}`] = 'replaced_by_rust_vault';
    }
    const remainingNapi = await fs.readdir(napiRsScopeDir);
    if (remainingNapi.length === 0) {
      await fs.rmdir(napiRsScopeDir);
    }
  }

  const overlayPath = path.join(root, 'patches/runtime-overlay.json');
  const overlayBytes = await fs.readFile(overlayPath);
  const overlay = JSON.parse(overlayBytes.toString('utf8'));
  if (overlay?.schema !== 1 || !Array.isArray(overlay.packages)) {
    throw new Error('INVALID_OVERLAY_MANIFEST');
  }

  const protectedRelPaths = new Set();
  for (const p of overlay.guardRuntimePaths ?? []) {
    if (typeof p === 'string' && p.startsWith('runtime/node_modules/')) {
      protectedRelPaths.add(p.slice('runtime/node_modules/'.length));
    }
  }
  for (const pkg of overlay.packages) {
    for (const entry of pkg.files ?? []) {
      protectedRelPaths.add(`${pkg.name}/${entry.path}`);
    }
  }
  const deduped = await dedupeNestedNodeModules(stagedNodeModulesDir, {
    protectedRelPaths,
  });
  const { prunedCount, prunedBytes } = await pruneNonRuntimeNodeModules(stagedNodeModulesDir, {
    protectedRelPaths,
  });

  for (const metaFile of ['package.json', 'package-lock.json']) {
    const srcMeta = path.join(candidateDir, metaFile);
    if (await exists(srcMeta)) {
      await fs.copyFile(srcMeta, path.join(outputDir, 'runtime', metaFile));
      stagedEntries.push(`runtime/${metaFile}`);
    }
  }

  for (const folder of ['plugins', 'skills', 'agents']) {
    const srcFolder = path.join(candidateDir, folder);
    if (await exists(srcFolder)) {
      await copyDirectoryPlain(srcFolder, path.join(outputDir, folder), { dereference: false });
      stagedEntries.push(folder);
    } else if (folder === 'plugins' && candidateReceipt.pluginsIncluded) {
      throw new Error('CANDIDATE_PLUGINS_MISSING');
    }
  }

  const sidecarSrc = path.join(root, 'scripts/tauri/sidecar-entry.mjs');
  const sidecarDst = path.join(outputDir, 'scripts/tauri/sidecar-entry.mjs');
  await fs.mkdir(path.dirname(sidecarDst), { recursive: true });
  await fs.copyFile(sidecarSrc, sidecarDst);
  stagedEntries.push('scripts/tauri/sidecar-entry.mjs');

  for (const optionalTauriScript of ['cli-entry.mjs', 'cli-bridge-plugin.mjs', 'esm-resolve-hook.mjs', 'fast-realpath.mjs', 'boot-prefetch.mjs', 'boot-files.json', 'legacy-migration.mjs']) {
    const srcScript = path.join(root, 'scripts/tauri', optionalTauriScript);
    if (await exists(srcScript)) {
      const dstScript = path.join(outputDir, 'scripts/tauri', optionalTauriScript);
      await fs.copyFile(srcScript, dstScript);
      stagedEntries.push(`scripts/tauri/${optionalTauriScript}`);
    }
  }

  let bundledPython = null;
  const includePython = options.includePython ?? (!options.candidateDir && root === ROOT);
  if (includePython) {
    bundledPython = await stageBundledPython({
      outputDir,
      platform: process.platform,
      arch: targetArch,
      root,
      stageWorkers: options.stageWorkers ?? true,
    });
    stagedEntries.push('runtime/primary-runtime/dependencies/python');
    if (bundledPython.workerLayer) {
      stagedEntries.push('runtime/gm-python-workers');
    }
  }

  const sanitized = await sanitizeBytecode({ directory: outputDir, scopeRoot });
  const bytecodeCheck = await sanitizeBytecode({ directory: outputDir, scopeRoot, checkOnly: true });
  if (bytecodeCheck.status !== 'PYTHON_BYTECODE_ABSENT' || bytecodeCheck.count !== 0) {
    throw new Error('TAURI_STAGE_BYTECODE_REMAINING');
  }

  await normalizePosixPermissions(outputDir);

  const { fileCount, asarCount } = await scanStagedTree(outputDir);

  const verifiedOverlayFiles = [];
  for (const pkg of overlay.packages) {
    const pkgRoot = path.join(outputDir, 'runtime/node_modules', pkg.name);
    const pkgJson = JSON.parse(await fs.readFile(await verifyPlainFile(pkgRoot, 'package.json'), 'utf8'));
    if (pkgJson.name !== pkg.name || pkgJson.version !== pkg.version) {
      throw new Error(`OVERLAY_PACKAGE_VERSION_MISMATCH: ${pkg.name}`);
    }
    for (const entry of pkg.files) {
      const targetFile = await verifyPlainFile(pkgRoot, entry.path);
      const actualSha256 = sha256(await fs.readFile(targetFile));
      if (actualSha256 !== entry.afterSha256) {
        throw new Error(`OVERLAY_FILE_HASH_MISMATCH: ${pkg.name}/${entry.path}`);
      }
      verifiedOverlayFiles.push({
        package: pkg.name,
        path: entry.path,
        sha256: actualSha256,
      });
    }
  }

  const receipt = {
    schema: 1,
    status: 'TAURI_RESOURCES_STAGED',
    carrier: 'tauri-v2',
    candidate: id,
    candidateReceiptSha256,
    platform: process.platform,
    arch: targetArch,
    ...(targetArch !== process.arch ? { hostArch: process.arch } : {}),
    asarPresent: asarCount > 0,
    bytecodeSanitized: true,
    bytecodeRemovedCount: sanitized.count,
    pycCount: bytecodeCheck.count,
    stagedFileCount: fileCount,
    dedupedNestedPackages: deduped.dedupedPackages,
    dedupedNestedFiles: deduped.dedupedFiles,
    dedupedNestedBytes: deduped.dedupedBytes,
    prunedNonRuntimeCount: prunedCount,
    prunedNonRuntimeBytes: prunedBytes,
    stagedEntries,
    overlaySha256: sha256(overlayBytes),
    overlayPackages: overlay.packages.length,
    overlayFiles: verifiedOverlayFiles.length,
    verifiedOverlayFiles,
    retiredElectronGates: {
      'narb-source.json': 'retired_in_tauri_v2',
      'office-asar-compat.json': 'retired_in_tauri_v2',
    },
    retiredPackages,
    ...(bundledPython ? { bundledPython } : {}),
    releaseQualified: false,
  };

  const receiptPath = path.join(outputDir, 'tauri-staging-receipt.json');
  await fs.writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');

  return { receipt, outputDir, receiptPath };
}

async function runCli() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      'no-python': { type: 'boolean', default: false },
    },
  });
  const id = positionals[0];
  if (!id || positionals.length > 1) {
    throw new Error('Usage: node scripts/tauri/stage-resources.mjs <candidate-id> [--force] [--no-python]');
  }
  const result = await stageTauriResources(id, {
    force: values.force,
    ...(values['no-python'] ? { includePython: false } : {}),
  });
  console.log(JSON.stringify({
    status: result.receipt.status,
    carrier: result.receipt.carrier,
    candidate: result.receipt.candidate,
    outputDir: result.outputDir,
    receiptPath: result.receiptPath,
    overlayPackages: result.receipt.overlayPackages,
    overlayFiles: result.receipt.overlayFiles,
    pycCount: result.receipt.pycCount,
    asarPresent: result.receipt.asarPresent,
    retiredElectronGates: result.receipt.retiredElectronGates,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
