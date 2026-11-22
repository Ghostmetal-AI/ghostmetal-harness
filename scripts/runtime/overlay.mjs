import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
export function sourceText(bytes) {
  const text = Buffer.from(bytes).toString('utf8');
  if (!Buffer.from(text).equals(Buffer.from(bytes))) throw new Error('SOURCE_NOT_UTF8');
  return text;
}
export function relativePath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.split('/').some(p => !p || p === '.' || p === '..')
    || relative.includes(':') || relative.includes('\0') || path.isAbsolute(relative)) throw new Error('UNSAFE_RELATIVE_PATH');
  const filename = path.resolve(root, relative);
  if (!filename.startsWith(path.resolve(root) + path.sep)) throw new Error('PATH_OUTSIDE_ROOT');
  return filename;
}

// Patience-style unique line anchors produce reviewable edits without an external diff dependency.
export function makePatch(beforeBytes, afterBytes) {
  const before = sourceText(beforeBytes), after = sourceText(afterBytes);
  const old = lines(before), next = lines(after), edits = [];
  const offsets = [0]; for (const line of old) offsets.push(offsets.at(-1) + line.length);
  function compare(a, b, c, d, depth = 0) {
    while (a < b && c < d && old[a] === next[c]) { a++; c++; }
    while (a < b && c < d && old[b - 1] === next[d - 1]) { b--; d--; }
    if (a === b && c === d) return;
    const left = new Map(), right = new Map();
    if (depth < 64) {
      for (let i = a; i < b; i++) left.set(old[i], left.has(old[i]) ? -1 : i);
      for (let j = c; j < d; j++) right.set(next[j], right.has(next[j]) ? -1 : j);
    }
    const pairs = [];
    for (const [line, i] of left) { const j = right.get(line); if (i >= 0 && j >= 0) pairs.push([i, j]); }
    const tails = [], parents = [];
    for (let k = 0; k < pairs.length; k++) {
      let low = 0, high = tails.length;
      while (low < high) { const mid = (low + high) >>> 1; if (pairs[tails[mid]][1] < pairs[k][1]) low = mid + 1; else high = mid; }
      parents[k] = low ? tails[low - 1] : -1; tails[low] = k;
    }
    const anchors = [];
    for (let k = tails.at(-1); k !== undefined && k !== -1; k = parents[k]) anchors.push(pairs[k]);
    anchors.reverse();
    if (!anchors.length) { edits.push({ offset: offsets[a], remove: old.slice(a, b).join(''), insert: next.slice(c, d).join('') }); return; }
    for (const [i, j] of anchors) { compare(a, i, c, j, depth + 1); a = i + 1; c = j + 1; }
    compare(a, b, c, d, depth + 1);
  }
  compare(0, old.length, 0, next.length);
  const patch = { schema: 1, encoding: 'utf8', offsets: 'utf16-code-units', beforeSha256: sha256(beforeBytes), afterSha256: sha256(afterBytes), edits };
  if (!applyPatch(beforeBytes, patch).equals(Buffer.from(afterBytes))) throw new Error('PATCH_ROUNDTRIP_FAILED');
  return patch;
}

export function applyPatch(bytes, patch) {
  if (patch?.schema !== 1 || patch.encoding !== 'utf8' || patch.offsets !== 'utf16-code-units'
    || !Array.isArray(patch.edits) || (patch.beforeSha256 === null ? bytes.length !== 0 : sha256(bytes) !== patch.beforeSha256)) throw new Error('PATCH_PREIMAGE_MISMATCH');
  const before = sourceText(bytes), output = [];
  let cursor = 0;
  for (const edit of patch.edits) {
    if (!Number.isSafeInteger(edit.offset) || edit.offset < cursor || edit.offset > before.length
      || typeof edit.remove !== 'string' || typeof edit.insert !== 'string'
      || before.slice(edit.offset, edit.offset + edit.remove.length) !== edit.remove) throw new Error('INVALID_PATCH_EDIT');
    output.push(before.slice(cursor, edit.offset), edit.insert); cursor = edit.offset + edit.remove.length;
  }
  output.push(before.slice(cursor));
  const result = Buffer.from(output.join(''));
  if (sha256(result) !== patch.afterSha256) throw new Error('PATCH_POSTIMAGE_MISMATCH');
  return result;
}

export async function verifyPlainFile(root, relative) {
  const filename = relativePath(root, relative), stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('EXPECTED_PLAIN_FILE');
  const real = await fs.realpath(filename), realRoot = await fs.realpath(root);
  if (!real.startsWith(realRoot + path.sep)) throw new Error('FILE_LINK_OUTSIDE_ROOT');
  return filename;
}

export async function applyOverlay({ directory, manifest, patchesDirectory }) {
  if (manifest?.schema !== 1 || !Array.isArray(manifest.packages)) throw new Error('INVALID_OVERLAY_MANIFEST');
  const changes = [], checked = [];
  const paths = manifest.packages.flatMap(pkg => pkg.files.map(f => `runtime/node_modules/${pkg.name}/${f.path}`)).sort();
  if (manifest.guardRuntimePaths && JSON.stringify(paths) !== JSON.stringify([...manifest.guardRuntimePaths].sort())) throw new Error('INCOMPLETE_GUARD_COVERAGE');
  // Complete all validation before changing any candidate source file.
  for (const pkg of manifest.packages) {
    const pkgRoot = relativePath(directory, `node_modules/${pkg.name}`);
    const packageJson = JSON.parse(await fs.readFile(await verifyPlainFile(pkgRoot, 'package.json'), 'utf8'));
    if (packageJson.name !== pkg.name || packageJson.version !== pkg.version) throw new Error(`PACKAGE_VERSION_MISMATCH: ${pkg.name}`);
    for (const entry of pkg.files) {
      const filename = relativePath(pkgRoot, entry.path);
      let before;
      if (entry.beforeSha256 === null) {
        try { await fs.lstat(filename); throw new Error('ADDED_FILE_ALREADY_EXISTS'); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        const parent = await fs.realpath(path.dirname(filename)), realRoot = await fs.realpath(pkgRoot);
        if (parent !== realRoot && !parent.startsWith(realRoot + path.sep)) throw new Error('FILE_LINK_OUTSIDE_ROOT');
        before = null;
      } else {
        await verifyPlainFile(pkgRoot, entry.path); before = await fs.readFile(filename);
        if (sha256(before) !== entry.beforeSha256) throw new Error(`BASELINE_HASH_MISMATCH: ${pkg.name}/${entry.path}`);
      }
      if (entry.patch) {
        const patchBytes = await fs.readFile(await verifyPlainFile(patchesDirectory, entry.patch));
        if (sha256(patchBytes) !== entry.patchSha256) throw new Error('PATCH_FILE_HASH_MISMATCH');
        const patch = JSON.parse(patchBytes);
        if (patch.beforeSha256 !== entry.beforeSha256 || patch.afterSha256 !== entry.afterSha256) throw new Error('PATCH_IDENTITY_MISMATCH');
        changes.push({ filename, before, after: applyPatch(before ?? Buffer.alloc(0), patch) });
      } else if (entry.afterSha256 !== entry.beforeSha256) throw new Error('MISSING_REQUIRED_PATCH');
      checked.push({ package: pkg.name, path: entry.path, sha256: entry.afterSha256 });
    }
  }
  const applied = [];
  try {
    for (const change of changes) {
      if (change.before !== null && !Buffer.from(await fs.readFile(change.filename)).equals(change.before)) throw new Error('CONCURRENT_SOURCE_CHANGE');
      // Only a fresh disposable candidate is accepted by stage.mjs. Rollback below protects partial application.
      await fs.writeFile(change.filename, change.after, { flag: change.before === null ? 'wx' : 'w' }); applied.push(change);
    }
    for (const change of applied) if (!Buffer.from(await fs.readFile(change.filename)).equals(change.after)) throw new Error('POST_APPLY_HASH_MISMATCH');
  } catch (error) {
    for (const change of applied.reverse()) {
      if (!Buffer.from(await fs.readFile(change.filename)).equals(change.after)) throw new Error('OVERLAY_ROLLBACK_CONFLICT', { cause: error });
      if (change.before === null) await fs.unlink(change.filename); else await fs.writeFile(change.filename, change.before);
    }
    throw error;
  }
  return { status: 'OVERLAY_APPLIED', checkedFiles: checked.length, changedFiles: changes.length, files: checked };
}
