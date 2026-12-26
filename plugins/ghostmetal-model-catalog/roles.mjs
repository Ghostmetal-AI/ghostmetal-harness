import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {validModelId} from '../ghostmetal-images/router.js';
import {
  REASONING_ORDER,
  defaultReasoningEffort,
  nativeModel,
  pickAgentChatModel,
  pickDefaultChatModel,
  pickFastChatModel,
  supportedReasoningEfforts,
} from './catalog.mjs';

export const ROLE_IDS = Object.freeze(['chat', 'subagent', 'compaction', 'memory', 'nextPrompt']);
const REASONING_CHOICES = new Set(['default', 'inherit', ...REASONING_ORDER]);

export function defaultRoleConfig() {
  return {
    version: 1,
    roles: {
      chat: {model: 'auto', reasoning: 'default'},
      subagent: {model: 'auto', reasoning: 'default'},
      compaction: {model: 'inherit', reasoning: 'off'},
      memory: {model: 'auto', reasoning: 'default'},
      nextPrompt: {model: 'auto', reasoning: 'default'},
    },
  };
}

export function rolePreferencesPath(root = process.env.GM_STATE_DIR ?? process.env.DSH_HOME) {
  return root ? path.join(path.resolve(root), 'model-catalog', 'role-models.json') : null;
}

function validateModelChoice(role, value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (v === 'auto') return 'auto';
  if ((role === 'subagent' || role === 'compaction') && v === 'inherit') return 'inherit';
  if (validModelId(v)) return v;
  return null;
}

function validateReasoningChoice(role, value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!REASONING_CHOICES.has(v)) return null;
  if (v === 'inherit' && role !== 'subagent' && role !== 'compaction') return null;
  return v;
}

export function normalizeRolePatch(current, patch) {
  const base = structuredClone(current ?? defaultRoleConfig());
  const input = patch?.roles && typeof patch.roles === 'object' ? patch.roles : patch;
  if (!input || typeof input !== 'object') throw Error('INVALID_ROLE_PREFERENCES');
  for (const role of ROLE_IDS) {
    if (!Object.hasOwn(input, role)) continue;
    const entry = input[role];
    if (!entry || typeof entry !== 'object') throw Error(`INVALID_ROLE_${role.toUpperCase()}`);
    if (Object.hasOwn(entry, 'model')) {
      const model = validateModelChoice(role, entry.model);
      if (!model) throw Error(`INVALID_ROLE_MODEL_${role.toUpperCase()}`);
      base.roles[role].model = model;
    }
    if (Object.hasOwn(entry, 'reasoning')) {
      const reasoning = validateReasoningChoice(role, entry.reasoning);
      if (!reasoning) throw Error(`INVALID_ROLE_REASONING_${role.toUpperCase()}`);
      base.roles[role].reasoning = reasoning;
    }
  }
  return base;
}

export class RolePreferencesStore {
  constructor(filename = null) {
    this.filename = filename;
    this.data = defaultRoleConfig();
    this.ready = this.load();
  }
  async load() {
    if (!this.filename) return;
    try {
      const stat = await fs.lstat(this.filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) return;
      const parsed = JSON.parse(await fs.readFile(this.filename, 'utf8'));
      if (parsed?.version !== 1 || !parsed.roles || typeof parsed.roles !== 'object') return;
      this.data = normalizeRolePatch(defaultRoleConfig(), parsed.roles);
    } catch {}
  }
  snapshot() {
    return structuredClone(this.data);
  }
  async update(patch) {
    await this.ready;
    const next = normalizeRolePatch(this.data, patch);
    if (this.filename) {
      const temp = `${this.filename}.${randomUUID()}.tmp`;
      try {
        await fs.mkdir(path.dirname(this.filename), {recursive: true});
        await fs.writeFile(temp, JSON.stringify(next, null, 2) + '\n', {mode: 0o600, flag: 'wx'});
        await fs.rename(temp, this.filename);
      } catch (error) {
        await fs.rm(temp, {force: true}).catch(() => {});
        throw error;
      }
    }
    this.data = next;
    return this.snapshot();
  }
}

export function resolveAliasId(id, aliases = {}) {
  if (!id || !aliases || typeof aliases !== 'object') return id;
  let current = id;
  const visited = new Set([current]);
  for (let i = 0; i < 4; i++) {
    const next = aliases[current];
    if (typeof next !== 'string' || !next || visited.has(next)) break;
    visited.add(next);
    current = next;
  }
  return current;
}

function findEligibleModel(id, byId, aliases) {
  if (!id) return null;
  const direct = byId.get(id);
  if (direct && nativeModel(direct)) return {model: direct, resolvedViaAlias: null};
  const targetId = resolveAliasId(id, aliases);
  if (targetId && targetId !== id) {
    const aliased = byId.get(targetId);
    if (aliased && nativeModel(aliased)) return {model: aliased, resolvedViaAlias: id};
  }
  return null;
}

export function resolveRoleModel(role, prefs, models = [], options = {}) {
  const cfg = prefs?.roles?.[role] ?? defaultRoleConfig().roles[role];
  const byId = new Map((models ?? []).map(m => [m.id, m]));
  const remoteDefaults = options.remoteDefaults ?? null;
  const aliases = remoteDefaults?.aliases ?? {};
  const remoteRole = remoteDefaults?.roles?.[role] ?? null;

  const pickHeuristicAuto = () => {
    if (role === 'memory' || role === 'nextPrompt') return pickFastChatModel(models);
    if (role === 'subagent') return pickAgentChatModel(models);
    return pickDefaultChatModel(models);
  };

  const pickRemoteOrHeuristic = () => {
    if (remoteRole) {
      for (const candidate of [remoteRole.model, remoteRole.fallback]) {
        if (!candidate) continue;
        if (models.length === 0) {
          return {chosen: null, modelId: resolveAliasId(candidate, aliases), source: 'server-default', aliasUsed: null};
        }
        const hit = findEligibleModel(candidate, byId, aliases);
        if (hit && hit.model.availability?.state === 'available') {
          return {chosen: hit.model, modelId: hit.model.id, source: 'server-default', aliasUsed: hit.resolvedViaAlias};
        }
      }
      // If remote model exists in catalog but isn't marked available, still accept it before fallback.
      for (const candidate of [remoteRole.model, remoteRole.fallback]) {
        const hit = findEligibleModel(candidate, byId, aliases);
        if (hit) {
          return {chosen: hit.model, modelId: hit.model.id, source: 'server-default', aliasUsed: hit.resolvedViaAlias};
        }
      }
    }
    if ((role === 'subagent' || role === 'compaction') && options.parentSelection?.model) {
      const parentModel = byId.get(options.parentSelection.model) ?? null;
      return {
        chosen: parentModel,
        modelId: options.parentSelection.model,
        source: 'inherit-fallback',
        aliasUsed: null,
      };
    }
    const auto = pickHeuristicAuto();
    return {
      chosen: auto,
      modelId: auto?.id ?? options.fallbackModel ?? null,
      source: auto ? 'online-auto' : 'fallback',
      aliasUsed: null,
    };
  };

  let chosen = null;
  let modelId = null;
  let source = 'auto';
  let staleConfiguredModel = null;
  let aliasUsed = null;

  if (cfg.model === 'inherit') {
    const parentId = options.parentSelection?.model ?? null;
    modelId = parentId;
    chosen = parentId ? byId.get(parentId) ?? null : null;
    source = 'inherit';
  } else if (cfg.model === 'auto') {
    const picked = pickRemoteOrHeuristic();
    chosen = picked.chosen;
    modelId = picked.modelId;
    source = picked.source;
    aliasUsed = picked.aliasUsed;
  } else {
    const hit = findEligibleModel(cfg.model, byId, aliases);
    if (hit) {
      chosen = hit.model;
      modelId = hit.model.id;
      aliasUsed = hit.resolvedViaAlias;
      source = hit.resolvedViaAlias ? 'alias-resolved' : 'configured';
    } else if (models.length === 0) {
      modelId = cfg.model;
      source = 'configured';
    } else {
      staleConfiguredModel = cfg.model;
      const picked = pickRemoteOrHeuristic();
      chosen = picked.chosen;
      modelId = picked.modelId;
      source = 'fallback-missing-model';
    }
  }

  let reasoningEffort;
  const supported = chosen ? supportedReasoningEfforts(chosen) : [];
  const resolveEffort = desired => {
    if (!desired) return undefined;
    if (chosen) {
      if (supported.includes(desired)) return desired;
      if (desired === 'off') return undefined;
      return defaultReasoningEffort(chosen);
    }
    return desired === 'off' ? undefined : desired;
  };

  if (cfg.reasoning === 'inherit') {
    reasoningEffort = options.parentSelection?.reasoningEffort;
  } else if (cfg.reasoning === 'default') {
    if (remoteRole?.reasoning) {
      reasoningEffort = resolveEffort(remoteRole.reasoning);
    } else if (role === 'memory' || role === 'nextPrompt' || role === 'compaction') {
      reasoningEffort = resolveEffort('off');
    } else {
      reasoningEffort = chosen ? defaultReasoningEffort(chosen) : undefined;
    }
  } else {
    reasoningEffort = resolveEffort(cfg.reasoning);
  }

  const pointingAliases = modelId
    ? Object.entries(aliases).filter(([, target]) => target === modelId).map(([alias]) => alias)
    : [];

  return {
    role,
    configuredModel: cfg.model,
    configuredReasoning: cfg.reasoning,
    model: modelId,
    reasoningEffort,
    aliasTarget: chosen?.alias_target ?? (aliasUsed ? modelId : null),
    aliases: pointingAliases,
    supportedEfforts: supported,
    defaultEffort: chosen ? defaultReasoningEffort(chosen) ?? null : null,
    serverDefaultModel: remoteRole?.model ?? null,
    serverDefaultReasoning: remoteRole?.reasoning ?? null,
    source,
    staleConfiguredModel,
  };
}
