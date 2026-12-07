import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; } }
export function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.' + randomUUID() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file); }
export function safeError(error) {
  return String(error?.message ?? error)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]+-----/g, '[redacted]')
    .replace(/(?<![A-Za-z0-9_-])gm1_[A-Za-z0-9_-]{10,4092}(?![A-Za-z0-9_-])/g, '[redacted]')
    .replace(/(?:sk|ghp|gho|ghs|github_pat|hf|xox[baprs])[-_][a-zA-Z0-9_-]{10,}/g, '[redacted]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
    .replace(/((?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^/\s:@]+:)[^/\s@]+@/gi, '$1[redacted]@')
    .replace(/Bearer\s+\S+/gi, '[redacted]')
    .slice(0, 800);
}
export class Jobs {
  constructor(file) { this.file = file; this.items = readJson(file, []); for (const item of this.items) if (item.state === 'running') { item.state = 'interrupted'; item.error = 'Host restarted. Run the operation again.'; } }
  start(kind, label, operation) {
    const item = { id: randomUUID(), kind, label, state: 'running', startedAt: new Date().toISOString() };
    this.items.unshift(item); this.items = this.items.slice(0, 80); this.save();
    item.promise = Promise.resolve().then(operation).then(result => { item.result = result; item.state = 'completed'; return result; }, error => { item.error = safeError(error); item.state = 'failed'; return { error: item.error }; }).finally(() => { item.finishedAt = new Date().toISOString(); this.save(); });
    return item;
  }
  save() { writeJson(this.file, this.list()); }
  list() { return this.items.map(({ promise, ...item }) => item); }
  get(id) { return this.list().find(item => item.id === id) ?? null; }
}
