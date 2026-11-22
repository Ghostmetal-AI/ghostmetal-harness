import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {runDocumentWorker} from '../documents/index.mjs';
import {Library} from '../library/index.mjs';

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gm-document-cancel-')));
  t.after(async () => { assert.equal(await fs.realpath(root), root); assert(path.basename(root).startsWith('gm-document-cancel-')); await fs.rm(root, {recursive: true, force: true}); });
  return root;
}
async function processAlive(pid) {
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
  if (process.platform === 'linux') {
    const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
    if (!stat || /^.*\) Z /.test(stat)) return false;
  }
  return true;
}

test('actual extractor subprocess tree stops on abort before the index promise settles', {timeout: 15000}, async t => {
  const root = await fixture(t), workspace = path.join(root, 'workspace'); await fs.mkdir(workspace);
  const note = path.join(workspace, 'notes.txt'), marker = path.join(root, 'pids.json'), helper = path.join(root, 'worker.cjs');
  await fs.writeFile(note, 'cancelled extraction');
  await fs.writeFile(helper, `const fs=require('node:fs');const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});fs.writeFileSync(process.argv[2],JSON.stringify({worker:process.pid,child:child.pid}));setInterval(()=>{},1000);`);
  const library = new Library({databasePath: ':memory:', roots: [{project: workspace, path: workspace}],
    semantic: {model: 'disabled-fixture', status: () => ({mode: 'not_loaded'}), async close() {}},
    extractor: (_file, options) => runDocumentWorker(process.execPath, [helper, marker], {}, {signal: options.signal}),
  });
  const controller = new AbortController(), pending = library.refresh({project: workspace, embed: false, signal: controller.signal});
  const rejected = assert.rejects(pending, /stop actual extraction/);
  try {
    let pids;
    for (let i = 0; i < 400 && !pids; i++) { pids = await fs.readFile(marker, 'utf8').then(JSON.parse).catch(() => null); if (!pids) await delay(10); }
    assert(pids, 'worker did not start'); assert(await processAlive(pids.worker)); assert(await processAlive(pids.child));
    const start = performance.now(); controller.abort(Error('stop actual extraction')); await rejected;
    assert(performance.now() - start < 5000);
    assert.equal(await processAlive(pids.worker), false); assert.equal(await processAlive(pids.child), false);
    assert.equal(library.status().documents, 0); assert.equal(library.status().failures.length, 0);
  } finally { controller.abort(Error('stop actual extraction')); await rejected; await library.close(); }
});

test('worker rejects pre-aborted execution without spawning and preserves successful protocol', async () => {
  assert.throws(() => runDocumentWorker(process.execPath, ['-e', 'process.exit(99)'], {}, {signal: AbortSignal.abort(Error('already cancelled'))}), /already cancelled/);
  const result = await runDocumentWorker(process.execPath, ['-e', 'process.stdout.write(JSON.stringify({ok:true,result:{status:"passed"}}))'], {});
  assert.deepEqual(result, {status: 'passed'});
});
