import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  candidateElectronHomes,
  candidateLegacyHomes,
  candidatePreviewHomes,
  detectLegacyHomes,
  importLegacyProfiles,
  scanLegacyProfiles,
} from '../../plugins/ghostmetal-workspace-context/preview-import.mjs';
import { isDefaultTauriHome, runAutoLegacyMigration } from '../../scripts/tauri/legacy-migration.mjs';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function makeNativeLegacyFixture(base) {
  if (process.platform === 'win32') {
    const appData = path.join(base, 'Roaming');
    const localAppData = path.join(base, 'Local');
    return {
      platform: 'win32',
      env: { APPDATA: appData, LOCALAPPDATA: localAppData },
      homedir: base,
      electronHome: path.join(appData, 'GhostMetal', 'harness'),
      previewHome: path.join(appData, 'GhostMetal Preview', 'harness'),
      tauriHome: path.join(localAppData, 'GhostMetal'),
    };
  }
  if (process.platform === 'darwin') {
    const appSupport = path.join(base, 'Library', 'Application Support');
    return {
      platform: 'darwin',
      env: {},
      homedir: base,
      electronHome: path.join(appSupport, 'GhostMetal', 'harness'),
      previewHome: path.join(appSupport, 'GhostMetal Preview', 'harness'),
      tauriHome: path.join(appSupport, 'GhostMetal'),
    };
  }
  const xdgConfig = path.join(base, 'xdg-config');
  const xdgData = path.join(base, 'xdg-data');
  return {
    platform: process.platform,
    env: { XDG_CONFIG_HOME: xdgConfig, XDG_DATA_HOME: xdgData },
    homedir: base,
    electronHome: path.join(xdgConfig, 'GhostMetal', 'harness'),
    previewHome: path.join(xdgConfig, 'GhostMetal Preview', 'harness'),
    tauriHome: path.join(xdgData, 'GhostMetal'),
  };
}

async function writeSession(root, slug, dirName, filename, header, body = []) {
  const file = path.join(root, 'sessions', slug, dirName, filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const text = [JSON.stringify(header), ...body.map((item) => JSON.stringify(item))].join('\n') + '\n';
  const payload = filename.endsWith('.zstd')
    ? zlib.zstdCompressSync(Buffer.from(text, 'utf8'))
    : Buffer.from(text, 'utf8');
  await fs.writeFile(file, payload);
  return { file, hash: sha256(payload) };
}

test('auto-migration merges Electron and Preview sessions/attachments losslessly with receipt idempotency', async (t) => {
  const rawTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-legacy-mig-'));
  t.after(() => fs.rm(rawTmp, { recursive: true, force: true }));
  const tmp = await fs.realpath(rawTmp);

  const { platform, env, homedir, electronHome, previewHome, tauriHome } = makeNativeLegacyFixture(tmp);
  const projectA = path.join(tmp, 'proj-a');
  const projectB = path.join(tmp, 'proj-b');
  await fs.mkdir(projectA, { recursive: true });
  await fs.mkdir(projectB, { recursive: true });

  // Electron profile: 1 top-level zstd + 1 subagent + 1 attachment + ignored tmp file
  const eSession = await writeSession(electronHome, '--proj-a--', 'e-sess-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'e-sess-1', createdAt: 2000, cwd: projectA, delegationDepth: 0,
  }, [{ type: 'user/message', seq: 1, text: 'from electron' }]);
  const eSub = await writeSession(electronHome, '--proj-a--', 'e-sub-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'e-sub-1', createdAt: 2050, cwd: projectA, origin: 'subagent', delegationDepth: 1,
  });
  const eAttBytes = Buffer.from('electron-attachment-bytes');
  const eAttPath = path.join(electronHome, 'attachments', 'v1', 'objects', 'aa', 'aa1111');
  await fs.mkdir(path.dirname(eAttPath), { recursive: true });
  await fs.writeFile(eAttPath, eAttBytes);
  const eTmpPath = path.join(electronHome, 'attachments', 'v1', 'tmp', 'ignore.tmp');
  await fs.mkdir(path.dirname(eTmpPath), { recursive: true });
  await fs.writeFile(eTmpPath, Buffer.from('transient'));
  await fs.mkdir(path.join(electronHome, 'storages'), { recursive: true });
  await fs.mkdir(path.join(electronHome, 'storages', 'session_projcache', 'sessions'), { recursive: true });
  const eCacheText = JSON.stringify({ version: 7, record: { identity: { formatVersion: 4, createdAt: 2000 }, rows: { title: { ver: 1, seq: 1, val: 'Electron Chat' } } } });
  const eCacheHash = sha256(Buffer.from(eCacheText, 'utf8'));
  await fs.writeFile(path.join(electronHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json'), eCacheText);
  await fs.writeFile(path.join(electronHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json.bak.123'), 'backup');
  await fs.writeFile(path.join(electronHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json.tmp'), 'temp');
  await fs.writeFile(path.join(electronHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: ['ws-e'], archivedSessionIds: ['e-sess-1'], pinnedSessionIds: [] },
    tables: {
      workspaces: {
        'ws-e': { path: projectA, title: 'Electron Alpha', sessionIds: ['e-sess-1'], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
      },
    },
  }));

  // Preview profile: 1 plain JSONL session in proj-a (shared project) + 1 session in proj-b + 1 attachment
  const pSessionA = await writeSession(previewHome, '--proj-a--', 'p-sess-1', 'session.jsonl', {
    type: 'header', version: 3, id: 'p-sess-1', createdAt: 1000, cwd: projectA, delegationDepth: 0,
  }, [{ type: 'user/message', seq: 1, text: 'from preview' }]);
  const pSessionB = await writeSession(previewHome, '--proj-b--', 'p-sess-2', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'p-sess-2', createdAt: 1500, cwd: projectB, delegationDepth: 0,
  });
  const pAttBytes = Buffer.from('preview-attachment-bytes');
  const pAttPath = path.join(previewHome, 'attachments', 'v1', 'objects', 'bb', 'bb2222');
  await fs.mkdir(path.dirname(pAttPath), { recursive: true });
  await fs.writeFile(pAttPath, pAttBytes);
  await fs.mkdir(path.join(previewHome, 'storages'), { recursive: true });
  await fs.mkdir(path.join(previewHome, 'storages', 'session_projcache', 'sessions'), { recursive: true });
  const pCacheText = JSON.stringify({ version: 7, record: { identity: { formatVersion: 4, createdAt: 1500 }, rows: { title: { ver: 1, seq: 1, val: 'Preview Chat' } } } });
  const pCacheHash = sha256(Buffer.from(pCacheText, 'utf8'));
  await fs.writeFile(path.join(previewHome, 'storages', 'session_projcache', 'sessions', 'p-sess-2.json'), pCacheText);
  await fs.writeFile(path.join(previewHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: ['ws-pa', 'ws-pb'], archivedSessionIds: [], pinnedSessionIds: ['p-sess-2'] },
    tables: {
      workspaces: {
        'ws-pa': { path: projectA, title: 'Preview Alpha Lower Priority', sessionIds: ['p-sess-1'], createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' },
        'ws-pb': { path: projectB, title: 'Preview Beta', sessionIds: ['p-sess-2'], createdAt: '2026-11-02T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z' },
      },
    },
  }));

  // Existing Tauri profile already has one session in proj-a
  const existingBytes = await writeSession(tauriHome, '--proj-a--', 't-existing', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 't-existing', createdAt: 3000, cwd: projectA, delegationDepth: 0,
  });
  await fs.mkdir(path.join(tauriHome, 'storages'), { recursive: true });
  await fs.mkdir(path.join(tauriHome, 'storages', 'session_projcache', 'sessions'), { recursive: true });
  const tExistingCacheText = JSON.stringify({ version: 7, record: { identity: { formatVersion: 4, createdAt: 3000 }, rows: { title: { ver: 1, seq: 1, val: 'Keep Existing' } } } });
  await fs.writeFile(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 't-existing.json'), tExistingCacheText);
  await fs.writeFile(path.join(tauriHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: ['ws-t'], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: {
      workspaces: {
        'ws-t': { path: await fs.realpath(projectA), title: 'Tauri Alpha', sessionIds: ['t-existing'], createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' },
      },
    },
  }));

  // Isolation guards
  assert.equal(isDefaultTauriHome(tauriHome, { env, platform, homedir }), true);
  const customHome = path.join(tmp, 'custom-isolated-home');
  const skippedCustom = await runAutoLegacyMigration({ home: customHome, env, platform, homedir });
  assert.equal(skippedCustom.status, 'SKIPPED_CUSTOM_HOME');
  const skippedEnv = await runAutoLegacyMigration({
    home: tauriHome,
    env: { ...env, GM_SKIP_LEGACY_MIGRATION: '1' },
    platform,
    homedir,
  });
  assert.equal(skippedEnv.status, 'SKIPPED_BY_ENV');

  // Scan sees both sources in Electron-first order
  const detected = await detectLegacyHomes({ targetHome: tauriHome, env, platform, homedir });
  assert.deepEqual(detected.map((d) => d.kind), ['electron', 'preview']);

  const scan = await scanLegacyProfiles({ targetHome: tauriHome, env, platform, homedir });
  assert.equal(scan.detected, true);
  assert.equal(scan.sources.length, 2);
  assert.equal(scan.totalSessions, 4);
  assert.equal(scan.topLevelSessions, 3);
  assert.equal(scan.subagentSessions, 1);
  assert.equal(scan.pendingSessions, 4);
  assert.equal(scan.pendingAttachments, 2);

  // Run automatic migration on default Tauri home
  const res = await runAutoLegacyMigration({ home: tauriHome, env, platform, homedir });
  assert.equal(res.status, 'IMPORTED');
  assert.equal(res.importedSessions, 4);
  assert.equal(res.importedAttachments, 2);
  assert.equal(res.attachedSessions, 3);
  assert.deepEqual(res.errors, []);

  // Verify copied hashes and untouched sources
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'sessions', '--proj-a--', 'e-sess-1', 'session.v4.jsonl.zstd'))), eSession.hash);
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'sessions', '--proj-a--', 'e-sub-1', 'session.v4.jsonl.zstd'))), eSub.hash);
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'sessions', '--proj-a--', 'p-sess-1', 'session.jsonl'))), pSessionA.hash);
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'sessions', '--proj-b--', 'p-sess-2', 'session.v4.jsonl.zstd'))), pSessionB.hash);
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'sessions', '--proj-a--', 't-existing', 'session.v4.jsonl.zstd'))), existingBytes.hash);
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'attachments', 'v1', 'objects', 'aa', 'aa1111'))), sha256(eAttBytes));
  assert.equal(sha256(await fs.readFile(path.join(tauriHome, 'attachments', 'v1', 'objects', 'bb', 'bb2222'))), sha256(pAttBytes));
  await assert.rejects(() => fs.stat(path.join(tauriHome, 'attachments', 'v1', 'tmp', 'ignore.tmp')));

  // Source files remain untouched
  assert.equal(sha256(await fs.readFile(eSession.file)), eSession.hash);
  assert.equal(sha256(await fs.readFile(pSessionA.file)), pSessionA.hash);

  // Merged workspace.json keeps existing Tauri title & session, adds Electron before Preview, preserves archive & pin
  const mergedWs = JSON.parse(await fs.readFile(path.join(tauriHome, 'storages', 'workspace.json'), 'utf8'));
  const allWs = Object.values(mergedWs.tables.workspaces);
  const wsA = allWs.find((w) => w.title === 'Tauri Alpha');
  const wsB = allWs.find((w) => w.title === 'Preview Beta');
  assert.ok(wsA);
  assert.ok(wsB);
  assert.deepEqual(wsA.sessionIds, ['t-existing', 'e-sess-1', 'p-sess-1']);
  assert.deepEqual(wsB.sessionIds, ['p-sess-2']);
  assert.ok(mergedWs.global.archivedSessionIds.includes('e-sess-1'));
  assert.ok(mergedWs.global.pinnedSessionIds.includes('p-sess-2'));

  // Projection cache files were copied without overwriting existing target cache and ignoring .bak/.tmp
  assert.equal(
    sha256(await fs.readFile(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json'))),
    eCacheHash,
  );
  assert.equal(
    sha256(await fs.readFile(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'p-sess-2.json'))),
    pCacheHash,
  );
  assert.equal(
    await fs.readFile(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 't-existing.json'), 'utf8'),
    tExistingCacheText,
  );
  await assert.rejects(() => fs.stat(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json.bak.123')));
  await assert.rejects(() => fs.stat(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'e-sess-1.json.tmp')));

  // Backup file created
  const storageFiles = await fs.readdir(path.join(tauriHome, 'storages'));
  assert.ok(storageFiles.some((f) => f.startsWith('workspace.json.bak-')));

  // Receipt exists and records both sources with projcacheSynced: true
  const receipt = JSON.parse(await fs.readFile(path.join(tauriHome, 'migration', 'legacy-import.json'), 'utf8'));
  assert.equal(Object.keys(receipt.sources).length, 2);
  for (const rec of Object.values(receipt.sources)) {
    assert.equal(rec.projcacheSynced, true);
  }

  // No-resurrection: delete an imported session and re-run auto-migration -> must skip by receipt
  const deletedPath = path.join(tauriHome, 'sessions', '--proj-b--', 'p-sess-2', 'session.v4.jsonl.zstd');
  await fs.rm(deletedPath);
  const second = await runAutoLegacyMigration({ home: tauriHome, env, platform, homedir });
  assert.equal(second.status, 'ALREADY_IMPORTED');
  assert.equal(second.importedSessions, 0);
  assert.ok(second.sources.every((s) => s.skippedByReceipt));
  await assert.rejects(() => fs.stat(deletedPath));

  // New source appearing later (via GM_PREVIEW_HOME) IS imported while previous two stay skipped
  const preview2 = path.join(tmp, 'Preview2', 'harness');
  await writeSession(preview2, '--proj-b--', 'p2-sess', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'p2-sess', createdAt: 2500, cwd: projectB, delegationDepth: 0,
  });
  const third = await runAutoLegacyMigration({
    home: tauriHome,
    env: { ...env, GM_PREVIEW_HOME: preview2 },
    platform,
    homedir,
  });
  assert.equal(third.status, 'IMPORTED');
  assert.equal(third.importedSessions, 1);
  assert.equal(third.sources.filter((s) => s.skippedByReceipt).length, 2);
  assert.equal(third.sources.filter((s) => !s.skippedByReceipt).length, 1);
  assert.ok((await fs.stat(path.join(tauriHome, 'sessions', '--proj-b--', 'p2-sess', 'session.v4.jsonl.zstd'))).isFile());
  // And the deleted session from preview1 was still not resurrected
  await assert.rejects(() => fs.stat(deletedPath));
});

test('cross-platform legacy discovery excludes overlapping target homes and preserves priority order', () => {
  const win = candidateLegacyHomes({
    platform: 'win32',
    env: { APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
    targetHome: 'C:\\Users\\Alice\\AppData\\Local\\GhostMetal',
  });
  assert.deepEqual(win, [
    { kind: 'electron', path: 'C:\\Users\\Alice\\AppData\\Roaming\\GhostMetal\\harness' },
    { kind: 'preview', path: 'C:\\Users\\Alice\\AppData\\Roaming\\GhostMetal Preview\\harness' },
  ]);

  const mac = candidateLegacyHomes({
    platform: 'darwin',
    env: {},
    homedir: '/Users/alice',
    targetHome: '/Users/alice/Library/Application Support/GhostMetal',
  });
  assert.deepEqual(mac, [
    { kind: 'electron', path: '/Users/alice/Library/Application Support/GhostMetal/harness' },
    { kind: 'preview', path: '/Users/alice/Library/Application Support/GhostMetal Preview/harness' },
  ]);

  const linux = candidateLegacyHomes({
    platform: 'linux',
    env: { XDG_CONFIG_HOME: '/home/alice/.config' },
    homedir: '/home/alice',
    targetHome: '/home/alice/.local/share/GhostMetal',
  });
  assert.deepEqual(linux, [
    { kind: 'electron', path: '/home/alice/.config/GhostMetal/harness' },
    { kind: 'electron', path: '/home/alice/.config/ghostmetal/harness' },
    { kind: 'preview', path: '/home/alice/.config/GhostMetal Preview/harness' },
    { kind: 'preview', path: '/home/alice/.config/ghostmetal-preview/harness' },
  ]);

  // Empty win32 env without homedir must NOT probe implicit os.homedir()
  assert.deepEqual(candidatePreviewHomes({ platform: 'win32', env: {} }), []);
  assert.deepEqual(candidateElectronHomes({ platform: 'win32', env: {} }), []);

  // Overlap (same dir or nested dir) is filtered out
  const overlapped = candidateElectronHomes({
    platform: 'win32',
    env: { APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming' },
    targetHome: 'C:\\Users\\Alice\\AppData\\Roaming\\GhostMetal\\harness\\sub',
  });
  assert.deepEqual(overlapped, []);
});

test('importLegacyProfiles refuses empty source cleanly and never throws on unreadable receipt', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-legacy-empty-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const targetHome = path.join(tmp, 'target');
  await fs.mkdir(path.join(targetHome, 'migration'), { recursive: true });
  await fs.writeFile(path.join(targetHome, 'migration', 'legacy-import.json'), '{broken-json');
  const res = await importLegacyProfiles({
    targetHome,
    env: { APPDATA: path.join(tmp, 'nope') },
    platform: 'win32',
    recordReceipt: true,
  });
  assert.equal(res.status, 'LEGACY_NOT_FOUND');
  assert.equal(res.importedSessions, 0);
  assert.deepEqual(res.errors, []);
});

test('nested <targetHome>/harness Electron layout (macOS) imports cleanly while other overlaps are rejected', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-nested-harness-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));

  const targetHome = path.join(tmp, 'GhostMetal');
  const nestedElectron = path.join(targetHome, 'harness');
  const otherNested = path.join(targetHome, 'other');
  const project = path.join(tmp, 'proj');
  await fs.mkdir(project, { recursive: true });
  await fs.mkdir(path.join(otherNested, 'sessions'), { recursive: true });

  await writeSession(nestedElectron, '--proj--', 'mac-e-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'mac-e-1', createdAt: 1000, cwd: project, delegationDepth: 0,
  });

  const imported = await importLegacyProfiles({
    sources: [{ kind: 'electron', path: nestedElectron }],
    targetHome,
    recordReceipt: true,
  });
  assert.equal(imported.status, 'IMPORTED');
  assert.equal(imported.importedSessions, 1);
  assert.ok((await fs.stat(path.join(targetHome, 'sessions', '--proj--', 'mac-e-1', 'session.v4.jsonl.zstd'))).isFile());

  await assert.rejects(
    scanLegacyProfiles({ sources: [otherNested], targetHome }),
    /PREVIEW_SOURCE_AND_TARGET_OVERLAP/,
  );
  await assert.rejects(
    scanLegacyProfiles({ sources: [targetHome], targetHome }),
    /PREVIEW_SOURCE_AND_TARGET_OVERLAP/,
  );
});

test('one-time projcache backfill populates missing titles for existing sessions without resurrecting deleted ones', async (t) => {
  const rawTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-projcache-backfill-'));
  t.after(() => fs.rm(rawTmp, { recursive: true, force: true }));
  const tmp = await fs.realpath(rawTmp);

  const { platform, env, homedir, electronHome, tauriHome } = makeNativeLegacyFixture(tmp);
  const project = path.join(tmp, 'proj');
  await fs.mkdir(project, { recursive: true });

  // Source has two sessions and two projcache files
  await writeSession(electronHome, '--proj--', 'keep-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'keep-1', createdAt: 1000, cwd: project, delegationDepth: 0,
  });
  await writeSession(electronHome, '--proj--', 'deleted-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'deleted-1', createdAt: 1100, cwd: project, delegationDepth: 0,
  });
  await fs.mkdir(path.join(electronHome, 'storages', 'session_projcache', 'sessions'), { recursive: true });
  const keepCache = JSON.stringify({ version: 7, record: { identity: { formatVersion: 4, createdAt: 1000 }, rows: { title: { ver: 1, seq: 1, val: 'Restored Title' } } } });
  await fs.writeFile(path.join(electronHome, 'storages', 'session_projcache', 'sessions', 'keep-1.json'), keepCache);
  await fs.writeFile(path.join(electronHome, 'storages', 'session_projcache', 'sessions', 'deleted-1.json'), keepCache);

  // Target already migrated keep-1 (deleted-1 removed), with old receipt lacking projcacheSynced
  await writeSession(tauriHome, '--proj--', 'keep-1', 'session.v4.jsonl.zstd', {
    type: 'header', version: 4, id: 'keep-1', createdAt: 1000, cwd: project, delegationDepth: 0,
  });
  await fs.mkdir(path.join(tauriHome, 'migration'), { recursive: true });
  const realElectron = await fs.realpath(electronHome);
  const receiptKey = platform === 'win32' ? realElectron.toLowerCase() : realElectron;
  await fs.writeFile(path.join(tauriHome, 'migration', 'legacy-import.json'), JSON.stringify({
    schema: 1,
    sources: {
      [receiptKey]: { kind: 'electron', sourceHome: realElectron, status: 'IMPORTED' },
    },
  }));

  const first = await runAutoLegacyMigration({ home: tauriHome, env, platform, homedir });
  assert.equal(first.status, 'ALREADY_IMPORTED');
  assert.equal(first.importedSessions, 0);
  assert.equal(first.importedProjCache, 1);
  assert.equal(
    await fs.readFile(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'keep-1.json'), 'utf8'),
    keepCache,
  );
  await assert.rejects(() => fs.stat(path.join(tauriHome, 'storages', 'session_projcache', 'sessions', 'deleted-1.json')));
  await assert.rejects(() => fs.stat(path.join(tauriHome, 'sessions', '--proj--', 'deleted-1', 'session.v4.jsonl.zstd')));

  const receiptAfter = JSON.parse(await fs.readFile(path.join(tauriHome, 'migration', 'legacy-import.json'), 'utf8'));
  assert.equal(receiptAfter.sources[receiptKey].projcacheSynced, true);

  // Subsequent boot skips completely
  const second = await runAutoLegacyMigration({ home: tauriHome, env, platform, homedir });
  assert.equal(second.status, 'ALREADY_IMPORTED');
  assert.equal(second.importedProjCache, 0);
});
