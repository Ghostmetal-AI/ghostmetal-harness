import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { TypertRemoteService, Remote, principalOf } from '@deepseek-ai/dsh-typert-protocol';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { assertPathWithinRoots, isSensitiveFilePath } from '../ghostmetal-assurance/security.mjs';
import { WorkspaceContextStore } from './store.mjs';
import {
  defaultTargetHome,
  detectLegacyHomes,
  importLegacyProfiles,
  importPreviewSessions,
  scanLegacyProfiles,
  scanPreviewProfile,
} from './preview-import.mjs';

export const name = 'ghostmetal-workspace-context';
export const inject = ['tools'];

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.next', 'dist', 'build', '.cache', '.build']);
const WRITE_TOOLS = new Set(['write', 'edit', 'str_replace_editor', 'apply_patch', 'delete_file']);
const MAX_READ_BYTES = 256 * 1024;
const MAX_READ_LINES = 500;
const initializers = [];

export class WorkspaceContextRpc extends TypertRemoteService {
  constructor(ctx, store, defaultWorkspace, targetHome = null) {
    super(ctx, 'gmWorkspaceContext');
    for (const fn of initializers) fn.call(this);
    this.store = store;
    this.defaultWorkspace = defaultWorkspace || '';
    this.targetHome = targetHome || null;
  }
  requireOwner() {
    if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED');
  }
  resolveWorkspace(args) {
    const ws = String(args?.workspace ?? '').trim() || this.defaultWorkspace;
    return ws;
  }
  async status(args) {
    this.requireOwner();
    const ws = this.resolveWorkspace(args);
    const lib = this.store.listPrompts();
    return {
      defaultWorkspace: this.defaultWorkspace,
      current: this.store.get(ws),
      workspaces: this.store.list(),
      prompts: lib.prompts,
      defaultPromptId: lib.defaultPromptId,
    };
  }
  async configure(args) {
    this.requireOwner();
    const ws = this.resolveWorkspace(args);
    const updated = this.store.update(ws, args ?? {});
    const lib = this.store.listPrompts();
    return {
      defaultWorkspace: this.defaultWorkspace,
      current: updated,
      workspaces: this.store.list(),
      prompts: lib.prompts,
      defaultPromptId: lib.defaultPromptId,
    };
  }
  async listPrompts() {
    this.requireOwner();
    return this.store.listPrompts();
  }
  async savePrompt(args) {
    this.requireOwner();
    return this.store.savePrompt(args ?? {});
  }
  async deletePrompt(args) {
    this.requireOwner();
    return this.store.deletePrompt(args?.id);
  }
  async setDefaultPrompt(args) {
    this.requireOwner();
    return this.store.setDefaultPrompt(args?.id ?? null);
  }
  async previewImportStatus(args) {
    this.requireOwner();
    const sourceHome = typeof args?.sourceHome === 'string' && args.sourceHome.trim() ? args.sourceHome.trim() : undefined;
    const targetHome = this.targetHome || defaultTargetHome();
    let scan = await scanPreviewProfile({ sourceHome, targetHome });
    if (!scan.detected && !sourceHome) {
      const legacy = await detectLegacyHomes({ targetHome });
      if (legacy[0]) scan = await scanPreviewProfile({ sourceHome: legacy[0].path, targetHome });
    }
    return {
      detected: scan.detected,
      sourceHome: scan.sourceHome,
      targetHome: scan.targetHome,
      totalSessions: scan.totalSessions,
      topLevelSessions: scan.topLevelSessions,
      subagentSessions: scan.subagentSessions,
      alreadyImported: scan.alreadyImported,
      pendingSessions: scan.pendingSessions,
      pendingTopLevelSessions: scan.pendingTopLevelSessions,
      totalAttachments: scan.totalAttachments,
      pendingAttachments: scan.pendingAttachments,
      workspaces: scan.workspaces,
    };
  }
  async importPreviewSessions(args) {
    this.requireOwner();
    let sourceHome = typeof args?.sourceHome === 'string' && args.sourceHome.trim() ? args.sourceHome.trim() : undefined;
    const targetHome = this.targetHome || defaultTargetHome();
    const workspaceRegistry = this.ctx.root?.get?.('workspaceRegistry') ?? this.ctx.get?.('workspaceRegistry') ?? null;
    if (!sourceHome) {
      const previewScan = await scanPreviewProfile({ targetHome });
      if (!previewScan.detected) {
        const legacy = await detectLegacyHomes({ targetHome });
        if (legacy[0]) sourceHome = legacy[0].path;
      }
    }
    return importPreviewSessions({ sourceHome, targetHome, workspaceRegistry });
  }
  async legacyImportStatus(args) {
    this.requireOwner();
    const sourceHome = typeof args?.sourceHome === 'string' && args.sourceHome.trim() ? args.sourceHome.trim() : undefined;
    const targetHome = this.targetHome || defaultTargetHome();
    return scanLegacyProfiles({
      ...(sourceHome ? { sources: [sourceHome] } : {}),
      targetHome,
    });
  }
  async importLegacySessions(args) {
    this.requireOwner();
    const sourceHome = typeof args?.sourceHome === 'string' && args.sourceHome.trim() ? args.sourceHome.trim() : undefined;
    const targetHome = this.targetHome || defaultTargetHome();
    const workspaceRegistry = this.ctx.root?.get?.('workspaceRegistry') ?? this.ctx.get?.('workspaceRegistry') ?? null;
    return importLegacyProfiles({
      ...(sourceHome ? { sources: [sourceHome] } : {}),
      targetHome,
      workspaceRegistry,
    });
  }
}

for (const method of ['status', 'configure', 'listPrompts', 'savePrompt', 'deletePrompt', 'setDefaultPrompt', 'previewImportStatus', 'importPreviewSessions', 'legacyImportStatus', 'importLegacySessions']) {
  Remote(WorkspaceContextRpc.prototype[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer: fn => initializers.push(fn),
  });
}

function getWorkspaceFolders(store, session, fallbackWorkspace) {
  const cwd = session?.header?.cwd || fallbackWorkspace || '';
  return store.get(cwd);
}

function readOnlyFoldersFor(ws) {
  const active = String(ws.activeWriteAlias || '').toLowerCase();
  const list = ws.referenceFolders.filter(f => f.alias.toLowerCase() !== active);
  if (active && ws.workspace) {
    list.unshift({ alias: 'primary', path: ws.workspace });
  }
  return list;
}

function isInsideDir(target, root) {
  const t = process.platform === 'win32' ? path.resolve(target).toLowerCase() : path.resolve(target);
  const r = process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root);
  return t === r || t.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

function resolveRefFolder(folders, alias) {
  const wanted = String(alias ?? '').trim().toLowerCase();
  const match = folders.find(f => f.alias.toLowerCase() === wanted);
  if (!match) {
    const names = folders.map(f => f.alias).join(', ') || '(none)';
    throw new Error(`Unknown reference folder alias "${alias}". Attached read-only folders: ${names}`);
  }
  return match;
}

export function listReferenceDir(folder, subpath = '', maxEntries = 200) {
  const limit = Math.max(1, Math.min(500, Number(maxEntries) || 200));
  const target = subpath ? path.resolve(folder.path, subpath) : folder.path;
  const rel = path.relative(folder.path, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw Object.assign(new Error('Subpath escapes the reference folder.'), { code: 'path_outside_workspace' });
  }
  const lst = fs.lstatSync(target);
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    throw new Error('Target path must be a non-symlink directory.');
  }
  const entries = [];
  for (const dirent of fs.readdirSync(target, { withFileTypes: true })) {
    if (entries.length >= limit) break;
    if (dirent.isSymbolicLink()) continue;
    if (dirent.isDirectory() && SKIP_DIRS.has(dirent.name)) continue;
    const full = path.join(target, dirent.name);
    if (isSensitiveFilePath(full)) continue;
    const relEntry = path.relative(folder.path, full).replaceAll('\\', '/');
    entries.push({ name: dirent.name, path: relEntry, type: dirent.isDirectory() ? 'dir' : 'file' });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  return { alias: folder.alias, readOnly: true, subpath: rel.replaceAll('\\', '/') || '.', entries, truncated: entries.length >= limit };
}

export function readReferenceFile(folder, relPath, { startLine = 1, endLine } = {}) {
  if (typeof relPath !== 'string' || !relPath.trim()) throw new Error('File path is required.');
  const candidate = path.isAbsolute(relPath) ? relPath : path.resolve(folder.path, relPath);
  const real = assertPathWithinRoots(candidate, [folder.path], { allowSymlinks: false, denySensitiveFiles: true });
  const stat = fs.statSync(real);
  const readLen = Math.min(stat.size, MAX_READ_BYTES);
  const fd = fs.openSync(real, 'r');
  let raw;
  try {
    const buf = Buffer.alloc(readLen);
    const bytesRead = fs.readSync(fd, buf, 0, readLen, 0);
    raw = buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
  if (raw.includes(0)) throw new Error('Binary files cannot be read as text via ref_folder_read.');
  const lines = raw.toString('utf8').split(/\r?\n/);
  const s = Math.max(1, Number(startLine) || 1);
  const e = Math.min(lines.length, Math.max(s, Number(endLine) || (s + MAX_READ_LINES - 1)));
  const slice = lines.slice(s - 1, Math.min(e, s - 1 + MAX_READ_LINES));
  return {
    alias: folder.alias,
    readOnly: true,
    path: path.relative(folder.path, real).replaceAll('\\', '/'),
    startLine: s,
    endLine: s + slice.length - 1,
    totalLines: lines.length,
    truncatedByBytes: stat.size > MAX_READ_BYTES,
    content: slice.map((line, idx) => `${s + idx}: ${line}`).join('\n'),
  };
}

export function searchReferenceFolders(folders, query, { alias, maxResults = 40 } = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) throw new Error('Search query is required.');
  const limit = Math.max(1, Math.min(100, Number(maxResults) || 40));
  const targets = alias ? [resolveRefFolder(folders, alias)] : folders;
  const matches = [];
  let scannedFiles = 0;
  const MAX_FILES = 1500;

  function walk(folder, dir) {
    if (matches.length >= limit || scannedFiles >= MAX_FILES) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (matches.length >= limit || scannedFiles >= MAX_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !isSensitiveFilePath(path.join(full, 'probe'))) walk(folder, full);
        continue;
      }
      if (!entry.isFile() || isSensitiveFilePath(full)) continue;
      scannedFiles++;
      const rel = path.relative(folder.path, full).replaceAll('\\', '/');
      if (rel.toLowerCase().includes(needle)) {
        matches.push({ alias: folder.alias, path: rel, matchType: 'filename' });
        if (matches.length >= limit) return;
      }
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.size === 0 || stat.size > 128 * 1024) continue;
      let buf;
      try { buf = fs.readFileSync(full); } catch { continue; }
      if (buf.includes(0)) continue;
      const lines = buf.toString('utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({ alias: folder.alias, path: rel, line: i + 1, matchType: 'content', snippet: lines[i].trim().slice(0, 220) });
          if (matches.length >= limit) return;
        }
      }
    }
  }

  for (const folder of targets) walk(folder, folder.path);
  return { query, readOnly: true, scannedFiles, matches, truncated: matches.length >= limit || scannedFiles >= MAX_FILES };
}

const textOutput = {
  schema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } },
  render: (_args, value) => [{ type: 'text', text: value.text }],
};

export function apply(ctx, config = {}) {
  const store = new WorkspaceContextStore(config.storePath);
  const defaultWorkspace = config.projectPath || '';
  const injectedTurns = new WeakMap();
  const activeWriteContext = new AsyncLocalStorage();

  if (typeof ctx.inject === 'function') {
    ctx.inject(['typert'], ui => { new WorkspaceContextRpc(ui, store, defaultWorkspace, config.targetHome || null); });
    ctx.inject(['sandboxPolicy'], policyCtx => {
      const originalResolve = policyCtx.sandboxPolicy.resolve;
      const wrappedResolve = function(request = {}) {
        const policy = originalResolve.call(this, request);
        const overrideRoot = activeWriteContext.getStore();
        if (!overrideRoot) return policy;
        // Preserve read-only mode if already enforced; only redirect the single active writable root.
        return { ...policy, workspaceRoot: overrideRoot, additionalWritableRoots: [] };
      };
      policyCtx.sandboxPolicy.resolve = wrappedResolve;
      policyCtx.effect?.(() => () => {
        if (policyCtx.sandboxPolicy.resolve === wrappedResolve) policyCtx.sandboxPolicy.resolve = originalResolve;
      }, 'ghostmetal-workspace-context:sandbox');
    });
  }

  const guardOff = typeof ctx.tools.guard === 'function'
    ? ctx.tools.guard(exec => {
        if (!WRITE_TOOLS.has(exec.name)) return;
        const ws = getWorkspaceFolders(store, exec?.agent?.session, defaultWorkspace);
        if (!ws.activeWriteAlias || !ws.activeWritePath) return;
        const rawTarget = exec.arguments?.file_path ?? exec.arguments?.path;
        if (typeof rawTarget !== 'string' || !rawTarget.trim()) return;
        const resolved = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(ws.activeWritePath, rawTarget);
        if (!isInsideDir(resolved, ws.activeWritePath)) {
          return `WRITE_ROOT_MISMATCH: активная папка для записи сейчас [${ws.activeWriteAlias}] (${ws.activeWritePath}). Запись вне неё запрещена; переключите активную папку в настройках проекта.`;
        }
      })
    : () => {};

  const aroundOff = ctx.on('tools/execute', (exec, next) => {
    const ws = getWorkspaceFolders(store, exec?.agent?.session, defaultWorkspace);
    const overrideRoot = ws.activeWriteAlias && ws.activeWritePath ? ws.activeWritePath : null;
    return activeWriteContext.run(overrideRoot, next);
  });

  ctx.tools.register({
    name: 'ref_folder_list',
    description: 'List attached READ-ONLY reference folders for the current workspace, or browse a directory inside one by alias. Reference folders cannot be modified.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        alias: { type: 'string', description: 'Optional alias of an attached reference folder to browse.' },
        subpath: { type: 'string', description: 'Optional relative subdirectory inside the reference folder.' },
        maxEntries: { type: 'integer', minimum: 1, maximum: 500 },
      },
    },
    output: textOutput,
    timeoutMs: 15000,
    async execute(args, exec) {
      const ws = getWorkspaceFolders(store, exec?.agent?.session, defaultWorkspace);
      const roFolders = readOnlyFoldersFor(ws);
      if (!args?.alias) {
        return {
          text: JSON.stringify({
            readOnly: true,
            activeWriteFolder: { alias: ws.activeWriteAlias || 'primary', path: ws.activeWritePath },
            folders: roFolders.map(f => ({ alias: f.alias, path: f.path })),
          }),
        };
      }
      const folder = resolveRefFolder(roFolders, args.alias);
      return { text: JSON.stringify(listReferenceDir(folder, args.subpath, args.maxEntries)) };
    },
  });

  ctx.tools.register({
    name: 'ref_folder_read',
    description: 'Read a text file from an attached READ-ONLY reference folder by alias and relative path. Sensitive credential files and symlinks are blocked.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['alias', 'path'],
      properties: {
        alias: { type: 'string' },
        path: { type: 'string' },
        startLine: { type: 'integer', minimum: 1 },
        endLine: { type: 'integer', minimum: 1 },
      },
    },
    output: textOutput,
    timeoutMs: 15000,
    async execute(args, exec) {
      const ws = getWorkspaceFolders(store, exec?.agent?.session, defaultWorkspace);
      const folder = resolveRefFolder(readOnlyFoldersFor(ws), args.alias);
      return { text: JSON.stringify(readReferenceFile(folder, args.path, { startLine: args.startLine, endLine: args.endLine })) };
    },
  });

  ctx.tools.register({
    name: 'ref_folder_search',
    description: 'Search filenames and text content across attached READ-ONLY reference folders for comparing forks or related projects.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string' },
        alias: { type: 'string' },
        maxResults: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    output: textOutput,
    timeoutMs: 30000,
    async execute(args, exec) {
      const ws = getWorkspaceFolders(store, exec?.agent?.session, defaultWorkspace);
      const roFolders = readOnlyFoldersFor(ws);
      if (!roFolders.length) {
        return { text: JSON.stringify({ readOnly: true, matches: [], message: 'No reference folders attached to this workspace.' }) };
      }
      return { text: JSON.stringify(searchReferenceFolders(roFolders, args.query, { alias: args.alias, maxResults: args.maxResults })) };
    },
  });

  const off = ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    if (decision?.kind !== 'enter' || !decision.messages?.length) return decision;
    const session = payload.agent?.session;
    if (!session || injectedTurns.get(session) === payload.turn) return decision;
    const ws = getWorkspaceFolders(store, session, defaultWorkspace);
    const roFolders = readOnlyFoldersFor(ws);
    const parts = [];
    const promptText = String(ws.effectivePrompt || ws.customPrompt || '').trim();
    if (promptText) {
      parts.push(`Project-specific instructions for this workspace:\n${promptText}`);
    }
    if (ws.activeWriteAlias && ws.activeWritePath) {
      parts.push(`Active writable project folder (WRITE): [${ws.activeWriteAlias}] ${ws.activeWritePath}\nAll file edits must stay inside this single active writable folder.`);
    }
    if (roFolders.length) {
      const list = roFolders.map(f => `- [${f.alias}] (READ-ONLY)`).join('\n');
      parts.push(`Attached READ-ONLY reference folders for comparison (never modify these folders; use ref_folder_list, ref_folder_read, ref_folder_search):\n${list}`);
    }
    if (!parts.length) return decision;
    injectedTurns.set(session, payload.turn);
    const msg = createUserMessage({
      source: { kind: name, form: 'workspace-context' },
      content: [{ type: 'text', text: parts.join('\n\n') }],
    });
    return { ...decision, messages: [msg, ...decision.messages] };
  });

  ctx.effect?.(() => () => { off(); guardOff(); aroundOff(); }, 'ghostmetal-workspace-context:dispose');
  return { store };
}
