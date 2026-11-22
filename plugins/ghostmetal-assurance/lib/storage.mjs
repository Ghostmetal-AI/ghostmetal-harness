import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export class AssuranceError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'AssuranceError'; this.code = code; this.details = details; }
}
export const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
export function requireString(value, name, max = 8192) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new AssuranceError('INVALID_INPUT', `${name} must be a nonempty string of at most ${max} characters`);
  return value.trim();
}
export function requireHash(value, name = 'hash', nullable = false) {
  if (nullable && value === null) return value;
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new AssuranceError('INVALID_INPUT', `${name} must be a SHA-256 hex digest`);
  return value;
}
export async function fileHash(filename) {
  try { return sha256(await fs.readFile(filename)); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export async function atomicWrite(filename, bytes) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  const temp = path.join(path.dirname(filename), `.${path.basename(filename)}.${crypto.randomUUID()}.tmp`);
  const handle = await fs.open(temp, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  try { await fs.rename(temp, filename); } catch (error) { await fs.unlink(temp).catch(() => {}); throw error; }
}
export async function managedPath(root, relative, { allowMissing = true } = {}) {
  requireString(relative, 'relative path', 1024);
  if (path.isAbsolute(relative) || relative.split(/[\\/]+/).some(p => p === '..' || p === '.' || !p)) throw new AssuranceError('PATH_ESCAPE', 'Only a clean relative path is accepted');
  const base = await fs.realpath(root);
  const full = path.resolve(base, relative);
  const rel = path.relative(base, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new AssuranceError('PATH_ESCAPE', 'Path escapes the configured root');
  let cursor = base;
  for (const part of rel.split(path.sep)) {
    cursor = path.join(cursor, part);
    try { if ((await fs.lstat(cursor)).isSymbolicLink()) throw new AssuranceError('PATH_ESCAPE', 'Symlinks/junctions inside the managed root are not accepted'); }
    catch (error) { if (error.code === 'ENOENT' && allowMissing) break; throw error; }
  }
  return full;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Append-only immutable event files are canonical. INDEX.md is only a projection.
export class Journal {
  constructor(root, { lockTimeoutMs = 3000, binding = null } = {}) {
    this.root = path.resolve(root); this.eventsDir = path.join(this.root, 'events');
    this.lockDir = path.join(this.root, '.writer-lock'); this.lockTimeoutMs = lockTimeoutMs; this.binding = binding;
  }
  async init() {
    await fs.mkdir(this.eventsDir, { recursive: true });
    if (this.binding) {
      const filename = path.join(this.root, 'binding.json');
      const expected = { schemaVersion: 1, ...this.binding };
      try {
        const actual = JSON.parse(await fs.readFile(filename, 'utf8'));
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new AssuranceError('STORE_BINDING_MISMATCH', 'Store belongs to another kind/root configuration');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const temp = `${filename}.${crypto.randomUUID()}.tmp`;
        const handle = await fs.open(temp, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify(expected)); await handle.sync(); } finally { await handle.close(); }
        try { await fs.link(temp, filename); } catch (linkError) { if (linkError.code !== 'EEXIST') throw linkError; }
        finally { await fs.unlink(temp).catch(() => {}); }
        const actual = JSON.parse(await fs.readFile(filename, 'utf8'));
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new AssuranceError('STORE_BINDING_MISMATCH', 'Store belongs to another kind/root configuration');
      }
    }
  }
  async withLock(fn) {
    await this.init();
    const started = Date.now(); const token = crypto.randomUUID();
    for (;;) {
      try {
        await fs.mkdir(this.lockDir);
        await atomicWrite(path.join(this.lockDir, 'owner.json'), JSON.stringify({ token, pid: process.pid, host: os.hostname(), createdAt: new Date().toISOString() }));
        break;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (Date.now() - started >= this.lockTimeoutMs) throw new AssuranceError('LOCK_BUSY', 'A writer owns this store; no automatic lock stealing', { lockDir: this.lockDir });
        await sleep(20);
      }
    }
    try { return await fn(); }
    finally {
      const owner = JSON.parse(await fs.readFile(path.join(this.lockDir, 'owner.json'), 'utf8'));
      if (owner.token !== token) throw new AssuranceError('LOCK_OWNER_CHANGED', 'Refusing to remove another writer lock');
      await fs.unlink(path.join(this.lockDir, 'owner.json')); await fs.rmdir(this.lockDir);
    }
  }
  async read() {
    await this.init();
    const names = (await fs.readdir(this.eventsDir)).filter(n => /^\d{10}\.json$/.test(n)).sort();
    const result = []; let previous = null;
    for (const name of names) {
      let event; try { event = JSON.parse(await fs.readFile(path.join(this.eventsDir, name), 'utf8')); }
      catch { throw new AssuranceError('JOURNAL_CORRUPT', `Invalid event ${name}`); }
      const { hash, ...body } = event;
      if (event.sequence !== result.length + 1 || event.previousHash !== previous || sha256(JSON.stringify(body)) !== hash) throw new AssuranceError('JOURNAL_CORRUPT', `Hash/sequence mismatch in ${name}`);
      result.push(event); previous = hash;
    }
    return result;
  }
  async append(type, payload) {
    const events = await this.read();
    const body = { schemaVersion: 1, sequence: events.length + 1, eventId: crypto.randomUUID(), at: new Date().toISOString(), type, payload, previousHash: events.at(-1)?.hash ?? null };
    const event = { ...body, hash: sha256(JSON.stringify(body)) };
    const filename = path.join(this.eventsDir, `${String(body.sequence).padStart(10, '0')}.json`);
    const temp = `${filename}.${crypto.randomUUID()}.tmp`;
    const handle = await fs.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(event, null, 2)); await handle.sync(); } finally { await handle.close(); }
    // Hard-link creation is atomic and fails instead of replacing an existing event.
    try { await fs.link(temp, filename); } finally { await fs.unlink(temp).catch(() => {}); }
    return event;
  }
  async recoverDeadLock({ minimumAgeMs = 60000, reason } = {}) {
    requireString(reason, 'recovery reason');
    let owner;
    try { owner = JSON.parse(await fs.readFile(path.join(this.lockDir, 'owner.json'), 'utf8')); }
    catch (error) { throw new AssuranceError('LOCK_RECOVERY_REFUSED', 'No readable lock owner; inspect manually', { cause: error.code }); }
    if (owner.host !== os.hostname() || !Number.isInteger(owner.pid) || Date.now() - Date.parse(owner.createdAt) < minimumAgeMs) throw new AssuranceError('LOCK_RECOVERY_REFUSED', 'Lock ownership/age cannot be safely established');
    try { process.kill(owner.pid, 0); throw new AssuranceError('LOCK_RECOVERY_REFUSED', 'Owner process is still alive'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    const quarantine = path.join(this.root, `recovered-lock-${crypto.randomUUID()}`);
    await fs.rename(this.lockDir, quarantine);
    return await this.withLock(async () => {
      const event = await this.append('lock_recovered', { reason, previousOwner: owner, quarantine });
      return { eventId: event.eventId, quarantine };
    });
  }
}
