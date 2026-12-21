import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function normalizeKey(dirPath, platform = process.platform) {
  const resolved = path.resolve(dirPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function canonicalDir(dirPath, platform = process.platform) {
  try {
    const real = await fs.realpath(dirPath);
    const stat = await fs.stat(real);
    if (!stat.isDirectory()) return null;
    return {real, key: platform === 'win32' ? real.toLowerCase() : real};
  } catch {
    return null;
  }
}

export function defaultTargetHome({env = process.env, platform = process.platform, homedir = os.homedir()} = {}) {
  if (env.DSH_HOME) return path.resolve(env.DSH_HOME);
  if (env.GM_HOME) return path.resolve(env.GM_HOME);
  if (platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'GhostMetal', 'harness');
  if (platform === 'darwin') return path.join(homedir, 'Library', 'Application Support', 'GhostMetal', 'harness');
  const configBase = env.XDG_CONFIG_HOME || path.join(homedir, '.config');
  return path.join(configBase, 'GhostMetal', 'harness');
}

export function candidatePreviewHomes({targetHome, env = process.env, platform = process.platform, homedir = os.homedir()} = {}) {
  const candidates = [];
  const add = value => {
    if (typeof value !== 'string' || !value.trim()) return;
    const resolved = path.resolve(value.trim());
    const key = normalizeKey(resolved, platform);
    if (!candidates.some(c => normalizeKey(c, platform) === key)) candidates.push(resolved);
  };
  if (env.GM_PREVIEW_HOME) add(env.GM_PREVIEW_HOME);
  if (targetHome) {
    const resolvedTarget = path.resolve(targetHome);
    const appDir = path.dirname(resolvedTarget);
    const parentDir = path.dirname(appDir);
    if (path.basename(resolvedTarget).toLowerCase() === 'harness') {
      add(path.join(parentDir, 'GhostMetal Preview', 'harness'));
      add(path.join(parentDir, 'ghostmetal-preview', 'harness'));
    }
  }
  if (platform === 'win32' && env.APPDATA) {
    add(path.join(env.APPDATA, 'GhostMetal Preview', 'harness'));
  } else if (platform === 'darwin') {
    add(path.join(homedir, 'Library', 'Application Support', 'GhostMetal Preview', 'harness'));
  } else {
    const configBase = env.XDG_CONFIG_HOME || path.join(homedir, '.config');
    add(path.join(configBase, 'GhostMetal Preview', 'harness'));
    add(path.join(configBase, 'ghostmetal-preview', 'harness'));
  }
  const targetKey = targetHome ? normalizeKey(targetHome, platform) : null;
  return candidates.filter(c => !targetKey || normalizeKey(c, platform) !== targetKey);
}

export async function detectPreviewHome(options = {}) {
  const platform = options.platform ?? process.platform;
  const targetHome = options.targetHome ? path.resolve(options.targetHome) : defaultTargetHome(options);
  for (const candidate of candidatePreviewHomes({...options, targetHome, platform})) {
    try {
      const stat = await fs.lstat(candidate);
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      const sessionsDir = path.join(candidate, 'sessions');
      const sStat = await fs.lstat(sessionsDir);
      if (sStat.isDirectory() && !sStat.isSymbolicLink()) return candidate;
    } catch {}
  }
  return null;
}

async function assertDistinctRoots(sourceHome, targetHome, platform = process.platform) {
  if (typeof sourceHome !== 'string' || !path.isAbsolute(sourceHome)) throw Error('ABSOLUTE_SOURCE_HOME_REQUIRED');
  if (typeof targetHome !== 'string' || !path.isAbsolute(targetHome)) throw Error('ABSOLUTE_TARGET_HOME_REQUIRED');
  const srcStat = await fs.lstat(sourceHome);
  if (!srcStat.isDirectory() || srcStat.isSymbolicLink()) throw Error('INVALID_PREVIEW_SOURCE_HOME');
  const realSrc = await fs.realpath(sourceHome);
  let realDst;
  try {
    const dstStat = await fs.lstat(targetHome);
    if (!dstStat.isDirectory() || dstStat.isSymbolicLink()) throw Error('INVALID_TARGET_HOME');
    realDst = await fs.realpath(targetHome);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    realDst = path.resolve(targetHome);
  }
  const srcKey = normalizeKey(realSrc, platform);
  const dstKey = normalizeKey(realDst, platform);
  if (srcKey === dstKey || srcKey.startsWith(dstKey + path.sep) || dstKey.startsWith(srcKey + path.sep)) {
    throw Error('PREVIEW_SOURCE_AND_TARGET_OVERLAP');
  }
  return {sourceHome: realSrc, targetHome: realDst};
}

export async function readSessionHeaderFromFile(filePath) {
  const stat = await fs.lstat(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error('SESSION_FILE_NOT_REGULAR');
  const rawBytes = await fs.readFile(filePath);
  const text = filePath.endsWith('.zstd')
    ? zlib.zstdDecompressSync(rawBytes).toString('utf8')
    : rawBytes.toString('utf8');
  const newline = text.indexOf('\n');
  const firstLine = (newline >= 0 ? text.slice(0, newline) : text).trim();
  if (!firstLine) throw Error('SESSION_HEADER_EMPTY');
  const parsed = JSON.parse(firstLine);
  const meta = parsed?.meta && typeof parsed.meta === 'object' ? parsed.meta : parsed;
  if (!meta || typeof meta.id !== 'string' || !meta.id) throw Error('SESSION_HEADER_INVALID');
  const isSubagent = meta.origin === 'subagent'
    || (Number.isFinite(Number(meta.delegationDepth)) && Number(meta.delegationDepth) > 0)
    || Boolean(meta.parentSessionId);
  return {
    id: meta.id,
    cwd: typeof meta.cwd === 'string' && meta.cwd ? meta.cwd : null,
    createdAt: Number.isFinite(Number(meta.createdAt)) ? Number(meta.createdAt) : 0,
    version: parsed.version ?? meta.version ?? null,
    origin: meta.origin ?? null,
    isSubagent,
    sizeBytes: rawBytes.length,
  };
}

async function walkRegularFiles(rootDir, relative = '', out = []) {
  let entries;
  try {
    entries = await fs.readdir(rootDir, {withFileTypes: true});
  } catch (err) {
    if (err.code === 'ENOENT') return out;
    throw err;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(rootDir, entry.name);
    const rel = relative ? path.join(relative, entry.name) : entry.name;
    if (entry.isDirectory()) {
      await walkRegularFiles(full, rel, out);
    } else if (entry.isFile()) {
      out.push({full, rel});
    }
  }
  return out;
}

async function readWorkspaceJsonOptional(homeDir) {
  const file = path.join(homeDir, 'storages', 'workspace.json');
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) return null;
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function isSessionArtifactFile(relPath) {
  const base = path.basename(relPath);
  return /^session(?:\.v\d+)?\.jsonl(?:\.zstd)?$/i.test(base);
}

export async function scanPreviewProfile({sourceHome, targetHome, platform = process.platform, env = process.env, homedir = os.homedir()} = {}) {
  const resolvedTarget = targetHome ? path.resolve(targetHome) : defaultTargetHome({env, platform, homedir});
  const resolvedSource = sourceHome
    ? path.resolve(sourceHome)
    : await detectPreviewHome({targetHome: resolvedTarget, env, platform, homedir});

  if (!resolvedSource) {
    return {
      detected: false,
      sourceHome: null,
      targetHome: resolvedTarget,
      totalSessions: 0,
      topLevelSessions: 0,
      subagentSessions: 0,
      alreadyImported: 0,
      pendingSessions: 0,
      pendingTopLevelSessions: 0,
      totalAttachments: 0,
      pendingAttachments: 0,
      workspaces: [],
      sessions: [],
      attachments: [],
    };
  }

  const roots = await assertDistinctRoots(resolvedSource, resolvedTarget, platform);
  const srcSessionsRoot = path.join(roots.sourceHome, 'sessions');
  const dstSessionsRoot = path.join(roots.targetHome, 'sessions');
  const srcAttachmentsRoot = path.join(roots.sourceHome, 'attachments');
  const dstAttachmentsRoot = path.join(roots.targetHome, 'attachments');

  const rawSessionFiles = (await walkRegularFiles(srcSessionsRoot)).filter(item => isSessionArtifactFile(item.rel));
  const sessions = [];
  const workspacesByKey = new Map();

  for (const item of rawSessionFiles) {
    let header;
    try {
      header = await readSessionHeaderFromFile(item.full);
    } catch {
      continue;
    }
    const targetFile = path.join(dstSessionsRoot, item.rel);
    let exists = false;
    try {
      const st = await fs.lstat(targetFile);
      exists = st.isFile() && !st.isSymbolicLink();
    } catch {}
    const entry = {
      ...header,
      rel: item.rel,
      sourceFile: item.full,
      targetFile,
      exists,
    };
    sessions.push(entry);
    if (!header.isSubagent && header.cwd) {
      const wsKey = normalizeKey(header.cwd, platform);
      const current = workspacesByKey.get(wsKey) ?? {
        path: header.cwd,
        title: path.basename(header.cwd) || header.cwd,
        total: 0,
        pending: 0,
      };
      current.total += 1;
      if (!exists) current.pending += 1;
      workspacesByKey.set(wsKey, current);
    }
  }

  const rawAttachments = (await walkRegularFiles(srcAttachmentsRoot))
    .filter(item => !item.rel.split(path.sep).includes('tmp') && !item.rel.endsWith('.tmp'));
  const attachments = [];
  for (const item of rawAttachments) {
    const targetFile = path.join(dstAttachmentsRoot, item.rel);
    let exists = false;
    try {
      const st = await fs.lstat(targetFile);
      exists = st.isFile() && !st.isSymbolicLink();
    } catch {}
    attachments.push({rel: item.rel, sourceFile: item.full, targetFile, exists});
  }

  const topLevel = sessions.filter(s => !s.isSubagent);
  const subagents = sessions.filter(s => s.isSubagent);
  const pending = sessions.filter(s => !s.exists);
  const pendingTopLevel = topLevel.filter(s => !s.exists);
  const pendingAttachments = attachments.filter(a => !a.exists);

  return {
    detected: true,
    sourceHome: roots.sourceHome,
    targetHome: roots.targetHome,
    totalSessions: sessions.length,
    topLevelSessions: topLevel.length,
    subagentSessions: subagents.length,
    alreadyImported: sessions.length - pending.length,
    pendingSessions: pending.length,
    pendingTopLevelSessions: pendingTopLevel.length,
    totalAttachments: attachments.length,
    pendingAttachments: pendingAttachments.length,
    workspaces: [...workspacesByKey.values()].sort((a, b) => b.total - a.total || a.path.localeCompare(b.path)),
    sessions,
    attachments,
  };
}

async function copyFileVerified(sourceFile, targetFile) {
  try {
    const existing = await fs.lstat(targetFile);
    if (existing.isFile() || existing.isSymbolicLink()) return {copied: false, skipped: true, sha256: null};
    throw Error('TARGET_PATH_NOT_FILE');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const bytes = await fs.readFile(sourceFile);
  const expected = sha256(bytes);
  await fs.mkdir(path.dirname(targetFile), {recursive: true});
  const temp = `${targetFile}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, bytes, {flag: 'wx', mode: 0o600});
    const written = await fs.readFile(temp);
    if (sha256(written) !== expected) throw Error('COPY_HASH_MISMATCH');
    await fs.rename(temp, targetFile);
  } catch (err) {
    await fs.rm(temp, {force: true}).catch(() => {});
    throw err;
  }
  return {copied: true, skipped: false, sha256: expected};
}

async function mergeOfflineWorkspaceJson({sourceHome, targetHome, topLevelSessions, platform = process.platform}) {
  const targetFile = path.join(targetHome, 'storages', 'workspace.json');
  const sourceDoc = await readWorkspaceJsonOptional(sourceHome);
  const sourceWorkspaces = sourceDoc?.tables?.workspaces ?? {};
  const sourceOrderByPath = new Map();
  const sourceTitleByPath = new Map();
  for (const ws of Object.values(sourceWorkspaces)) {
    if (!ws?.path) continue;
    const key = normalizeKey(ws.path, platform);
    if (ws.title) sourceTitleByPath.set(key, ws.title);
    if (Array.isArray(ws.sessionIds)) sourceOrderByPath.set(key, ws.sessionIds);
  }
  const sourceArchived = new Set(Array.isArray(sourceDoc?.global?.archivedSessionIds) ? sourceDoc.global.archivedSessionIds : []);
  const sourcePinned = new Set(Array.isArray(sourceDoc?.global?.pinnedSessionIds) ? sourceDoc.global.pinnedSessionIds : []);

  let beforeBytes = null;
  let doc;
  try {
    beforeBytes = await fs.readFile(targetFile);
    doc = JSON.parse(beforeBytes.toString('utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    doc = {
      unit: {name: 'workspace', version: 2},
      global: {
        initialized: true,
        workspaceIds: [],
        archivedSessionIds: [],
        pinnedSessionIds: [],
      },
      tables: {workspaces: {}},
    };
  }

  doc.unit ??= {name: 'workspace', version: 2};
  doc.global ??= {initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: []};
  doc.global.workspaceIds ??= [];
  doc.global.archivedSessionIds ??= [];
  doc.global.pinnedSessionIds ??= [];
  doc.tables ??= {};
  doc.tables.workspaces ??= {};

  const existingByPath = new Map();
  const accountedSessionIds = new Set();
  for (const [wsId, rec] of Object.entries(doc.tables.workspaces)) {
    if (rec?.path) existingByPath.set(normalizeKey(rec.path, platform), wsId);
    for (const sid of rec?.sessionIds ?? []) accountedSessionIds.add(sid);
  }

  let attachedCount = 0;
  let createdWorkspaces = 0;
  const missingCwdSessions = [];
  const nowIso = new Date().toISOString();

  // Group top-level sessions by cwd and preserve original display order when available.
  const grouped = new Map();
  for (const s of topLevelSessions) {
    if (!s.cwd || accountedSessionIds.has(s.id)) continue;
    const key = normalizeKey(s.cwd, platform);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(s);
  }

  for (const [wsKey, list] of grouped.entries()) {
    const order = sourceOrderByPath.get(wsKey);
    const rank = id => {
      if (!order) return Number.MAX_SAFE_INTEGER;
      const idx = order.indexOf(id);
      return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
    };
    list.sort((a, b) => rank(a.id) - rank(b.id) || (b.createdAt - a.createdAt) || a.id.localeCompare(b.id));

    const canon = await canonicalDir(list[0].cwd, platform);
    const canonicalPath = canon?.real ?? list[0].cwd;
    const lookupKey = canon?.key ?? wsKey;
    if (!canon) {
      for (const s of list) missingCwdSessions.push(s.id);
    }

    let wsId = existingByPath.get(lookupKey) ?? existingByPath.get(wsKey);
    if (!wsId) {
      wsId = randomUUID();
      doc.tables.workspaces[wsId] = {
        path: canonicalPath,
        title: sourceTitleByPath.get(wsKey) ?? (path.basename(canonicalPath) || canonicalPath),
        sessionIds: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!doc.global.workspaceIds.includes(wsId)) doc.global.workspaceIds.push(wsId);
      existingByPath.set(lookupKey, wsId);
      createdWorkspaces += 1;
    }

    const record = doc.tables.workspaces[wsId];
    for (const s of list) {
      if (accountedSessionIds.has(s.id)) continue;
      record.sessionIds.push(s.id);
      accountedSessionIds.add(s.id);
      attachedCount += 1;
      if (sourceArchived.has(s.id) && !doc.global.archivedSessionIds.includes(s.id)) {
        doc.global.archivedSessionIds.push(s.id);
      } else if (sourcePinned.has(s.id) && !doc.global.pinnedSessionIds.includes(s.id)) {
        doc.global.pinnedSessionIds.push(s.id);
      }
    }
    record.updatedAt = nowIso;
  }

  if (attachedCount === 0 && createdWorkspaces === 0) {
    return {attachedCount: 0, createdWorkspaces: 0, backupPath: null, missingCwdSessions};
  }

  await fs.mkdir(path.dirname(targetFile), {recursive: true});
  let backupPath = null;
  if (beforeBytes !== null) {
    const beforeHash = sha256(beforeBytes);
    backupPath = `${targetFile}.bak-${Date.now()}-${beforeHash.slice(0, 8)}`;
    await fs.writeFile(backupPath, beforeBytes, {flag: 'wx', mode: 0o600});
    if (sha256(await fs.readFile(backupPath)) !== beforeHash) throw Error('WORKSPACE_BACKUP_HASH_MISMATCH');
  }

  const nextBytes = Buffer.from(JSON.stringify(doc, null, 2) + '\n', 'utf8');
  const expectedHash = sha256(nextBytes);
  const temp = `${targetFile}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, nextBytes, {flag: 'wx', mode: 0o600});
    if (sha256(await fs.readFile(temp)) !== expectedHash) throw Error('WORKSPACE_WRITE_HASH_MISMATCH');
    await fs.rename(temp, targetFile);
  } catch (err) {
    await fs.rm(temp, {force: true}).catch(() => {});
    if (backupPath && beforeBytes !== null) {
      await fs.writeFile(targetFile, beforeBytes).catch(() => {});
    }
    throw err;
  }

  return {attachedCount, createdWorkspaces, backupPath, missingCwdSessions};
}

export async function importPreviewSessions({
  sourceHome,
  targetHome,
  workspaceRegistry = null,
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
  dryRun = false,
} = {}) {
  const scan = await scanPreviewProfile({sourceHome, targetHome, platform, env, homedir});
  if (!scan.detected) {
    return {
      status: 'PREVIEW_NOT_FOUND',
      sourceHome: null,
      targetHome: scan.targetHome,
      importedSessions: 0,
      skippedSessions: 0,
      importedAttachments: 0,
      skippedAttachments: 0,
      attachedSessions: 0,
      missingCwdSessions: [],
      backupPath: null,
      errors: [],
    };
  }
  if (dryRun) {
    return {
      status: 'DRY_RUN',
      sourceHome: scan.sourceHome,
      targetHome: scan.targetHome,
      pendingSessions: scan.pendingSessions,
      pendingTopLevelSessions: scan.pendingTopLevelSessions,
      pendingAttachments: scan.pendingAttachments,
      alreadyImported: scan.alreadyImported,
      workspaces: scan.workspaces,
    };
  }

  let importedAttachments = 0;
  let skippedAttachments = 0;
  let importedSessions = 0;
  let skippedSessions = 0;
  const errors = [];

  // 1. Copy missing attachments first so imported sessions never dangle.
  for (const att of scan.attachments) {
    try {
      const res = await copyFileVerified(att.sourceFile, att.targetFile);
      if (res.copied) importedAttachments += 1;
      else skippedAttachments += 1;
    } catch (err) {
      errors.push(`attachment:${att.rel}:${err.message}`);
    }
  }

  // 2. Copy missing session logs (both top-level and subagent sessions).
  for (const sess of scan.sessions) {
    try {
      const res = await copyFileVerified(sess.sourceFile, sess.targetFile);
      if (res.copied) importedSessions += 1;
      else skippedSessions += 1;
    } catch (err) {
      errors.push(`session:${sess.id}:${err.message}`);
    }
  }

  // 3. Register top-level sessions into workspaces so they appear immediately.
  const topLevel = scan.sessions.filter(s => !s.isSubagent);
  let attachedSessions = 0;
  const missingCwdSessions = [];
  let backupPath = null;

  if (workspaceRegistry && typeof workspaceRegistry.create === 'function') {
    const sourceDoc = await readWorkspaceJsonOptional(scan.sourceHome);
    const sourceArchived = new Set(Array.isArray(sourceDoc?.global?.archivedSessionIds) ? sourceDoc.global.archivedSessionIds : []);
    const sourcePinned = new Set(Array.isArray(sourceDoc?.global?.pinnedSessionIds) ? sourceDoc.global.pinnedSessionIds : []);
    const ordered = [...topLevel].sort((a, b) => (b.createdAt - a.createdAt) || a.id.localeCompare(b.id));
    for (const sess of ordered) {
      if (!sess.cwd) {
        missingCwdSessions.push(sess.id);
        continue;
      }
      const canon = await canonicalDir(sess.cwd, platform);
      if (!canon) {
        missingCwdSessions.push(sess.id);
        continue;
      }
      try {
        const ws = await workspaceRegistry.create(canon.real);
        const alreadyAttached = Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sess.id);
        if (!alreadyAttached && typeof ws.attachSession === 'function') {
          await ws.attachSession(sess.id);
          attachedSessions += 1;
          if (sourceArchived.has(sess.id) && typeof workspaceRegistry.archiveSession === 'function') {
            await workspaceRegistry.archiveSession(sess.id).catch(() => {});
          } else if (sourcePinned.has(sess.id) && typeof workspaceRegistry.pinSession === 'function') {
            await workspaceRegistry.pinSession(sess.id).catch(() => {});
          }
        }
      } catch (err) {
        errors.push(`attach:${sess.id}:${err.message}`);
      }
    }
  } else {
    const merged = await mergeOfflineWorkspaceJson({
      sourceHome: scan.sourceHome,
      targetHome: scan.targetHome,
      topLevelSessions: topLevel,
      platform,
    });
    attachedSessions = merged.attachedCount;
    backupPath = merged.backupPath;
    missingCwdSessions.push(...merged.missingCwdSessions);
  }

  return {
    status: errors.length ? 'IMPORTED_WITH_WARNINGS' : 'IMPORTED',
    sourceHome: scan.sourceHome,
    targetHome: scan.targetHome,
    importedSessions,
    skippedSessions,
    importedAttachments,
    skippedAttachments,
    attachedSessions,
    missingCwdSessions,
    backupPath,
    errors,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = flag => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const dryRun = args.includes('--dry-run');
  importPreviewSessions({
    sourceHome: opt('--source'),
    targetHome: opt('--target'),
    dryRun,
  }).then(result => {
    console.log(JSON.stringify(result, null, 2));
  }).catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
