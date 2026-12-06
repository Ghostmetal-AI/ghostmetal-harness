import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isSensitiveFilePath } from '../ghostmetal-assurance/security.mjs';

const MAX_PROMPT_CHARS = 16000;
const MAX_PROMPT_NAME_CHARS = 80;
const MAX_PROMPTS = 50;
const MAX_REF_FOLDERS = 12;
const PROMPT_MODES = new Set(['default', 'none', 'preset', 'custom']);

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
    this.prompts = new Map();
    this.defaultPromptId = null;
    this.projects = this.#load();
  }
  #load() {
    const map = new Map();
    if (!this.filename) return map;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filename, 'utf8'));
      if (Array.isArray(parsed?.prompts)) {
        for (const item of parsed.prompts.slice(0, MAX_PROMPTS)) {
          if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
          const name = String(item.name ?? '').trim().slice(0, MAX_PROMPT_NAME_CHARS);
          const content = String(item.content ?? '').slice(0, MAX_PROMPT_CHARS);
          if (!name) continue;
          this.prompts.set(item.id, {
            id: item.id,
            name,
            content,
            updatedAt: item.updatedAt ?? null,
          });
        }
      }
      if (typeof parsed?.defaultPromptId === 'string' && this.prompts.has(parsed.defaultPromptId)) {
        this.defaultPromptId = parsed.defaultPromptId;
      }
      for (const [key, value] of Object.entries(parsed?.projects ?? {})) {
        if (typeof key !== 'string' || !value || typeof value !== 'object') continue;
        const customPrompt = String(value.customPrompt ?? '').slice(0, MAX_PROMPT_CHARS);
        let promptMode = PROMPT_MODES.has(value.promptMode)
          ? value.promptMode
          : (customPrompt.trim() ? 'custom' : 'default');
        let promptId = typeof value.promptId === 'string' ? value.promptId : '';
        if (promptMode === 'preset' && !this.prompts.has(promptId)) {
          promptMode = 'default';
          promptId = '';
        }
        map.set(key, {
          workspace: String(value.workspace ?? key),
          promptMode,
          promptId: promptMode === 'preset' ? promptId : '',
          customPrompt: promptMode === 'custom' ? customPrompt : '',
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
    const payload = {
      version: 2,
      defaultPromptId: this.defaultPromptId,
      prompts: [...this.prompts.values()],
      projects: Object.fromEntries(this.projects),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
    try { fs.renameSync(tmp, this.filename); }
    catch (err) { try { fs.unlinkSync(tmp); } catch {} throw err; }
  }
  #resolvePrompt(promptMode, promptId, customPrompt) {
    if (promptMode === 'none') return { effectivePrompt: '', effectivePromptName: '' };
    if (promptMode === 'custom') return { effectivePrompt: customPrompt || '', effectivePromptName: '' };
    if (promptMode === 'preset' && promptId && this.prompts.has(promptId)) {
      const p = this.prompts.get(promptId);
      return { effectivePrompt: p.content, effectivePromptName: p.name };
    }
    if (this.defaultPromptId && this.prompts.has(this.defaultPromptId)) {
      const p = this.prompts.get(this.defaultPromptId);
      return { effectivePrompt: p.content, effectivePromptName: p.name };
    }
    return { effectivePrompt: '', effectivePromptName: '' };
  }
  listPrompts() {
    return {
      prompts: [...this.prompts.values()].map(p => ({ ...p })),
      defaultPromptId: this.defaultPromptId,
    };
  }
  savePrompt(input = {}) {
    const rawName = String(input?.name ?? '').trim().slice(0, MAX_PROMPT_NAME_CHARS);
    const content = String(input?.content ?? '').slice(0, MAX_PROMPT_CHARS);
    if (!rawName) {
      throw Object.assign(new Error('Prompt name is required.'), { code: 'PROMPT_NAME_REQUIRED' });
    }
    if (!content.trim()) {
      throw Object.assign(new Error('Prompt content is required.'), { code: 'PROMPT_CONTENT_REQUIRED' });
    }
    const existingId = typeof input?.id === 'string' && input.id.trim() && this.prompts.has(input.id.trim())
      ? input.id.trim()
      : null;
    if (!existingId && this.prompts.size >= MAX_PROMPTS) {
      throw Object.assign(new Error(`At most ${MAX_PROMPTS} system prompts can be saved.`), { code: 'TOO_MANY_PROMPTS' });
    }
    const id = existingId || randomUUID();
    const record = {
      id,
      name: rawName,
      content,
      updatedAt: new Date().toISOString(),
    };
    this.prompts.set(id, record);
    if (input?.setAsDefault === true) {
      this.defaultPromptId = id;
    } else if (input?.setAsDefault === false && this.defaultPromptId === id) {
      this.defaultPromptId = null;
    }
    this.#save();
    return { prompt: { ...record }, ...this.listPrompts() };
  }
  deletePrompt(id) {
    const target = String(id ?? '').trim();
    if (!target || !this.prompts.has(target)) {
      throw Object.assign(new Error('Prompt not found.'), { code: 'PROMPT_NOT_FOUND' });
    }
    this.prompts.delete(target);
    if (this.defaultPromptId === target) this.defaultPromptId = null;
    for (const [key, proj] of this.projects.entries()) {
      if (proj.promptMode === 'preset' && proj.promptId === target) {
        proj.promptMode = 'default';
        proj.promptId = '';
        if (!proj.customPrompt.trim() && proj.referenceFolders.length === 0) {
          this.projects.delete(key);
        }
      }
    }
    this.#save();
    return this.listPrompts();
  }
  setDefaultPrompt(id) {
    if (id === null || id === undefined || id === '') {
      this.defaultPromptId = null;
      this.#save();
      return this.listPrompts();
    }
    const target = String(id).trim();
    if (!this.prompts.has(target)) {
      throw Object.assign(new Error('Prompt not found.'), { code: 'PROMPT_NOT_FOUND' });
    }
    this.defaultPromptId = target;
    this.#save();
    return this.listPrompts();
  }
  get(workspacePath) {
    if (!workspacePath || !path.isAbsolute(String(workspacePath))) {
      const resolvedPrompt = this.#resolvePrompt('default', '', '');
      return {
        workspace: '',
        promptMode: 'default',
        promptId: '',
        customPrompt: '',
        ...resolvedPrompt,
        referenceFolders: [],
        activeWriteAlias: '',
        activeWritePath: '',
        updatedAt: null,
      };
    }
    const key = normalizeWorkspaceKey(workspacePath);
    const existing = this.projects.get(key);
    if (!existing) {
      const resolved = path.resolve(workspacePath);
      const resolvedPrompt = this.#resolvePrompt('default', '', '');
      return {
        workspace: resolved,
        promptMode: 'default',
        promptId: '',
        customPrompt: '',
        ...resolvedPrompt,
        referenceFolders: [],
        activeWriteAlias: '',
        activeWritePath: resolved,
        updatedAt: null,
      };
    }
    const folders = existing.referenceFolders.map(f => ({ ...f }));
    const activeMatch = existing.activeWriteAlias
      ? folders.find(f => f.alias.toLowerCase() === existing.activeWriteAlias.toLowerCase())
      : null;
    const resolvedPrompt = this.#resolvePrompt(existing.promptMode, existing.promptId, existing.customPrompt);
    return {
      workspace: existing.workspace,
      promptMode: existing.promptMode,
      promptId: existing.promptId,
      customPrompt: existing.customPrompt,
      ...resolvedPrompt,
      referenceFolders: folders,
      activeWriteAlias: activeMatch ? activeMatch.alias : '',
      activeWritePath: activeMatch ? activeMatch.path : existing.workspace,
      updatedAt: existing.updatedAt,
    };
  }
  list() {
    return [...this.projects.values()].map(item => ({
      workspace: item.workspace,
      promptMode: item.promptMode,
      promptId: item.promptId,
      hasCustomPrompt: item.promptMode === 'custom' && item.customPrompt.trim().length > 0,
      referenceFolderCount: item.referenceFolders.length,
      activeWriteAlias: item.activeWriteAlias || '',
      updatedAt: item.updatedAt,
    }));
  }
  update(workspacePath, patch = {}) {
    const key = normalizeWorkspaceKey(workspacePath);
    const prev = this.get(workspacePath);

    let promptMode = prev.promptMode;
    let promptId = prev.promptId;
    let customPrompt = prev.customPrompt;

    if (patch.promptMode !== undefined) {
      if (!PROMPT_MODES.has(patch.promptMode)) {
        throw Object.assign(new Error(`Invalid promptMode "${patch.promptMode}".`), { code: 'INVALID_PROMPT_MODE' });
      }
      promptMode = patch.promptMode;
    } else if (patch.customPrompt !== undefined) {
      const nextCustom = String(patch.customPrompt).slice(0, MAX_PROMPT_CHARS);
      promptMode = nextCustom.trim() ? 'custom' : 'default';
      customPrompt = nextCustom;
    }

    if (promptMode === 'custom') {
      if (patch.customPrompt !== undefined) {
        customPrompt = String(patch.customPrompt).slice(0, MAX_PROMPT_CHARS);
      }
      promptId = '';
    } else if (promptMode === 'preset') {
      const nextId = patch.promptId !== undefined ? String(patch.promptId ?? '').trim() : promptId;
      if (!nextId || !this.prompts.has(nextId)) {
        throw Object.assign(new Error(`Unknown promptId "${nextId}".`), { code: 'PROMPT_NOT_FOUND' });
      }
      promptId = nextId;
      customPrompt = '';
    } else {
      promptId = '';
      customPrompt = '';
    }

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
      promptMode,
      promptId,
      customPrompt,
      referenceFolders,
      activeWriteAlias,
      updatedAt: new Date().toISOString(),
    };
    if (record.promptMode === 'default' && !record.customPrompt.trim() && record.referenceFolders.length === 0) {
      this.projects.delete(key);
    } else {
      this.projects.set(key, record);
    }
    this.#save();
    return this.get(workspacePath);
  }
}
