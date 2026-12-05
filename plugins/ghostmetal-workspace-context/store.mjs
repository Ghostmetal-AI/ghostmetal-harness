import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isSensitiveFilePath } from '../ghostmetal-assurance/security.mjs';

const MAX_PROMPT_CHARS = 16000;
const MAX_REF_FOLDERS = 12;

export function normalizeWorkspaceKey(workspacePath) {
  const raw = String(workspacePath ?? '').trim();
  if (!raw || !path.isAbsolute(raw)) {
    throw Object.assign(new Error('Workspace path must be an absolute path.'), { code: 'INVALID_WORKSPACE_PATH' });
  }
  const resolved = path.resolve(raw).replace(/[\\/]+$/, '') || path.parse(raw).root;
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isDisallowedReferenceDir(resolved) {
  const parsed = path.parse(resolved);
  const norm = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const rootNorm = process.platform === 'win32' ? parsed.root.toLowerCase() : parsed.root;
  if (norm === rootNorm || norm + path.sep === rootNorm) return true;
  const home = os.homedir();
  if (home) {
    const homeNorm = process.platform === 'win32' ? path.resolve(home).toLowerCase() : path.resolve(home);
    if (norm === homeNorm) return true;
  }
  if (isSensitiveFilePath(path.join(resolved, 'probe.txt'))) return true;
  return false;
}

export function validateReferenceFolder(entry) {
  if (!entry || typeof entry !== 'object') {
    throw Object.assign(new Error('Invalid reference folder entry.'), { code: 'INVALID_REF_FOLDER' });
  }
  const rawPath = String(entry.path ?? '').trim();
  if (!rawPath || !path.isAbsolute(rawPath)) {
    throw Object.assign(new Error('Reference folder path must be an absolute path.'), { code: 'INVALID_REF_FOLDER_PATH' });
  }
  const resolved = path.resolve(rawPath);
  if (isDisallowedReferenceDir(resolved)) {
    throw Object.assign(new Error('Root, home, or sensitive credential directories cannot be attached as reference folders.'), { code: 'DISALLOWED_REF_FOLDER' });
  }
  let lst;
  try { lst = fs.lstatSync(resolved); }
  catch { throw Object.assign(new Error('Reference folder does not exist.'), { code: 'REF_FOLDER_MISSING' }); }
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    throw Object.assign(new Error('Reference folder must be an existing non-symlink directory.'), { code: 'REF_FOLDER_NOT_DIRECTORY' });
  }
  const real = fs.realpathSync.native(resolved);
  if (isDisallowedReferenceDir(real)) {
    throw Object.assign(new Error('Resolved reference folder points to a disallowed directory.'), { code: 'DISALLOWED_REF_FOLDER' });
  }
  const rawAlias = String(entry.alias ?? '').trim() || path.basename(real) || 'ref';
  const alias = rawAlias.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ref';
  return { alias, path: real };
}

export class WorkspaceContextStore {
  constructor(filename) {
    this.filename = filename ? path.resolve(filename) : null;
    this.projects = this.#load();
  }
  #load() {
    const map = new Map();
    if (!this.filename) return map;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
      for (const [key, value] of Object.entries(parsed?.projects ?? {})) {
        if (typeof key !== 'string' || !value || typeof value !== 'object') continue;
        map.set(key, {
          workspace: String(value.workspace ?? key),
          customPrompt: String(value.customPrompt ?? '').slice(0, MAX_PROMPT_CHARS),
          referenceFolders: Array.isArray(value.referenceFolders)
            ? value.referenceFolders.filter(f => f && typeof f.path === 'string' && typeof f.alias === 'string').slice(0, MAX_REF_FOLDERS)
            : [],
          activeWriteAlias: typeof value.activeWriteAlias === 'string' ? value.activeWriteAlias : '',
          updatedAt: value.updatedAt ?? null,
        });
      }
    } catch {}
    return map;
  }
  #save() {
    if (!this.filename) return;
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    const tmp = `${this.filename}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, projects: Object.fromEntries(this.projects) }, null, 2) + '\n', { mode: 0o600 });
    try { fs.renameSync(tmp, this.filename); }
    catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
  }
  get(workspacePath) {
    if (!workspacePath || !path.isAbsolute(String(workspacePath))) {
      return { workspace: '', customPrompt: '', referenceFolders: [], activeWriteAlias: '', activeWritePath: '', updatedAt: null };
    }
    const key = normalizeWorkspaceKey(workspacePath);
    const existing = this.projects.get(key);
    if (!existing) {
      const resolved = path.resolve(workspacePath);
      return { workspace: resolved, customPrompt: '', referenceFolders: [], activeWriteAlias: '', activeWritePath: resolved, updatedAt: null };
    }
    const folders = existing.referenceFolders.map(f => ({ ...f }));
    const activeMatch = existing.activeWriteAlias
      ? folders.find(f => f.alias.toLowerCase() === existing.activeWriteAlias.toLowerCase())
      : null;
    return {
      workspace: existing.workspace,
      customPrompt: existing.customPrompt,
      referenceFolders: folders,
      activeWriteAlias: activeMatch ? activeMatch.alias : '',
      activeWritePath: activeMatch ? activeMatch.path : existing.workspace,
      updatedAt: existing.updatedAt,
    };
  }
  list() {
    return [...this.projects.values()].map(item => ({
      workspace: item.workspace,
      hasCustomPrompt: item.customPrompt.trim().length > 0,
      referenceFolderCount: item.referenceFolders.length,
      activeWriteAlias: item.activeWriteAlias || '',
      updatedAt: item.updatedAt,
    }));
  }
  update(workspacePath, patch = {}) {
    const key = normalizeWorkspaceKey(workspacePath);
    const prev = this.get(workspacePath);
    const customPrompt = patch.customPrompt !== undefined
      ? String(patch.customPrompt).slice(0, MAX_PROMPT_CHARS)
      : prev.customPrompt;

    let referenceFolders = prev.referenceFolders;
    if (patch.referenceFolders !== undefined) {
      if (!Array.isArray(patch.referenceFolders)) {
        throw Object.assign(new Error('referenceFolders must be an array.'), { code: 'INVALID_REF_FOLDERS' });
      }
      if (patch.referenceFolders.length > MAX_REF_FOLDERS) {
        throw Object.assign(new Error(`At most ${MAX_REF_FOLDERS} reference folders can be attached per workspace.`), { code: 'TOO_MANY_REF_FOLDERS' });
      }
      const seenPaths = new Set();
      const usedAliases = new Set();
      referenceFolders = [];
      for (const raw of patch.referenceFolders) {
        const validated = validateReferenceFolder(raw);
        const normPath = process.platform === 'win32' ? validated.path.toLowerCase() : validated.path;
        if (seenPaths.has(normPath)) continue;
        seenPaths.add(normPath);
        let alias = validated.alias;
        let suffix = 2;
        while (usedAliases.has(alias.toLowerCase())) {
          alias = `${validated.alias}-${suffix++}`;
        }
        usedAliases.add(alias.toLowerCase());
        referenceFolders.push({ alias, path: validated.path });
      }
    }

    let activeWriteAlias = patch.activeWriteAlias !== undefined
      ? String(patch.activeWriteAlias ?? '').trim()
      : prev.activeWriteAlias;
    if (activeWriteAlias) {
      const matched = referenceFolders.find(f => f.alias.toLowerCase() === activeWriteAlias.toLowerCase());
      if (!matched) {
        if (patch.activeWriteAlias !== undefined) {
          throw Object.assign(new Error(`Unknown activeWriteAlias "${activeWriteAlias}".`), { code: 'INVALID_ACTIVE_WRITE_ALIAS' });
        }
        activeWriteAlias = '';
      } else {
        activeWriteAlias = matched.alias;
      }
    }

    const record = {
      workspace: path.resolve(workspacePath),
      customPrompt,
      referenceFolders,
      activeWriteAlias,
      updatedAt: new Date().toISOString(),
    };
    if (!record.customPrompt.trim() && record.referenceFolders.length === 0) {
      this.projects.delete(key);
    } else {
      this.projects.set(key, record);
    }
    this.#save();
    return this.get(workspacePath);
  }
}
