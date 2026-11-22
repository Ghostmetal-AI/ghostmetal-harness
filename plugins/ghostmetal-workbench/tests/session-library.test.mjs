import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Library, normalizePath} from '../library/index.mjs';
import {SessionLibraries} from '../session-library.mjs';
import {Workbench, apply} from '../index.js';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gm-session-library-')));
  const a = path.join(root, 'workspace-a'), b = path.join(root, 'workspace-b'), state = path.join(root, 'state');
  await Promise.all([fs.mkdir(a), fs.mkdir(b)]);
  await Promise.all([fs.writeFile(path.join(a, 'notes.txt'), 'sharedmarker alphaonly'), fs.writeFile(path.join(b, 'notes.txt'), 'sharedmarker betaonly')]);
  const sessions = [{id: 'session-a', header: {cwd: a}}, {id: 'session-b', header: {cwd: b}}];
  const workspaces = sessions.map(session => ({path: session.header.cwd, sessionIds: [session.id]}));
  const effects = [];
  class TestLibrary extends Library {
    constructor(options) { super({...options,
      extractor: async file => { effects.push(['extract', file]); return {chunks: [{text: await fs.readFile(file, 'utf8'), locator: {type: 'text'}}]}; },
      semantic: {model: 'disabled-fixture', status: () => ({mode: 'not_loaded'}), ready() { throw Error('UNEXPECTED_MODEL_LOAD'); }, async close() {}},
    }); }
  }
  const create = () => new SessionLibraries({Library: TestLibrary, dataDir: state, workspaces: () => workspaces});
  const pool = create();
  t.after(async () => { await pool.close(); assert.equal(await fs.realpath(root), root); assert(path.basename(root).startsWith('gm-session-library-')); await fs.rm(root, {recursive: true, force: true}); });
  return {root, a, b, state, sessions, workspaces, pool, create, effects, TestLibrary};
}

test('fresh selected workspace requires explicit index, then production search finds its file', async t => {
  const f = await fixture(t), session = f.sessions[0];
  const service = {sessionLibraries: f.pool, requireOwner() {}, async requireReady() {}};
  const exec = {agent: {session}, signal: new AbortController().signal};
  const before = await Workbench.prototype.searchSession.call(service, {query: 'alphaonly'}, exec);
  assert.equal(before.status, 'index_required'); assert.equal(f.effects.length, 0);
  await assert.rejects(fs.stat(f.state), {code: 'ENOENT'});
  const indexed = await f.pool.refresh(session, {}, exec.signal); assert.equal(indexed.indexed, 1);
  const result = await Workbench.prototype.searchSession.call(service, {query: 'alphaonly'}, exec);
  assert.equal(result.results.length, 1); assert.equal(normalizePath(result.results[0].path), normalizePath(path.join(f.a, 'notes.txt')));
  assert.equal(f.pool.status(session).library.watching, false);
  assert.equal(f.pool.status(session).library.semantic.mode, 'not_loaded');
});

test('concurrent sessions index independently and never return another workspace', async t => {
  const f = await fixture(t);
  const indexed = await Promise.all(f.sessions.map(session => f.pool.refresh(session)));
  assert.deepEqual(indexed.map(result => result.indexed), [1, 1]);
  const results = await Promise.all(f.sessions.map(session => f.pool.search(session, {query: 'sharedmarker'})));
  assert.deepEqual(results.map(result => result.results.length), [1, 1]);
  assert(results[0].results[0].text.includes('alphaonly')); assert(results[1].results[0].text.includes('betaonly'));
  assert.equal((await f.pool.search(f.sessions[0], {query: 'betaonly'})).results.length, 0);
  assert.equal(f.pool.entries.size, 2);
});

test('restart reuses persisted index without implicit crawl or semantic load', async t => {
  const f = await fixture(t); await f.pool.refresh(f.sessions[0]); await f.pool.close();
  const count = f.effects.length, reopened = f.create();
  try { assert.equal((await reopened.search(f.sessions[0], {query: 'alphaonly'})).results.length, 1); assert.equal(f.effects.length, count); }
  finally { await reopened.close(); }
});

test('removed or same-size edited files are excluded before search and automatic recall', async t => {
  const f = await fixture(t), session = f.sessions[0], file = path.join(f.a, 'notes.txt');
  await f.pool.refresh(session); assert.equal((await f.pool.search(session, {query: 'alphaonly'})).results.length, 1);
  const old = await fs.stat(file);
  await fs.writeFile(file, 'sharedmarker gammaonly'); await fs.utimes(file, old.atime, old.mtime);
  let result = await f.pool.search(session, {query: 'alphaonly'});
  assert.equal(result.status, 'index_stale'); assert.equal(result.results.length, 0); assert.equal(result.omitted[0].reason, 'content_changed');
  const recall = {closed: false, turns: new WeakMap(), sessionLibraries: f.pool, requireOwner() {}, async requireReady() {}};
  const messages = [{role: 'user', source: {kind: 'user'}, content: [{type: 'text', text: 'Find sharedmarker alphaonly'}]}];
  assert.equal(await Workbench.prototype.readRecall.call(recall, session, messages, 1), null);
  await fs.unlink(file); result = await f.pool.search(session, {query: 'alphaonly'});
  assert.equal(result.results.length, 0); assert.equal(result.omitted[0].reason, 'file_removed');
  assert.equal(await Workbench.prototype.readRecall.call(recall, session, messages, 2), null);
});

test('an uncooperative cancelled extractor cannot commit later and does not block forever', async t => {
  const f = await fixture(t), entered = Promise.withResolvers(), release = Promise.withResolvers();
  class Delayed extends f.TestLibrary {
    constructor(options) { super(options); this.extractor = async () => { entered.resolve(); await release.promise; return {chunks: [{text: 'latewrite marker'}]}; }; }
  }
  const pool = new SessionLibraries({Library: Delayed, dataDir: f.state, workspaces: () => f.workspaces});
  const controller = new AbortController();
  const pending = pool.refresh(f.sessions[0], {}, controller.signal); const failed = assert.rejects(pending, /fixture cancellation/);
  try {
    await entered.promise; const start = performance.now(); controller.abort(Error('fixture cancellation')); await failed;
    assert(performance.now() - start < 4000); assert.equal(pool.status(f.sessions[0]).library.documents, 0);
    release.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(pool.status(f.sessions[0]).library.documents, 0); assert.equal(pool.status(f.sessions[0]).library.failures.length, 0);
  } finally { release.resolve(); await pool.close(); }
});

test('cancelling a queued refresh never aborts the active caller', async t => {
  const f = await fixture(t), entered = Promise.withResolvers(), release = Promise.withResolvers(); let activeSignal;
  class Delayed extends f.TestLibrary {
    constructor(options) { super(options); const extract = this.extractor; this.extractor = async (file, options) => { activeSignal = options.signal; entered.resolve(); await release.promise; return extract(file, options); }; }
  }
  const pool = new SessionLibraries({Library: Delayed, dataDir: f.state, workspaces: () => f.workspaces});
  const first = pool.refresh(f.sessions[0]);
  try {
    await entered.promise;
    const controller = new AbortController(), second = pool.refresh(f.sessions[0], {}, controller.signal);
    const rejected = assert.rejects(second, /cancel waiting caller/); controller.abort(Error('cancel waiting caller')); await rejected;
    assert.equal(activeSignal.aborted, false); release.resolve(); assert.equal((await first).indexed, 1);
    assert.equal(pool.status(f.sessions[0]).library.documents, 1);
  } finally { release.resolve(); await first; await pool.close(); }
});

test('missing selection, forged arguments, root and mismatched native membership fail before reading files', async t => {
  const f = await fixture(t);
  await assert.rejects(f.pool.search(undefined, {query: 'sharedmarker', cwd: f.a}), /WORKSPACE_NOT_SELECTED/);
  await assert.rejects(f.pool.refresh({id: 'unselected', header: {cwd: os.homedir()}}), /WORKSPACE_NOT_SELECTED/);
  await assert.rejects(f.pool.refresh({id: 'session-a', header: {cwd: f.b}}), /WORKSPACE_NOT_SELECTED/);
  await assert.rejects(f.pool.refresh({id: 'root', header: {cwd: path.parse(f.a).root}}), /WORKSPACE_SCOPE_REFUSED/);
  await assert.rejects(f.pool.refresh({id: 'relative', header: {cwd: '.'}}), /WORKSPACE_NOT_SELECTED/);
  assert.equal(f.effects.length, 0); await assert.rejects(fs.stat(f.state), {code: 'ENOENT'});
});

test('configured project remains available without a native workspace registry', async t => {
  const f = await fixture(t), project = normalizePath(f.a);
  const library = new f.TestLibrary({databasePath: ':memory:', roots: [{project, path: project}]});
  const legacy = new SessionLibraries({Library: f.TestLibrary, dataDir: f.state, configuredProject: project, configuredLibrary: library});
  try { await legacy.refresh(undefined); assert.equal((await legacy.search(undefined, {query: 'alphaonly'})).results.length, 1); assert.equal(legacy.entries.size, 0); }
  finally { await legacy.close(); await library.close(); }
});

test('explicit configured project also works with the empty public legacy roots', async t => {
  const f = await fixture(t);
  const explicit = new SessionLibraries({Library: f.TestLibrary, dataDir: f.state, configuredProject: f.a});
  try { await explicit.refresh(); assert.equal((await explicit.search(undefined, {query: 'alphaonly'})).results.length, 1); }
  finally { await explicit.close(); }
});

test('selected directory cannot traverse a linked sibling workspace', async t => {
  const f = await fixture(t);
  await fs.symlink(f.b, path.join(f.a, 'linked-outside'), process.platform === 'win32' ? 'junction' : 'dir');
  await f.pool.refresh(f.sessions[0]);
  assert.equal((await f.pool.search(f.sessions[0], {query: 'betaonly'})).results.length, 0);
  assert.equal(f.effects.length, 1);
});

test('index stops before side effects when caller is already cancelled; removed membership revokes access', async t => {
  const f = await fixture(t), cancelled = AbortSignal.abort(Error('fixture cancelled'));
  await assert.rejects(f.pool.refresh(f.sessions[0], {}, cancelled), /fixture cancelled/);
  assert.equal(f.effects.length, 0); await assert.rejects(fs.stat(f.state), {code: 'ENOENT'});
  await f.pool.refresh(f.sessions[0]); f.workspaces[0].sessionIds = [];
  await assert.rejects(f.pool.search(f.sessions[0], {query: 'alphaonly'}), /WORKSPACE_NOT_SELECTED/);
});

test('real native plugin is ready without a research project and forwards the tool execution session', async t => {
  const f = await fixture(t), ctx = new Context(), tools = new Map();
  ctx.provide('tools', {register(tool) { tools.set(tool.name, tool); }});
  ctx.provide('systemPrompt', {section() {}});
  ctx.provide('workspaceRegistry', {list: () => f.workspaces});
  try {
    await ctx.plugin(TypertRegistry);
    await ctx.plugin({name: 'session-library-native-fixture', apply(child) { apply(child, {dataDir: path.join(f.root, 'native-state'), configPath: path.join(f.root, 'absent-config.json'), memoryPath: path.join(f.root, 'native-memory.sqlite')}); }});
    await ctx.gmWorkbench.ready;
    assert.equal(ctx.gmWorkbench.phase, 'ready');
    assert.equal(ctx.gmWorkbench.research.status().reason, 'RESEARCH_WORKSPACE_NOT_CONFIGURED');
    // Keep real registered production callbacks; inject only the synthetic extractor backend.
    await ctx.gmWorkbench.sessionLibraries.close(); ctx.gmWorkbench.sessionLibraries = f.pool;
    const exec = {agent: {session: f.sessions[0]}, signal: new AbortController().signal};
    const search = args => tools.get('workspace_search').execute(args, exec).then(result => JSON.parse(result.text));
    assert.equal((await search({query: 'alphaonly'})).status, 'index_required');
    const indexed = JSON.parse((await tools.get('workspace_index').execute({}, exec)).text);
    assert.equal(indexed.state, 'completed'); assert.equal(indexed.result.indexed, 1);
    assert.equal((await search({query: 'alphaonly'})).results.length, 1);
    const status = JSON.parse((await tools.get('workspace_status').execute({}, exec)).text);
    assert.equal(status.project, normalizePath(f.a));
    const wrong = JSON.parse((await tools.get('workspace_search').execute({query: 'alphaonly'}, {agent: {session: f.sessions[1]}})).text);
    assert.equal(wrong.status, 'index_required'); assert.deepEqual(wrong.results, []);
  } finally { await ctx.fiber.dispose(); }
});
