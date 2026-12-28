import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {
  detectLegacyHomes,
  detectPreviewHome,
  importLegacyProfiles,
  scanPreviewProfile,
  importPreviewSessions,
} from './preview-import.mjs';
import {apply as applyWorkspaceContext} from './index.mjs';

async function writeZstdSession(root, slug, dirName, header, bodyLines = []) {
  const file = path.join(root, 'sessions', slug, dirName, 'session.v4.jsonl.zstd');
  await fs.mkdir(path.dirname(file), {recursive: true});
  const payload = [JSON.stringify(header), ...bodyLines.map(x => JSON.stringify(x))].join('\n') + '\n';
  await fs.writeFile(file, zlib.zstdCompressSync(Buffer.from(payload, 'utf8')));
  return file;
}

test('detectPreviewHome, offline import, backup, and idempotency work on synthetic profiles without mutating source', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-preview-import-'));
  t.after(() => fs.rm(tmp, {recursive: true, force: true}));

  const projectA = path.join(tmp, 'proj-a');
  const projectB = path.join(tmp, 'proj-b');
  await fs.mkdir(projectA, {recursive: true});
  await fs.mkdir(projectB, {recursive: true});

  const previewHome = path.join(tmp, 'GhostMetal Preview', 'harness');
  const targetHome = path.join(tmp, 'GhostMetal', 'harness');
  await fs.mkdir(path.join(targetHome, 'storages'), {recursive: true});

  // Create synthetic preview sessions (2 top-level + 1 subagent) and 1 attachment
  const s1File = await writeZstdSession(previewHome, '--proj-a--', 'session-1', {
    type: 'header', version: 4, id: 'session-1', createdAt: 1000, cwd: projectA, isSeeded: false, delegationDepth: 0,
  }, [{type: 'user/message', seq: 1}]);
  await writeZstdSession(previewHome, '--proj-a--', 'sub-1', {
    type: 'header', version: 4, id: 'sub-1', createdAt: 1100, cwd: projectA, isSeeded: false, origin: 'subagent', delegationDepth: 1,
  });
  await writeZstdSession(previewHome, '--proj-b--', 'session-2', {
    type: 'header', version: 4, id: 'session-2', createdAt: 2000, cwd: projectB, isSeeded: false, delegationDepth: 0,
  });

  const attFile = path.join(previewHome, 'attachments', 'v1', 'objects', 'ab', 'abcdef0123456789');
  await fs.mkdir(path.dirname(attFile), {recursive: true});
  await fs.writeFile(attFile, Buffer.from('synthetic-image-bytes'));

  // Source workspace.json with custom title and pinned session
  await fs.mkdir(path.join(previewHome, 'storages'), {recursive: true});
  await fs.writeFile(path.join(previewHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: {name: 'workspace', version: 2},
    global: {initialized: true, workspaceIds: ['ws-a', 'ws-b'], archivedSessionIds: [], pinnedSessionIds: ['session-2']},
    tables: {
      workspaces: {
        'ws-a': {path: projectA, title: 'Project Alpha', sessionIds: ['session-1'], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z'},
        'ws-b': {path: projectB, title: 'Project Beta', sessionIds: ['session-2'], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z'},
      },
    },
  }));

  // Existing target profile already has 1 newer session in projectA
  await writeZstdSession(targetHome, '--proj-a--', 'session-existing', {
    type: 'header', version: 4, id: 'session-existing', createdAt: 3000, cwd: projectA, isSeeded: false, delegationDepth: 0,
  });
  await fs.writeFile(path.join(targetHome, 'storages', 'workspace.json'), JSON.stringify({
    unit: {name: 'workspace', version: 2},
    global: {initialized: true, workspaceIds: ['target-ws-a'], archivedSessionIds: [], pinnedSessionIds: []},
    tables: {
      workspaces: {
        'target-ws-a': {path: await fs.realpath(projectA), title: 'Existing Alpha', sessionIds: ['session-existing'], createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z'},
      },
    },
  }));

  // Auto-detection finds sibling GhostMetal Preview/harness
  const detected = await detectPreviewHome({targetHome, env: {}});
  assert.equal(path.resolve(detected), path.resolve(previewHome));

  // Scan reports exact counts
  const scan = await scanPreviewProfile({targetHome, env: {}});
  assert.equal(scan.detected, true);
  assert.equal(scan.totalSessions, 3);
  assert.equal(scan.topLevelSessions, 2);
  assert.equal(scan.subagentSessions, 1);
  assert.equal(scan.pendingSessions, 3);
  assert.equal(scan.pendingAttachments, 1);

  // Dry run copies nothing
  const dry = await importPreviewSessions({targetHome, env: {}, dryRun: true});
  assert.equal(dry.status, 'DRY_RUN');
  assert.equal(dry.pendingSessions, 3);

  // Actual offline import copies sessions + attachments + backs up and merges workspace.json
  const imported = await importPreviewSessions({targetHome, env: {}});
  assert.equal(imported.status, 'IMPORTED');
  assert.equal(imported.importedSessions, 3);
  assert.equal(imported.importedAttachments, 1);
  assert.equal(imported.attachedSessions, 2);
  assert.ok(imported.backupPath);
  assert.ok((await fs.stat(imported.backupPath)).isFile());

  // Source file remained completely untouched
  assert.ok((await fs.stat(s1File)).isFile());

  // Target workspace.json preserves existing session, adds imported top-level sessions (not subagent), preserves pin
  const merged = JSON.parse(await fs.readFile(path.join(targetHome, 'storages', 'workspace.json'), 'utf8'));
  const wsList = Object.values(merged.tables.workspaces);
  assert.equal(wsList.length, 2);
  const wsA = wsList.find(w => w.title === 'Existing Alpha');
  const wsB = wsList.find(w => w.title === 'Project Beta');
  assert.deepEqual(wsA.sessionIds, ['session-existing', 'session-1']);
  assert.deepEqual(wsB.sessionIds, ['session-2']);
  assert.ok(merged.global.pinnedSessionIds.includes('session-2'));

  // Subagent file was copied on disk too
  const copiedSub = path.join(targetHome, 'sessions', '--proj-a--', 'sub-1', 'session.v4.jsonl.zstd');
  assert.ok((await fs.stat(copiedSub)).isFile());

  // Re-running import is strictly idempotent
  const second = await importPreviewSessions({targetHome, env: {}});
  assert.equal(second.importedSessions, 0);
  assert.equal(second.skippedSessions, 3);
  assert.equal(second.importedAttachments, 0);
  assert.equal(second.skippedAttachments, 1);
  assert.equal(second.attachedSessions, 0);
});

test('gmWorkspaceContext preview import RPC enforces OWNER_REQUIRED and attaches live via workspaceRegistry', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-preview-rpc-'));
  t.after(() => fs.rm(tmp, {recursive: true, force: true}));

  const proj = path.join(tmp, 'proj');
  await fs.mkdir(proj, {recursive: true});
  const previewHome = path.join(tmp, 'GhostMetal Preview', 'harness');
  const targetHome = path.join(tmp, 'GhostMetal', 'harness');
  await fs.mkdir(targetHome, {recursive: true});
  await writeZstdSession(previewHome, '--proj--', 'session-live', {
    type: 'header', version: 4, id: 'session-live', createdAt: 5000, cwd: proj, isSeeded: false, delegationDepth: 0,
  });

  const attached = [];
  const workspaces = new Map();
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  ctx.provide('remoteAccess', {decide() { return {kind: 'allow'}; }});
  ctx.provide('tools', {register() {}, guard() { return () => {}; }});
  ctx.provide('workspaceRegistry', {
    async create(cwd) {
      if (!workspaces.has(cwd)) {
        const list = [];
        workspaces.set(cwd, {
          path: cwd,
          get sessionIds() { return list; },
          async attachSession(id) { list.push(id); attached.push({cwd, id}); },
        });
      }
      return workspaces.get(cwd);
    },
  });
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({name: 'ghostmetal-workspace-context', inject: ['tools'], apply: applyWorkspaceContext}, {
    storePath: path.join(tmp, 'projects.json'),
    targetHome,
  });

  const owner = {id: 'owner', ctx, principal: {kind: 'owner'}, interactions: 'none', signal: new AbortController().signal};
  const outsider = {...owner, id: 'remote', principal: {kind: 'fixture-remote'}};

  for (const method of ['previewImportStatus', 'importPreviewSessions']) {
    await assert.rejects(
      ctx.typertGateway.invoke({namespace: 'gmWorkspaceContext', method, args: {args: {sourceHome: previewHome}}, peer: outsider}),
      /OWNER_REQUIRED/,
    );
  }

  const status = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'previewImportStatus',
    args: {args: {sourceHome: previewHome}},
    peer: owner,
  });
  assert.equal(status.detected, true);
  assert.equal(status.pendingTopLevelSessions, 1);

  const imported = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'importPreviewSessions',
    args: {args: {sourceHome: previewHome}},
    peer: owner,
  });
  assert.equal(imported.status, 'IMPORTED');
  assert.equal(imported.importedSessions, 1);
  assert.equal(imported.attachedSessions, 1);
  assert.equal(attached.length, 1);
  assert.equal(attached[0].id, 'session-live');

  // Overlapping source and target must be refused
  await assert.rejects(
    scanPreviewProfile({sourceHome: targetHome, targetHome}),
    /PREVIEW_SOURCE_AND_TARGET_OVERLAP/,
  );
});

test('gmWorkspaceContext legacyImportStatus and importLegacySessions enforce OWNER_REQUIRED and merge multiple sources', async t => {
  const rawTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-legacy-rpc-'));
  t.after(() => fs.rm(rawTmp, {recursive: true, force: true}));
  const tmp = await fs.realpath(rawTmp);

  const proj = path.join(tmp, 'proj');
  await fs.mkdir(proj, {recursive: true});
  let env;
  let electronHome;
  let previewHome;
  let targetHome;
  if (process.platform === 'win32') {
    env = {APPDATA: path.join(tmp, 'Roaming')};
    electronHome = path.join(tmp, 'Roaming', 'GhostMetal', 'harness');
    previewHome = path.join(tmp, 'Roaming', 'GhostMetal Preview', 'harness');
    targetHome = path.join(tmp, 'Local', 'GhostMetal');
  } else if (process.platform === 'darwin') {
    const appSupport = path.join(tmp, 'Library', 'Application Support');
    env = {};
    electronHome = path.join(appSupport, 'GhostMetal', 'harness');
    previewHome = path.join(appSupport, 'GhostMetal Preview', 'harness');
    targetHome = path.join(appSupport, 'GhostMetal');
  } else {
    const xdgConfig = path.join(tmp, 'xdg-config');
    const xdgData = path.join(tmp, 'xdg-data');
    env = {XDG_CONFIG_HOME: xdgConfig, XDG_DATA_HOME: xdgData};
    electronHome = path.join(xdgConfig, 'GhostMetal', 'harness');
    previewHome = path.join(xdgConfig, 'GhostMetal Preview', 'harness');
    targetHome = path.join(xdgData, 'GhostMetal');
  }
  await fs.mkdir(targetHome, {recursive: true});

  await writeZstdSession(electronHome, '--proj--', 'electron-1', {
    type: 'header', version: 4, id: 'electron-1', createdAt: 2000, cwd: proj, isSeeded: false, delegationDepth: 0,
  });
  await writeZstdSession(previewHome, '--proj--', 'preview-1', {
    type: 'header', version: 4, id: 'preview-1', createdAt: 1000, cwd: proj, isSeeded: false, delegationDepth: 0,
  });

  const detected = await detectLegacyHomes({
    targetHome,
    env,
    homedir: tmp,
    platform: process.platform,
  });
  assert.deepEqual(detected.map(d => d.kind), ['electron', 'preview']);

  const mergedDirect = await importLegacyProfiles({
    sources: detected,
    targetHome,
    env,
    homedir: tmp,
    platform: process.platform,
  });
  assert.equal(mergedDirect.status, 'IMPORTED');
  assert.equal(mergedDirect.importedSessions, 2);

  const attached = [];
  const workspaces = new Map();
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  ctx.provide('remoteAccess', {decide() { return {kind: 'allow'}; }});
  ctx.provide('tools', {register() {}, guard() { return () => {}; }});
  ctx.provide('workspaceRegistry', {
    async create(cwd) {
      if (!workspaces.has(cwd)) {
        const list = [];
        workspaces.set(cwd, {
          path: cwd,
          get sessionIds() { return list; },
          async attachSession(id) { list.push(id); attached.push(id); },
        });
      }
      return workspaces.get(cwd);
    },
  });
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({name: 'ghostmetal-workspace-context', inject: ['tools'], apply: applyWorkspaceContext}, {
    storePath: path.join(tmp, 'projects.json'),
    targetHome,
  });

  const owner = {id: 'owner', ctx, principal: {kind: 'owner'}, interactions: 'none', signal: new AbortController().signal};
  const outsider = {...owner, id: 'remote', principal: {kind: 'fixture-remote'}};
  for (const method of ['legacyImportStatus', 'importLegacySessions']) {
    await assert.rejects(
      ctx.typertGateway.invoke({namespace: 'gmWorkspaceContext', method, args: {args: {sourceHome: electronHome}}, peer: outsider}),
      /OWNER_REQUIRED/,
    );
  }
  const status = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'legacyImportStatus',
    args: {args: {sourceHome: electronHome}},
    peer: owner,
  });
  assert.equal(status.detected, true);
  assert.equal(status.alreadyImported, 1);
  assert.equal(status.pendingSessions, 0);

  const imp = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'importLegacySessions',
    args: {args: {sourceHome: electronHome}},
    peer: owner,
  });
  assert.equal(imp.status, 'IMPORTED');
  assert.deepEqual(attached, ['electron-1']);
});

test('workspace-context client.js registers gm-preview-import and renders PreviewImportSection without ReferenceError', async () => {
  const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
  assert.equal(/\binputStyle\b/.test(source), false, 'client.js must use inputBase, not undefined inputStyle');

  const registered = new Map();
  const ReactStub = {
    createElement: (type, props, ...children) => ({type, props: props || {}, children}),
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useRef: init => ({current: init}),
    useMemo: fn => fn(),
    useSyncExternalStore: (_sub, get) => get(),
  };
  let loaded = null;
  vm.runInNewContext(source, {
    window: {
      __ModuleLoader__: {load: value => { loaded = value; }},
    },
    document: {documentElement: {lang: 'en'}},
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
  });
  assert.ok(loaded && typeof loaded.factory === 'function');
  const mod = loaded.factory(spec => {
    if (spec === 'react') return ReactStub;
    throw new Error(`unexpected require: ${spec}`);
  });
  const ctx = {
    slots: {
      inject: (_name, fn) => fn(),
      register: (meta, component) => { registered.set(meta.id, {meta, component}); return () => {}; },
    },
    typert: {invoke: async () => ({detected: false, sources: [], workspaces: []})},
  };
  mod.apply(ctx);
  const entry = registered.get('gm-preview-import');
  assert.ok(entry, 'Expected gm-preview-import settings section to be registered');
  assert.equal(entry.meta.label(), 'Import from Electron / Preview');
  const tree = entry.component({});
  assert.equal(tree.type, 'section');
  assert.equal(tree.props['data-gm-preview-import'], true);
});
