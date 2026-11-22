import { spawn, execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {pythonCandidates,dataHome,externalResourcePath} from '../runtime-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PYTHON = path.join(HERE, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const clone = value => JSON.parse(JSON.stringify(value));
const bounded = (value, fallback, min, max) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
const SECRET_KEYS = new Set(['apikey','accesstoken','refreshtoken','idtoken','authorization','auth','token','password','passwd','secret','session','sessionid','jwt','signature','sig']);
const hasSecretQuery = parsed => [...parsed.searchParams.keys()].some(key => SECRET_KEYS.has(key.toLowerCase().replace(/[^a-z0-9]/g, '')));

export class Worker {
  constructor(pythonPath, stateDir, {launchProcess=spawn}={}) { this.pythonPath = pythonPath; this.stateDir = stateDir; this.launchProcess=launchProcess; this.pending = new Map(); this.child = null; this.serial = 0; this.buffer = ''; this.stderr = ''; this.progress = null; this.run = null; this.stopping = null; this.closing = null; }
  ref(active) {
    this.child?.[active ? 'ref' : 'unref']?.();
    for (const stream of [this.child?.stdin, this.child?.stdout, this.child?.stderr]) stream?._handle?.[active ? 'ref' : 'unref']?.();
  }
  start() {
    if (this.child) return;
    const script=externalResourcePath(path.join(HERE, 'reader_worker.py'));
    mkdirSync(this.stateDir, { recursive: true });
    const child = this.launchProcess(this.pythonPath, ['-I', '-B', '-X', 'utf8', script], {
      cwd: this.stateDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GM_WEB_STATE_DIR: this.stateDir, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONNOUSERSITE: '1' },
    });
    this.child = child;
    const run = { child, closed: false };
    run.done = new Promise(resolve => { run.resolve = resolve; });
    this.run = run;
    this.buffer = ''; this.stderr = '';
    child.stdin.on('error', error => this.fail(error, child));
    child.stdout.on('error', error => this.fail(error, child));
    child.stderr.on('error', error => this.fail(error, child));
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stderr.on('data', value => { if (this.child !== child) return; this.stderr = (this.stderr + value).slice(-4000); if (process.env.GM_WEB_DEBUG) process.stderr.write(value); });
    child.stdout.on('data', value => {
      if (this.child !== child) return;
      this.buffer += value;
      if (this.buffer.length > 3_000_000) return this.fail(new Error('Web reader response exceeded protocol limit.'));
      let index;
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1);
        let data;
        try { data = JSON.parse(line); } catch { continue; }
        const pending = this.pending.get(data.id);
        if (!pending) continue;
        if (data.progress && typeof data.progress.stage === 'string') {
          this.progress = {stage: data.progress.stage, elapsedMs: data.progress.elapsedMs, receivedAt: Date.now()};
          pending.stages.push({stage:data.progress.stage,elapsedMs:data.progress.elapsedMs});
          if(pending.stages.length>24) pending.stages.shift();
          continue;
        }
        clearTimeout(pending.timer); this.pending.delete(data.id);
        if (data.error) pending.reject(Object.assign(new Error(data.error.message), { code: data.error.code, diagnostics: {stages:pending.stages} }));
        else pending.resolve(pending.stages.length ? {...data.result, diagnostics:{stages:pending.stages}} : data.result);
        if (!this.pending.size && !this.closing && !this.stopping) this.ref(false);
      }
    });
    child.on('error', error => this.fail(error, child));
    // 'exit' can precede drained pipes and released Windows cwd handles.
    child.on('close', (code, signal) => {
      run.closed = true; run.resolve();
      if (this.child !== child) return;
      this.child = null; this.run = null;
      for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(Object.assign(new Error(`Web reader stopped (${signal ?? code}).`), { code: 'worker_stopped' })); }
      this.pending.clear();
    });
  }
  fail(error, child = this.child) {
    if (child !== this.child) return;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(Object.assign(error,{diagnostics:{stages:pending.stages}})); }
    this.pending.clear(); this.kill().catch(() => {});
  }
  kill(graceMs = 0) {
    if (this.stopping) return this.stopping;
    const run = this.run;
    if (!run) return Promise.resolve();
    this.ref(true);
    const wait = async ms => {
      let timer;
      try { await Promise.race([run.done, new Promise(resolve => { timer = setTimeout(resolve, ms); })]); }
      finally { clearTimeout(timer); }
      return run.closed;
    };
    const stopping = (async () => {
      // Allow the protocol close response to be followed by Python's cleanup.
      if (graceMs && await wait(graceMs)) return;
      if (run.closed) return;
      const child = run.child;
      if (process.platform === 'win32' && child.pid) {
        // Keep the owned tree termination bounded; wait for this helper too so
        // it cannot outlive close() and later act on a recycled process ID.
        await new Promise(resolve => execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 2000 }, () => resolve()));
      } else child.kill('SIGTERM');
      if (await wait(1000)) return;
      child.kill('SIGKILL');
      if (await wait(2000)) return;
      throw Object.assign(new Error('The web worker did not stop within its shutdown deadline.'), { code: 'worker_shutdown_timeout' });
    })();
    this.stopping = stopping;
    // On a shutdown failure, retain the rejected barrier: do not launch a new
    // worker while an old one may still own this profile.
    stopping.then(() => { if (this.stopping === stopping) this.stopping = null; }, () => {});
    return stopping;
  }
  async call(command, timeoutMs) {
    if (this.closing) await this.closing;
    if (this.stopping) await this.stopping;
    if (!existsSync(this.pythonPath)) return Promise.reject(Object.assign(new Error('The isolated Python environment is not installed.'), { code: 'runtime_unavailable' }));
    this.start(); this.ref(true);
    return this.request(command, timeoutMs);
  }
  request(command, timeoutMs) {
    const child = this.child;
    this.progress = null;
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(Object.assign(new Error('The bounded web retrieval deadline expired.'), { code: 'timeout' }), child), timeoutMs);
      this.pending.set(id, { resolve, reject, timer, stages:[] });
      child.stdin.write(`${JSON.stringify({ ...command, id })}\n`, error => { if (error) this.fail(error, child); });
    });
  }
  close() {
    if (this.closing) return this.closing;
    const closing = (async () => {
      if (this.stopping) await this.stopping;
      if (!this.child) return;
      this.ref(true);
      try { await this.request({ command: 'close' }, 5000); } catch {} finally { await this.kill(500); }
    })();
    this.closing = closing;
    closing.then(() => { if (this.closing === closing) this.closing = null; }, () => { if (this.closing === closing) this.closing = null; });
    return closing;
  }
}

/** Public retrieval only. Test-only private access cannot be enabled by a tool call. */
export function createWebReader({ cacheDir = path.join(dataHome(), 'workbench','web-cache'), stateDir = path.join(dataHome(), 'workbench', 'web'), pythonPath, cacheTtlMs = 15 * 60_000, allowPrivateForTests = false, createWorker=(python,state)=>new Worker(python,state) } = {}) {
  stateDir = path.resolve(stateDir);
  const selected=pythonCandidates({configured:pythonPath,environmentKey:'GM_WEB_PYTHON',installRoot:path.resolve(HERE,'../../..'),localVenv:path.join(HERE,'.venv')})[0]??DEFAULT_PYTHON;
  const worker = createWorker(selected, stateDir);
  const inflight = new Map();
  let queue = Promise.resolve();
  let last = null;
  const serial = operation => { const pending = queue.then(operation, operation); queue = pending.catch(() => {}); return pending; };
  const writeAtomic = async (file, value) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(value), 'utf8');
    await fs.rename(temp, file).catch(async error => { await fs.rm(temp, { force: true }); throw error; });
  };
  const finish = async value => {
    last = { at: new Date().toISOString(), url: value.url, status: value.status, method: value.method, elapsedMs: value.elapsedMs, error: value.error?.code, cached: Boolean(value.cached) };
    if (stateDir) await writeAtomic(path.join(stateDir, 'web-status.json'), last).catch(() => {});
    return value;
  };
  const clip = (value, maxChars) => {
    const copy = clone(value);
    if (copy.text?.length > maxChars) { copy.text = copy.text.slice(0, maxChars); copy.truncated = true; copy.warnings = [...(copy.warnings ?? []), `Readable text truncated to ${maxChars} characters; follow source URL for full text.`]; }
    return copy;
  };
  async function fetchPage(rawUrl, options = {}) {
    const begin = Date.now();
    const mode = options.mode ?? 'auto';
    const maxChars = bounded(options.maxChars, 24_000, 500, 100_000);
    let url;
    try {
      const parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error();
      if (hasSecretQuery(parsed)) return finish({status:'failed',url:`${parsed.origin}${parsed.pathname}`,text:'',links:[],warnings:[],error:{code:'credential_url',message:'Public reading does not accept authentication tokens or API keys in URL parameters.'}});
      parsed.hash = ''; url = parsed.href;
    } catch { return finish({ status: 'failed', url: '', text: '', links: [], warnings: [], error: { code: 'invalid_url', message: 'Use an absolute public http(s) URL without credentials.' } }); }
    if (!['auto', 'fast', 'browser'].includes(mode)) return finish({ status: 'failed', url, text: '', links: [], warnings: [], error: { code: 'invalid_mode', message: 'Mode must be auto, fast, or browser.' } });
    const key = createHash('sha256').update(`${mode}\n${url}`).digest('hex');
    const cacheFile = path.join(cacheDir, `${key}.json`);
    if (!options.refresh) {
      try {
        const saved = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
        if (saved.key === key && saved.value?.status === 'ok' && Date.now() - saved.savedAt >= 0 && Date.now() - saved.savedAt < cacheTtlMs) {
          return finish(clip({ ...saved.value, cached: true, elapsedMs: Date.now() - begin }, maxChars));
        }
      } catch {}
    }
    if (!inflight.has(key)) {
      const timeoutMs = bounded(options.timeoutMs, 60_000, 1000, 150_000);
      const deadline = begin + timeoutMs;
      let cancelled = false, started = false, timer;
      const timeoutResult = () => ({ status: 'failed', url, canonicalUrl: url, text: '', links: [], warnings: [], cached: false, elapsedMs: Date.now() - begin, error: { code: started ? 'timeout' : 'queue_timeout', message: started ? 'The total retrieval deadline expired.' : 'The retrieval queue deadline expired before a network request started.', ...(started && worker.progress ? {lastStage:worker.progress.stage,stageElapsedMs:Date.now()-worker.progress.receivedAt} : {}) } });
      const deadlinePromise = new Promise(resolve => { timer = setTimeout(() => { cancelled = true; if (started) worker.fail(Object.assign(new Error('The total retrieval deadline expired.'), {code:'timeout'})); resolve(timeoutResult()); }, timeoutMs); });
      const operation = serial(async () => {
        if (cancelled || Date.now() >= deadline) return timeoutResult();
        started = true;
        let result;
        try {
          const remaining = Math.max(1, deadline - Date.now());
          result = await worker.call({ command: 'fetch', url, mode, timeoutMs: remaining, allowPrivateForTests }, remaining);
          result.cached = false;
  armIdleClose();
          if (result.status === 'ok') await writeAtomic(cacheFile, { key, savedAt: Date.now(), value: result }).catch(() => {});
        } catch (error) {
          result = { status: 'failed', url, canonicalUrl: url, text: '', links: [], warnings: [], cached: false, elapsedMs: Date.now() - begin, error: { code: error.code ?? 'retrieval_failed', message: String(error.message).slice(0, 500) }, ...(error.diagnostics ? {diagnostics:error.diagnostics} : {}) };
        }
        return result;
      });
      const boundedOperation = Promise.race([operation, deadlinePromise]).finally(() => clearTimeout(timer));
      inflight.set(key, boundedOperation);
      boundedOperation.finally(() => { if (inflight.get(key) === boundedOperation) inflight.delete(key); });
    }
    return finish(clip(await inflight.get(key), maxChars));
  }
  let idleTimer = null;
function armIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { idleTimer = null; serial(() => worker.close()).catch(() => {}); }, 300000);
  idleTimer.unref?.();
}

async function status() {
    try {
      const runtime = await serial(() => worker.call({ command: 'status' }, 15000));
      return { ...runtime, cacheDir, cacheTtlMs, last, privateAccessForTests: allowPrivateForTests, privacy: 'Public page text is cached locally; no account cookies are imported.' };
    } catch (error) {
      return { available: false, cacheDir, last, error: { code: error.code ?? 'runtime_unavailable', message: error.message } };
    }
  }
  async function search(query, options = {}) {
    const q = String(query ?? '').trim().slice(0, 400);
    if (!q) throw Object.assign(new Error('Empty search query.'), { code: 'invalid_query' });
    const maxResults = bounded(options.maxResults, 5, 1, 10);
    const timeoutMs = bounded(options.timeoutMs, 15000, 1000, 30000);
    const result = await serial(() => worker.call({ command: 'search', query: q, maxResults, timeoutMs, refresh: options.refresh === true }, timeoutMs));
    armIdleClose();
    return result;
  }

  return { fetchPage, search, status, close: () => serial(() => worker.close()) };
}
