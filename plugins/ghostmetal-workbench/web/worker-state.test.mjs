import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWebReader, Worker } from './index.mjs';
import { pythonCandidates } from '../runtime-paths.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const python = pythonCandidates({ environmentKey: 'GM_WEB_TEST_PYTHON' })[0];
assert(python, 'Python 3 is required for the offline worker state regression');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isolatedFactory=fixture=>(python,state)=>new Worker(python,state,{launchProcess:(command,args,options)=>spawn(command,
  ['-I','-B','-X','utf8',path.join(here,'tests/isolated_launcher.py'),fixture,args.at(-1)],options)});
async function inventory(root) {
  const out = [];
  async function walk(dir, relative = '') {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const rel = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
      else out.push([rel, digest(await fs.readFile(path.join(dir, entry.name)))]);
    }
  }
  await walk(root); return out.sort((a, b) => a[0].localeCompare(b[0]));
}
function probe(worker, label, environment) {
  const result = spawnSync(python, ['-I', '-B', path.join(here, 'tests/state_probe.py'), worker, label], {
    env: { ...process.env, ...environment, PYTHONDONTWRITEBYTECODE: '1' }, windowsHide: true, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}

test('actual Python worker persists only in its profile, including restart and default dataHome', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-worker-state-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, 'immutable-source'); await fs.mkdir(source);
  for (const file of ['reader_worker.py', 'worker_state.py']) await fs.copyFile(path.join(here, file), path.join(source, file));
  await fs.copyFile(path.join(here,'../python_dependencies.py'),path.join(source,'python_dependencies.py'));
  // Old install-local caches must never be read or migrated into either profile.
  await fs.writeFile(path.join(source, 'per-host-history.json'), JSON.stringify({ forbiddenLegacy: { last_ts: Date.now() / 1000 } }));
  await fs.writeFile(path.join(source, 'search-cache.json'), JSON.stringify({ forbiddenLegacy: { ts: Date.now() / 1000 } }));
  const before = await inventory(source), worker = path.join(source, 'reader_worker.py'), a = path.join(temp, 'profile-a'), b = path.join(temp, 'profile-b');
  const one = probe(worker, 'profile-a.invalid', { GM_WEB_STATE_DIR: a, DSH_HOME: path.join(temp, 'unused-home') });
  const two = probe(worker, 'profile-b.invalid', { GM_WEB_STATE_DIR: '', DSH_HOME: b });
  assert.deepEqual(one.before, { history: [], search: [] }); assert.deepEqual(two.before, { history: [], search: [] });
  // Python canonicalizes Windows 8.3 aliases and macOS /var symlinks.
  assert.equal(await fs.realpath(one.stateDir), await fs.realpath(a));
  assert.equal(await fs.realpath(two.stateDir), await fs.realpath(path.join(b, 'workbench', 'web')));
  const again = probe(worker, 'profile-a-next.invalid', { GM_WEB_STATE_DIR: a, DSH_HOME: b });
  assert.deepEqual(again.before, { history: ['profile-a.invalid'], search: ['profile-a.invalid'] });
  for (const dir of [one.stateDir, two.stateDir]) assert.deepEqual((await fs.readdir(dir)).sort(), ['last-network.json', 'per-host-history.json', 'search-cache.json']);
  assert.deepEqual(await inventory(source), before);
});

test('JS worker launch passes each explicit stateDir and leaves installed source inventory unchanged', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-worker-launch-'));
  await fs.copyFile(path.join(here, 'tests/worker_stubs.py'), path.join(temp, 'worker_stubs.py'));
  await fs.writeFile(path.join(temp, 'sitecustomize.py'), `from worker_stubs import install
install()
import atexit, os, time
from pathlib import Path
state = Path(os.environ['GM_WEB_STATE_DIR'])
state.joinpath('pid').write_text(str(os.getpid()))
def cleanup():
    time.sleep(0.15)
    state.joinpath('exited').write_text(str(os.getpid()))
atexit.register(cleanup)
`);
  const before = await inventory(here);
  const stateA = path.join(temp, 'a'), stateB = path.join(temp, 'b');
  const a = createWebReader({ pythonPath: python, stateDir: stateA, cacheDir: path.join(temp, 'cache-a'),createWorker:isolatedFactory(temp) });
  const b = createWebReader({ pythonPath: python, stateDir: stateB, cacheDir: path.join(temp, 'cache-b'),createWorker:isolatedFactory(temp) });
  t.after(async () => {
    try { await Promise.all([a.close(), b.close()]); }
    finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  });
  const results = await Promise.all([a.status(), b.status()]);
  assert(results.every(x => x.browserInstalled === false && x.publicWebOnly === true));
  await a.close(); await b.close();
  for (const state of [stateA, stateB]) {
    assert.deepEqual((await fs.readdir(state)).sort(), ['exited', 'last-network.json', 'pid']);
    const pid = Number(await fs.readFile(path.join(state, 'pid'), 'utf8'));
    assert.equal(Number(await fs.readFile(path.join(state, 'exited'), 'utf8')), pid);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'close must wait for process exit, including deferred Python cleanup');
  }
  // A gracefully closed idle reader may restart, but never while its previous
  // child still owns the profile or has pending output/error callbacks.
  assert.equal((await a.status()).publicWebOnly, true);
  await a.close();
  assert.deepEqual(await inventory(here), before);
});

test('timeout recovery waits for the old child and forced close has a bounded drain', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-worker-stop-'));
  await fs.copyFile(path.join(here, 'tests/worker_stubs.py'), path.join(temp, 'worker_stubs.py'));
  await fs.writeFile(path.join(temp, 'sitecustomize.py'), `from worker_stubs import install
install()
import atexit, os, time
from pathlib import Path
state = Path(os.environ['GM_WEB_STATE_DIR'])
state.joinpath('pid').write_text(str(os.getpid()))
def cleanup():
    time.sleep(30)
atexit.register(cleanup)
if not state.joinpath('started').exists():
    state.joinpath('started').write_text('1')
    time.sleep(30)
`);
  const state = path.join(temp, 'profile'), worker = isolatedFactory(temp)(python, state);
  t.after(async () => {
    try { await worker.close(); }
    finally {
      await fs.rm(temp, { recursive: true, force: true });
    }
  });
  const first = worker.call({ command: 'status' }, 5000);
  const firstFailure = assert.rejects(first, { code: 'timeout' });
  // Let the real interpreter install its delayed fixture before timing out.
  const deadline = Date.now() + 4000;
  while (!await fs.stat(path.join(state, 'started')).then(() => true, () => false)) {
    assert(Date.now() < deadline, 'Python startup fixture was not reached');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const oldPid = Number(await fs.readFile(path.join(state, 'pid'), 'utf8'));
  worker.fail(Object.assign(new Error('Synthetic retrieval deadline'), { code: 'timeout' }));
  const recovery = worker.call({ command: 'status' }, 5000);
  await firstFailure;
  assert.equal((await recovery).publicWebOnly, true);
  assert.throws(() => process.kill(oldPid, 0), { code: 'ESRCH' });
  const currentPid = Number(await fs.readFile(path.join(state, 'pid'), 'utf8'));
  assert.notEqual(currentPid, oldPid);
  const begin = Date.now();
  await worker.close();
  assert(Date.now() - begin < 6500, 'a stuck Python finalizer must be terminated within the shutdown bound');
  assert.throws(() => process.kill(currentPid, 0), { code: 'ESRCH' });
  assert.equal(worker.child, null);
});
