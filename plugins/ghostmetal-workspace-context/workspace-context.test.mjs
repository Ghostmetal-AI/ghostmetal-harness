import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { Context } from '@deepseek-ai/cordis';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { WorkspaceContextStore, normalizeWorkspaceKey } from './store.mjs';
import { listReferenceDir, readReferenceFile, searchReferenceFolders, apply as applyWorkspaceContext } from './index.mjs';
import { patchLinuxTray } from '../../scripts/desktop/linux-tray.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('WorkspaceContextStore isolates per-project prompts and validates read-only reference folders', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-ws-ctx-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const wsA = path.join(tmp, 'project-a');
  const wsB = path.join(tmp, 'project-b');
  const fork1 = path.join(tmp, 'fork-one');
  const fork2 = path.join(tmp, 'fork-two');
  await Promise.all([wsA, wsB, fork1, fork2].map(d => fs.mkdir(d, { recursive: true })));

  const storeFile = path.join(tmp, 'projects.json');
  const store = new WorkspaceContextStore(storeFile);
  store.update(wsA, {
    customPrompt: 'Always compare against fork-one before proposing changes.',
    referenceFolders: [{ alias: 'fork-one', path: fork1 }, { alias: 'fork-two', path: fork2 }],
  });

  // Project B does not inherit Project A's custom prompt or reference folders.
  assert.equal(store.get(wsB).customPrompt, '');
  assert.deepEqual(store.get(wsB).referenceFolders, []);

  // Reloading from disk preserves Project A settings.
  const reloaded = new WorkspaceContextStore(storeFile);
  assert.equal(reloaded.get(wsA).customPrompt, 'Always compare against fork-one before proposing changes.');
  assert.equal(reloaded.get(wsA).referenceFolders.length, 2);

  // Disallowed directories (home dir, root dir, missing dir) are rejected.
  assert.throws(() => store.update(wsA, { referenceFolders: [{ alias: 'home', path: os.homedir() }] }), /DISALLOWED_REF_FOLDER|cannot be attached/i);
  assert.throws(() => store.update(wsA, { referenceFolders: [{ alias: 'missing', path: path.join(tmp, 'nope') }] }), /does not exist/i);
});

test('read-only reference folder tools allow browsing/reading/searching and block traversal and secrets', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-ws-ref-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const forkA = path.join(tmp, 'fork-a');
  const forkB = path.join(tmp, 'fork-b');
  const outside = path.join(tmp, 'outside.txt');
  await Promise.all([fs.mkdir(path.join(forkA, 'src'), { recursive: true }), fs.mkdir(forkB, { recursive: true })]);
  await Promise.all([
    fs.writeFile(path.join(forkA, 'src', 'router.mjs'), 'export const mode = "alpha";\nexport const retries = 3;\n'),
    fs.writeFile(path.join(forkA, '.env'), 'SECRET=should-never-be-read\n'),
    fs.writeFile(path.join(forkB, 'router.mjs'), 'export const mode = "beta";\nexport const retries = 5;\n'),
    fs.writeFile(outside, 'outside-secret'),
  ]);

  const folders = [
    { alias: 'fork-a', path: await fs.realpath(forkA) },
    { alias: 'fork-b', path: await fs.realpath(forkB) },
  ];

  const listed = listReferenceDir(folders[0]);
  assert.equal(listed.readOnly, true);
  assert(listed.entries.some(e => e.name === 'src' && e.type === 'dir'));
  assert(!listed.entries.some(e => e.name === '.env'));

  const read = readReferenceFile(folders[0], 'src/router.mjs', { startLine: 1, endLine: 2 });
  assert.equal(read.readOnly, true);
  assert.match(read.content, /1: export const mode = "alpha";/);

  assert.throws(() => readReferenceFile(folders[0], '../outside.txt'), { code: 'path_outside_workspace' });
  assert.throws(() => readReferenceFile(folders[0], '.env'), { code: 'sensitive_path_rejected' });

  const found = searchReferenceFolders(folders, 'retries');
  assert.equal(found.readOnly, true);
  assert.equal(found.matches.filter(m => m.matchType === 'content').length, 2);
});

test('gmWorkspaceContext RPC enforces OWNER_REQUIRED and pre-step injects workspace context', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-ws-rpc-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const ws = path.join(tmp, 'workspace');
  const ref = path.join(tmp, 'ref-fork');
  await Promise.all([fs.mkdir(ws, { recursive: true }), fs.mkdir(ref, { recursive: true })]);

  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const tools = new Map();
  ctx.provide('tools', { register(def) { tools.set(def.name, def); } });
  ctx.provide('remoteAccess', { decide() { return { kind: 'allow' }; } });
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({ name: 'ghostmetal-workspace-context', inject: ['tools'], apply: applyWorkspaceContext }, {
    storePath: path.join(tmp, 'projects.json'),
    projectPath: ws,
  });

  const remotePeer = { id: 'r1', ctx, principal: { kind: 'fixture-remote' }, interactions: 'none', signal: new AbortController().signal };
  const ownerPeer = { ...remotePeer, id: 'o1', principal: { kind: 'owner' } };

  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'gmWorkspaceContext', method: 'status', args: {}, peer: remotePeer }), /OWNER_REQUIRED/);
  await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'configure',
    args: { args: { workspace: ws, customPrompt: 'Use strict TypeScript.', referenceFolders: [{ alias: 'ref', path: ref }] } },
    peer: ownerPeer,
  });

  const decision = await ctx.serial('agent/pre-step', {
    agent: { session: { id: 's1', header: { cwd: ws } } },
    turn: 1,
    messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Compare' }] }],
  }, async () => ({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: 'Compare' }] }] }));

  assert.equal(decision.messages.length, 2);
  const injected = decision.messages[0].content[0].text;
  assert.match(injected, /Use strict TypeScript\./);
  assert.match(injected, /\[ref\] \(READ-ONLY\)/);
  assert(tools.has('ref_folder_list') && tools.has('ref_folder_read') && tools.has('ref_folder_search'));
});

test('switching activeWriteAlias redirects sandboxPolicy to one writable folder and guards non-active roots', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-ws-write-switch-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const ws = path.join(tmp, 'primary-ws');
  const fork1 = path.join(tmp, 'fork-one');
  const fork2 = path.join(tmp, 'fork-two');
  await Promise.all([ws, fork1, fork2].map(d => fs.mkdir(d, { recursive: true })));
  await fs.writeFile(path.join(ws, 'primary.txt'), 'from primary');

  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const tools = new Map();
  const guards = [];
  ctx.provide('tools', {
    register(def) { tools.set(def.name, def); },
    guard(fn) { guards.push(fn); return () => {}; },
  });
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode: 'workspace-write', workspaceRoot: ws, additionalWritableRoots: [] }) });
  ctx.provide('remoteAccess', { decide() { return { kind: 'allow' }; } });
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({ name: 'ghostmetal-workspace-context', inject: ['tools'], apply: applyWorkspaceContext }, {
    storePath: path.join(tmp, 'projects.json'),
    projectPath: ws,
  });

  const ownerPeer = { id: 'o1', ctx, principal: { kind: 'owner' }, interactions: 'none', signal: new AbortController().signal };
  const realFork1 = await fs.realpath(fork1);
  const res = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'configure',
    args: { args: { workspace: ws, referenceFolders: [{ alias: 'fork-one', path: fork1 }, { alias: 'fork-two', path: fork2 }], activeWriteAlias: 'fork-one' } },
    peer: ownerPeer,
  });
  assert.equal(res.current.activeWriteAlias, 'fork-one');
  assert.equal(res.current.activeWritePath, realFork1);

  const session = { id: 's2', header: { cwd: ws } };
  const agent = { session };

  // During tools/execute, sandboxPolicy.resolve points strictly to fork-one with no extra writable roots.
  let resolvedPolicy;
  await ctx.serial('tools/execute', { agent, name: 'edit', arguments: { path: path.join(realFork1, 'a.txt') } }, async () => {
    resolvedPolicy = ctx.sandboxPolicy.resolve();
  });
  assert.equal(resolvedPolicy.workspaceRoot, realFork1);
  assert.deepEqual(resolvedPolicy.additionalWritableRoots, []);

  // Guard allows writing inside fork-one, blocks writing to primary-ws or fork-two.
  assert.equal(guards[0]({ agent, name: 'write', arguments: { file_path: path.join(realFork1, 'ok.txt') } }), undefined);
  assert.match(guards[0]({ agent, name: 'write', arguments: { file_path: path.join(ws, 'nope.txt') } }), /WRITE_ROOT_MISMATCH/);
  assert.match(guards[0]({ agent, name: 'edit', arguments: { path: path.join(fork2, 'nope.txt') } }), /WRITE_ROOT_MISMATCH/);

  // Primary workspace is still readable via ref_folder_read under alias 'primary'.
  const listed = JSON.parse((await tools.get('ref_folder_list').execute({}, { agent })).text);
  assert.equal(listed.activeWriteFolder.alias, 'fork-one');
  assert(listed.folders.some(f => f.alias === 'primary'));
  assert(listed.folders.some(f => f.alias === 'fork-two'));
  assert(!listed.folders.some(f => f.alias === 'fork-one'));

  // Removing fork-one safely resets activeWriteAlias back to primary workspace.
  const reset = await ctx.typertGateway.invoke({
    namespace: 'gmWorkspaceContext',
    method: 'configure',
    args: { args: { workspace: ws, referenceFolders: [{ alias: 'fork-two', path: fork2 }] } },
    peer: ownerPeer,
  });
  assert.equal(reset.current.activeWriteAlias, '');
  assert.equal(reset.current.activeWritePath, path.resolve(ws));
});

test('patchLinuxTray injects Linux tray handler cleanly and brand Plugins tab omits green status dots', async () => {
  const sampleMain = 'const x = 1\nlet focusPrimaryWindow = (): void => {}\nconst y = 2\n';
  const patched = patchLinuxTray(sampleMain);
  assert.match(patched, /process\.platform === 'linux'/);
  assert.match(patched, /new electron\.Tray/);
  assert.match(patched, /closeEvent\.preventDefault\(\)/);
  assert.throws(() => patchLinuxTray('no anchor here'), /LINUX_TRAY_PATCH_CONTEXT_MISMATCH/);

  const brandClient = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-brand/client.js'), 'utf8');
  assert(!brandClient.includes('background: statusDotColor(item.status)'));
  assert(brandClient.includes('gm-plugin-monogram'));
});

test('System Prompts library supports multiple prompts, default fallback, per-project modes, and v1 migration', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-prompts-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const storePath = path.join(dir, 'projects.json');
  const wsA = path.join(dir, 'proj-a');
  const wsB = path.join(dir, 'proj-b');
  const wsC = path.join(dir, 'proj-c');
  await fs.mkdir(wsA, { recursive: true });
  await fs.mkdir(wsB, { recursive: true });
  await fs.mkdir(wsC, { recursive: true });

  // Seed v1 format to verify backward-compatible migration
  await fs.writeFile(storePath, JSON.stringify({
    version: 1,
    projects: {
      [normalizeWorkspaceKey(wsA)]: {
        workspace: wsA,
        customPrompt: 'Legacy project prompt',
        referenceFolders: [],
        activeWriteAlias: '',
      },
    },
  }));

  const store = new WorkspaceContextStore(storePath);
  const migratedA = store.get(wsA);
  assert.equal(migratedA.promptMode, 'custom');
  assert.equal(migratedA.effectivePrompt, 'Legacy project prompt');

  // Create two prompts and set the first as default
  const p1 = store.savePrompt({ name: 'Reviewer', content: 'Be strict on types.', setAsDefault: true });
  const p2 = store.savePrompt({ name: 'Rust Mode', content: 'Prefer zero-copy Rust.' });
  assert.equal(p1.defaultPromptId, p1.prompt.id);
  assert.equal(p2.prompts.length, 2);

  // Unconfigured project inherits default prompt
  const unconfiguredB = store.get(wsB);
  assert.equal(unconfiguredB.promptMode, 'default');
  assert.equal(unconfiguredB.effectivePrompt, 'Be strict on types.');
  assert.equal(unconfiguredB.effectivePromptName, 'Reviewer');

  // Project explicitly opting out with promptMode='none' gets empty effectivePrompt
  const noneB = store.update(wsB, { promptMode: 'none' });
  assert.equal(noneB.promptMode, 'none');
  assert.equal(noneB.effectivePrompt, '');

  // Project picking a specific preset
  const presetC = store.update(wsC, { promptMode: 'preset', promptId: p2.prompt.id });
  assert.equal(presetC.promptMode, 'preset');
  assert.equal(presetC.effectivePrompt, 'Prefer zero-copy Rust.');

  // Deleting preset resets referencing project back to default
  store.deletePrompt(p2.prompt.id);
  const afterDeleteC = store.get(wsC);
  assert.equal(afterDeleteC.promptMode, 'default');
  assert.equal(afterDeleteC.effectivePrompt, 'Be strict on types.');

  // Persists across reload
  const reloaded = new WorkspaceContextStore(storePath);
  assert.equal(reloaded.defaultPromptId, p1.prompt.id);
  assert.equal(reloaded.get(wsB).promptMode, 'none');
  assert.equal(reloaded.get(wsA).effectivePrompt, 'Legacy project prompt');
});

test('Settings panel reorganization places GM sections in dedicated slots and disables message-feedback UI', async () => {
  const defaultsSrc = await fs.readFile(path.join(ROOT, 'scripts/runtime/gm-defaults.mjs'), 'utf8');
  assert.match(defaultsSrc, /'ui-message-feedback'/);
  assert.match(defaultsSrc, /'message-feedback'/);

  const catalogSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-model-catalog/client.js'), 'utf8');
  assert.match(catalogSrc, /settings\.models\.footer/);
  assert(!catalogSrc.includes('settings.general.item'));

  const imagesSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-images/client.js'), 'utf8');
  assert.match(imagesSrc, /settings\.models\.footer/);
  assert(!imagesSrc.includes('settings.general.item'));
  assert.match(imagesSrc, /defaultTitle/);
  assert.match(imagesSrc, /defaultDesc/);

  const connectorsSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-connectors/client.js'), 'utf8');
  assert.match(connectorsSrc, /name:'settings\.section',id:'gm-connectors'/);

  const networkSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-network-route/client.js'), 'utf8');
  assert.match(networkSrc, /name: 'settings\.section', id: 'gm-network-route'/);

  const layaSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-laya/client.js'), 'utf8');
  assert.match(layaSrc, /gm\.settings\.local-modules\.item/);

  const terraphimSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-assurance/client.js'), 'utf8');
  assert.match(terraphimSrc, /gm\.settings\.local-modules\.item/);

  const wsCtxPkg = JSON.parse(await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-workspace-context/package.json'), 'utf8'));
  const wsCtxSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-workspace-context/client.js'), 'utf8');
  assert(wsCtxSrc.includes(`id: '${wsCtxPkg.name}'`), 'client.js module id must match package.json name');
  assert(wsCtxSrc.includes('payload === undefined ? {} : { args: payload }'), 'client.js must wrap Typert args parameter');
  assert.match(wsCtxSrc, /id: 'gm-prompts'/);
  assert.match(wsCtxSrc, /id: 'workspace\.edit-project'/);
  assert.match(wsCtxSrc, /sidebar\.workspaces\.directoryFlow/);
  assert(!wsCtxSrc.includes('settings.general.item'));
});

test('CreateProjectDirectoryFlow unlocks Cancel and surfaces timeout error when workspace/create hangs', async t => {
  const dom = new JSDOM('<!doctype html><html lang="en"><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevActEnv = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // Import react-dom/client after JSDOM globals are installed so input-event support is detected.
  const { default: React } = await import('react');
  const { createRoot } = await import('react-dom/client');

  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, delay) => {
    const id = nextTimerId++;
    timers.set(id, { fn, delay });
    return id;
  };
  const fakeClearTimeout = id => {
    timers.delete(id);
  };

  let loaded;
  const source = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-workspace-context/client.js'), 'utf8');
  vm.runInNewContext(source, {
    window: {
      __ModuleLoader__: { load: value => { loaded = value; } },
      addEventListener: dom.window.addEventListener.bind(dom.window),
      removeEventListener: dom.window.removeEventListener.bind(dom.window),
    },
    document: dom.window.document,
    MutationObserver: dom.window.MutationObserver,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    console,
  });

  const registered = new Map();
  const ctx = {
    slots: {
      inject(_name, fn) { fn(); },
      register(spec, comp) { registered.set(spec.name, comp); return () => {}; },
    },
    connection: {
      rpc: {
        async call() {
          return { ok: true, value: { prompts: [], defaultPromptId: null } };
        },
      },
    },
  };
  const plugin = loaded.factory(name => {
    if (name === 'react') return React;
    throw new Error(`UNEXPECTED_DEP: ${name}`);
  });
  plugin.apply(ctx);

  const CreateProjectDirectoryFlow = registered.get('sidebar.workspaces.directoryFlow');
  assert.equal(typeof CreateProjectDirectoryFlow, 'function');

  const container = dom.window.document.getElementById('root');
  const root = createRoot(container);
  t.after(async () => {
    await React.act(async () => { root.unmount(); });
    dom.window.close();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.MutationObserver = prevMutationObserver;
    globalThis.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  });

  const pickedPaths = [];
  let cancelCount = 0;
  const renderFlow = async busy => {
    await React.act(async () => {
      root.render(React.createElement(CreateProjectDirectoryFlow, {
        open: true,
        busy,
        onPicked(picked) {
          pickedPaths.push(picked);
          root.render(React.createElement(CreateProjectDirectoryFlow, {
            open: true,
            busy: true,
            onPicked() {},
            onCancel() { cancelCount += 1; },
          }));
        },
        onCancel() { cancelCount += 1; },
      }));
    });
  };

  await renderFlow(false);

  const findButton = text => [...container.querySelectorAll('button')].find(btn => btn.textContent === text);
  const manualToggle = findButton('Or enter path manually');
  assert(manualToggle, 'manual path toggle must be rendered');
  await React.act(async () => { manualToggle.click(); });

  const pathInput = container.querySelector('input[placeholder="Absolute folder path"]');
  assert(pathInput, 'manual path input must be rendered');
  const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set;
  await React.act(async () => {
    valueSetter.call(pathInput, 'C:\\synthetic-project');
    pathInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });

  const addPathBtn = findButton('Add path');
  assert(addPathBtn, 'Add path button must be rendered');
  await React.act(async () => { addPathBtn.click(); });

  const createBtn = findButton('Create project');
  assert(createBtn, 'Create project button must be rendered');
  await React.act(async () => { createBtn.click(); });

  assert.deepEqual(pickedPaths, ['C:\\synthetic-project']);
  const creatingBtn = findButton('Creating…');
  assert(creatingBtn && creatingBtn.disabled, 'Create button must show Creating… and be disabled while pending');
  const cancelWhileBusy = findButton('Cancel');
  assert(cancelWhileBusy && cancelWhileBusy.disabled, 'Cancel button must be disabled before timeout');

  const timeoutEntry = [...timers.values()].find(entry => entry.delay === 20000);
  assert(timeoutEntry, '20000ms create timeout must be scheduled');
  await React.act(async () => { timeoutEntry.fn(); });

  const alert = container.querySelector('[role="alert"]');
  assert(alert && alert.textContent.includes('taking too long'), 'timeout alert message must be displayed');
  const cancelAfterTimeout = findButton('Cancel');
  assert(cancelAfterTimeout && !cancelAfterTimeout.disabled, 'Cancel button must unlock after timeout despite ownerBusy');

  await React.act(async () => { cancelAfterTimeout.click(); });
  assert.equal(cancelCount, 1);
});
