import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import { callRustRpc, isRustRpcAvailable } from '../ghostmetal-account/rust-rpc.mjs';

const canonical = value => {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw Error('WORKSPACE_NOT_SELECTED: Select a workspace folder first.');
  const resolved = fs.realpathSync.native(value);
  if (!fs.statSync(resolved).isDirectory() || resolved === path.parse(resolved).root) throw Error('WORKSPACE_SCOPE_REFUSED');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};
const normalized = value => process.platform === 'win32' ? value.toLowerCase() : value;
const inside = (file, root) => { const relative = path.relative(root, file); return !relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)); };
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');

/** Session cwd is trusted only with native workspace membership or explicit legacy config.
 * Never infer roots from process cwd, home, model arguments or the last active chat.
 * Each workspace owns a separate Library, including its refresh lock and database.
 */
export class SessionLibraries {
  constructor({Library, dataDir, configuredProject = '', configuredLibrary, workspaces = () => [], rustRpc, useRustFastPath = false}) {
    Object.assign(this, {Library, dataDir, configuredProject, configuredLibrary, workspaces, rustRpc, useRustFastPath});
    this.entries = new Map(); this.verified = new Map(); this.closed = false;
  }
  resolve(session) {
    if (this.closed) throw Error('WORKBENCH_CLOSED');
    const cwd = session?.header?.cwd;
    // An explicit configured project remains usable by legacy non-session callers.
    const project = canonical(cwd || this.configuredProject);
    let configured = null;
    try { if (this.configuredProject) configured = canonical(this.configuredProject); } catch { /* A removed legacy project cannot block another selected workspace. */ }
    if (configured === project && this.configuredLibrary?.rootsFor(project).length) return {project, library: this.configuredLibrary};
    const selected = configured === project || this.workspaces().some(workspace => workspace.sessionIds?.includes(session?.id) && canonical(workspace.path) === project);
    if (!selected) throw Error('WORKSPACE_NOT_SELECTED: Select a workspace folder first.');
    const file = path.join(this.dataDir, 'session-libraries', createHash('sha256').update(project).digest('hex') + '.sqlite');
    return {project, file};
  }
  open(scope, create = false) {
    if (scope.library) return scope.library;
    if (this.entries.has(scope.project)) return this.entries.get(scope.project);
    const directory = path.dirname(scope.file);
    if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw Error('WORKSPACE_INDEX_SYMLINK_REFUSED');
    if (!create && !fs.existsSync(scope.file)) return null;
    if (fs.existsSync(scope.file) && fs.lstatSync(scope.file).isSymbolicLink()) throw Error('WORKSPACE_INDEX_SYMLINK_REFUSED');
    const library = new this.Library({databasePath: scope.file, roots: [{project: scope.project, path: scope.project}], cacheDir: path.join(this.dataDir, 'models')});
    // No watchers, semantic downloads or automatic document-audit callback.
    this.entries.set(scope.project, library);
    return library;
  }
  async search(session, args = {}) {
    const scope = this.resolve(session), library = this.open(scope);
    const hasSqliteIndex = Boolean(library && library.status().lastRefresh);
    const rustConfig = args?.rustRpc ?? this.rustRpc;
    const rustEnabled = rustConfig !== false && isRustRpcAvailable(rustConfig);
    if (rustEnabled && (!hasSqliteIndex || this.useRustFastPath || args?.mode === 'rust')) {
      const query = String(args.query ?? '').slice(0, 4000);
      const limit = Math.min(20, Math.max(1, Number(args.limit ?? 8)));
      const rpc = typeof rustConfig === 'object' ? rustConfig : undefined;
      const found = await callRustRpc('/rpc/workspace/search', { root: scope.project, query, maxResults: limit }, { rpc });
      const matches = Array.isArray(found?.matches) ? found.matches : [];
      const results = matches.map((match) => {
        const filePath = match.path || (match.relativePath ? path.join(scope.project, match.relativePath) : '');
        const line = Number.isFinite(match.line) ? match.line : 0;
        const locator = line > 0 ? { type: 'line', line } : { type: 'file' };
        return {
          stale: false,
          extractionFailure: null,
          path: filePath,
          relativePath: match.relativePath ?? (filePath ? path.relative(scope.project, filePath).replaceAll('\\', '/') : ''),
          filename: filePath ? path.basename(filePath) : '',
          line,
          text: match.snippet ?? '',
          snippet: match.snippet ?? '',
          locator,
          citation: line > 0 ? `${filePath} (line ${line})` : filePath,
          score: match.score ?? 0,
          warnings: [],
        };
      });
      return {
        results,
        mode: 'rust-workspace',
        engine: 'rust',
        warnings: [],
        scannedFiles: found?.scannedFiles ?? 0,
        skippedFiles: found?.skippedFiles ?? 0,
        elapsedMs: found?.elapsedMs ?? 0,
        truncated: Boolean(found?.truncated),
      };
    }
    if (!hasSqliteIndex) return {status: 'index_required', project: scope.project, results: [], next: 'Call workspace_index for this selected workspace, then retry workspace_search.'};
    const found = await library.search(String(args.query ?? '').slice(0, 4000), {project: scope.project, limit: Math.min(20, Math.max(1, Number(args.limit ?? 8)))});
    const checked = new Map(), results = [], omitted = [];
    for (const row of found.results) {
      if (!checked.has(row.path)) checked.set(row.path, await this.currentVersion(row, library.rootsFor(scope.project), library.maxFileBytes));
      const reason = row.stale ? 'extraction_failed' : checked.get(row.path);
      if (reason) omitted.push({path: row.path, reason}); else results.push(row);
    }
    return {...found, results, ...(omitted.length ? {status: 'index_stale', omitted, next: 'Call workspace_index to reconcile changed or removed files. Omitted excerpts are not current evidence.'} : {})};
  }
  async currentVersion(row, roots, maxBytes) {
    try {
      const actual = normalized(await fsp.realpath(row.path));
      if (actual !== normalized(row.path) || !roots.some(root => inside(actual, root.path))) return 'scope_changed';
      const before = await fsp.stat(actual, {bigint: true});
      if (!before.isFile() || before.size > BigInt(maxBytes)) return 'file_unavailable';
      const key = stamp(before), cached = this.verified.get(actual);
      let hash = cached?.stamp === key ? cached.hash : null;
      if (!hash) {
        const digest = createHash('sha256');
        for await (const bytes of fs.createReadStream(actual)) digest.update(bytes);
        hash = digest.digest('hex');
      }
      const after = await fsp.stat(actual, {bigint: true});
      if (stamp(after) !== key || normalized(await fsp.realpath(row.path)) !== actual) return 'file_changed_during_check';
      this.verified.set(actual, {stamp: key, hash});
      if (this.verified.size > 2000) this.verified.delete(this.verified.keys().next().value);
      return hash === row.hash ? null : 'content_changed';
    } catch (error) { return error.code === 'ENOENT' ? 'file_removed' : 'file_unavailable'; }
  }
  async refresh(session, args = {}, signal) {
    signal?.throwIfAborted();
    const scope = this.resolve(session), library = this.open(scope, true);
    return library.refresh({project: scope.project, force: args.force === true, embed: false, signal: signal ?? new AbortController().signal});
  }
  status(session) {
    const scope = this.resolve(session), library = this.open(scope);
    return {project: scope.project, projectLabel: path.basename(scope.project), library: library?.status() ?? {roots: [{project: scope.project, path: scope.project}], documents: 0, status: 'index_required', watching: false}};
  }
  async close() { this.closed = true; await Promise.allSettled([...this.entries.values()].map(library => library.close())); this.entries.clear(); this.verified.clear(); }
}
