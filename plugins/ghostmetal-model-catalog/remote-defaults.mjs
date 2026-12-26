import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {validModelId} from '../ghostmetal-images/router.js';
import {apiEffortToDsh} from './catalog.mjs';

export const DEFAULTS_URL = 'https://api.ghostmetal.io/v1/gmh/defaults';
export const MAX_DEFAULTS_BYTES = 256 * 1024;
const ALLOWED_ROLES = ['chat', 'subagent', 'compaction', 'memory', 'nextPrompt', 'image'];
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function defaultsPath(root = process.env.GM_STATE_DIR ?? process.env.DSH_HOME) {
  return root ? path.join(path.resolve(root), 'model-catalog', 'gmh-defaults.json') : null;
}

export function normalizeRemoteDefaults(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema !== 1) {
    throw Error('DEFAULTS_INVALID_RESPONSE');
  }
  const aliases = {};
  if (value.aliases !== undefined) {
    if (!value.aliases || typeof value.aliases !== 'object' || Array.isArray(value.aliases)) {
      throw Error('DEFAULTS_INVALID_RESPONSE');
    }
    const entries = Object.entries(value.aliases);
    if (entries.length > 256) throw Error('DEFAULTS_INVALID_RESPONSE');
    for (const [alias, target] of entries.sort(([a], [b]) => compare(a, b))) {
      if (typeof alias === 'string' && typeof target === 'string' && validModelId(alias) && validModelId(target) && alias !== target) {
        aliases[alias] = target;
      }
    }
  }

  const roles = {};
  if (value.roles !== undefined) {
    if (!value.roles || typeof value.roles !== 'object' || Array.isArray(value.roles)) {
      throw Error('DEFAULTS_INVALID_RESPONSE');
    }
    for (const role of ALLOWED_ROLES) {
      const raw = value.roles[role];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const model = typeof raw.model === 'string' && validModelId(raw.model) ? raw.model : null;
      const reasoning = role === 'image' ? null : apiEffortToDsh(raw.reasoning);
      const fallbackRaw = raw.fallback ?? raw.fallback_model;
      const fallback = typeof fallbackRaw === 'string' && validModelId(fallbackRaw) ? fallbackRaw : null;
      if (model || reasoning || fallback) {
        roles[role] = {
          ...(model ? {model} : {}),
          ...(reasoning ? {reasoning} : {}),
          ...(fallback ? {fallback} : {}),
        };
      }
    }
  }

  const updatedAt = typeof value.updated_at === 'string' && value.updated_at.length <= 64
    ? value.updated_at
    : null;
  const canonical = {aliases, roles};
  return {
    schema: 1,
    updated_at: updatedAt,
    aliases,
    roles,
    digest: hash(canonical),
  };
}

export async function readRemoteDefaults(filename) {
  if (!filename) return null;
  try {
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_DEFAULTS_BYTES) throw Error();
    const saved = JSON.parse(await fs.readFile(filename, 'utf8'));
    if (saved?.schema !== 1 || saved.source !== DEFAULTS_URL || !Number.isSafeInteger(saved.fetchedAt) || saved.fetchedAt < 0) {
      throw Error();
    }
    const normalized = normalizeRemoteDefaults({schema: 1, updated_at: saved.updated_at, aliases: saved.aliases, roles: saved.roles});
    if (saved.digest !== normalized.digest) throw Error();
    return {
      schema: 1,
      source: DEFAULTS_URL,
      fetchedAt: saved.fetchedAt,
      updated_at: normalized.updated_at,
      aliases: normalized.aliases,
      roles: normalized.roles,
      digest: normalized.digest,
    };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw Error('DEFAULTS_CACHE_INVALID');
  }
}

export class RemoteDefaults {
  constructor({
    filename = defaultsPath(),
    fetchImpl = globalThis.fetch,
    getKey = async () => undefined,
    now = Date.now,
    timeoutMs = 10000,
    onUpdate = async () => {},
  } = {}) {
    this.filename = filename;
    this.fetchImpl = fetchImpl;
    this.getKey = getKey;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.onUpdate = onUpdate;
    this.snapshot = null;
    this.error = null;
    this.closed = false;
    this.inflight = null;
    this.controller = null;
    this.ready = this.load();
  }
  async load() {
    try {
      this.snapshot = await readRemoteDefaults(this.filename);
    } catch {
      this.error = 'DEFAULTS_CACHE_INVALID';
    }
  }
  status() {
    return {
      source: DEFAULTS_URL,
      ready: !!this.snapshot,
      fetchedAt: this.snapshot?.fetchedAt ?? null,
      updatedAt: this.snapshot?.updated_at ?? null,
      digest: this.snapshot?.digest ?? null,
      error: this.error,
      aliases: structuredClone(this.snapshot?.aliases ?? {}),
      roles: structuredClone(this.snapshot?.roles ?? {}),
    };
  }
  refresh() {
    if (this.closed) return Promise.reject(Error('DEFAULTS_CLOSED'));
    if (this.inflight) return this.inflight;
    const job = this.refreshOnce().finally(() => { if (this.inflight === job) this.inflight = null; });
    this.inflight = job;
    return job;
  }
  async refreshOnce() {
    await this.ready;
    if (this.closed) throw Error('DEFAULTS_CLOSED');
    const controller = this.controller = new AbortController();
    let timer;
    try {
      const operation = (async () => {
        const key = await this.getKey();
        controller.signal.throwIfAborted();
        if (!key) throw Error('DEFAULTS_AUTH_REQUIRED');
        const response = await this.fetchImpl(DEFAULTS_URL, {
          method: 'GET',
          headers: {Accept: 'application/json', Authorization: `Bearer ${key}`},
          redirect: 'error',
          signal: controller.signal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          if (response.status === 401 || response.status === 403) throw Error('DEFAULTS_AUTH_REQUIRED');
          if (response.status === 404 || response.status === 501) throw Error('DEFAULTS_NOT_AVAILABLE');
          throw Error('DEFAULTS_UNAVAILABLE');
        }
        let size = 0;
        const chunks = [];
        try {
          for await (const chunk of response.body) {
            size += chunk.length;
            if (size > MAX_DEFAULTS_BYTES) throw Error('DEFAULTS_INVALID_RESPONSE');
            chunks.push(chunk);
          }
        } catch (err) {
          await response.body?.cancel().catch(() => {});
          throw err;
        }
        const normalized = normalizeRemoteDefaults(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        controller.signal.throwIfAborted();
        return {
          schema: 1,
          source: DEFAULTS_URL,
          fetchedAt: this.now(),
          updated_at: normalized.updated_at,
          aliases: normalized.aliases,
          roles: normalized.roles,
          digest: normalized.digest,
        };
      })();
      const next = await Promise.race([
        operation,
        new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(Error('DEFAULTS_TIMEOUT')); }, this.timeoutMs);
        }),
      ]);
      if (this.closed) throw Error('DEFAULTS_CLOSED');
      if (this.filename) {
        const temporary = `${this.filename}.${randomUUID()}.tmp`;
        try {
          await fs.mkdir(path.dirname(this.filename), {recursive: true});
          await fs.writeFile(temporary, JSON.stringify(next), {mode: 0o600, flag: 'wx'});
          if (this.closed) throw Error('DEFAULTS_CLOSED');
          await fs.rename(temporary, this.filename);
        } catch (error) {
          await fs.rm(temporary, {force: true}).catch(() => {});
          throw Error(error.message === 'DEFAULTS_CLOSED' ? 'DEFAULTS_CLOSED' : 'DEFAULTS_CACHE_WRITE_FAILED');
        }
      }
      this.snapshot = next;
      this.error = null;
      await this.onUpdate();
      return this.status();
    } catch (error) {
      const known = [
        'DEFAULTS_AUTH_REQUIRED', 'DEFAULTS_NOT_AVAILABLE', 'DEFAULTS_UNAVAILABLE',
        'DEFAULTS_INVALID_RESPONSE', 'DEFAULTS_TIMEOUT', 'DEFAULTS_CACHE_WRITE_FAILED', 'DEFAULTS_CLOSED',
      ];
      this.error = known.includes(error.message) ? error.message : 'DEFAULTS_UNAVAILABLE';
      return this.status();
    } finally {
      clearTimeout(timer);
      if (this.controller === controller) this.controller = null;
    }
  }
  async close() {
    this.closed = true;
    this.controller?.abort();
    await this.inflight;
  }
}
