import path from 'node:path';
import {TypertRemoteService, Remote, principalOf} from '@deepseek-ai/dsh-typert-protocol';
import {
  Catalog,
  catalogPath,
  defaultReasoningEffort,
  imageModels,
  mergeNativeModels,
  nativeModel,
  pickDefaultChatModel,
  sortCatalogModels,
} from './catalog.mjs';
import {ROLE_IDS, RolePreferencesStore, resolveAliasId, resolveRoleModel, rolePreferencesPath} from './roles.mjs';
import {RemoteDefaults, defaultsPath} from './remote-defaults.mjs';

export const name = 'ghostmetal-model-catalog';
export const inject = ['credentials'];
export const CATALOG_REMOTE_METHODS = ['status', 'refresh', 'setRoles'];
const initializers = [];

export class CatalogRpc extends TypertRemoteService {
  constructor(ctx, controller) {
    super(ctx, 'gmModelCatalog');
    for (const fn of initializers) fn.call(this);
    this.controller = controller;
  }
  requireOwner() {
    if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED');
  }
  async status() {
    this.requireOwner();
    await this.controller.ready();
    return this.controller.status();
  }
  async refresh() {
    this.requireOwner();
    await this.controller.refreshAll();
    return this.controller.status();
  }
  async setRoles(args) {
    this.requireOwner();
    return this.controller.setRoles(args);
  }
}
for (const method of CATALOG_REMOTE_METHODS) {
  Remote(CatalogRpc.prototype[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer: fn => initializers.push(fn),
  });
}

export class CatalogController {
  constructor(ctx, config = {}) {
    this.ctx = ctx;
    this.namespace = config.settingsNamespace ?? 'llm-pi-ai';
    this.active = 0;
    this.closed = false;
    this.integration = 'waiting';
    this.applied = null;
    this.syncing = null;
    this.syncQueued = false;
    const getKey = async () => (await ctx.credentials.resolve('GHOSTMETAL_API_KEY'))?.value;
    this.catalog = new Catalog({
      filename: config.stateDir ? path.join(path.resolve(config.stateDir), 'catalog.json') : catalogPath(),
      getKey,
      onUpdate: () => this.sync(),
    });
    this.remoteDefaults = new RemoteDefaults({
      filename: config.stateDir ? path.join(path.resolve(config.stateDir), 'gmh-defaults.json') : defaultsPath(),
      getKey,
      onUpdate: () => this.sync(),
    });
    this.roles = new RolePreferencesStore(
      config.stateDir ? path.join(path.resolve(config.stateDir), 'role-models.json') : rolePreferencesPath(),
    );
  }
  ready() {
    return Promise.all([this.catalog.ready, this.remoteDefaults.ready, this.roles.ready]);
  }
  async refreshAll() {
    await Promise.allSettled([this.catalog.refresh(), this.remoteDefaults.refresh()]);
    await this.sync();
  }
  busy() {
    return this.active > 0 || this.ctx.get('agents')?.list().some(agent => agent.status === 'running') === true;
  }
  modelMetadata(modelId) {
    if (!modelId) return null;
    const models = this.catalog.snapshot?.models ?? [];
    let found = models.find(m => m.id === modelId);
    if (!found) {
      const aliased = resolveAliasId(modelId, this.remoteDefaults.snapshot?.aliases);
      if (aliased && aliased !== modelId) found = models.find(m => m.id === aliased);
    }
    if (!found) return null;
    return {
      id: found.id,
      contextWindow: found.context_length ?? null,
      maxCompletionTokens: found.top_provider?.max_completion_tokens ?? null,
      outputReserve: found.output_reserve ?? found.api_default_max_tokens ?? null,
    };
  }
  configuredModels() {
    try {
      const settings = this.ctx.get('settings');
      const descriptor = settings?.describe({redactSecrets: true}).find(item => item.ns === this.namespace);
      const list = descriptor?.value?.providers?.ghostmetal?.models;
      return Array.isArray(list)
        ? list.map(m => {
          const meta = this.modelMetadata(m.id);
          return {
            id: m.id,
            contextWindow: m.contextWindow ?? null,
            maxTokens: m.maxTokens ?? null,
            ...(meta?.maxCompletionTokens != null ? {maxCompletionTokens: meta.maxCompletionTokens} : {}),
            ...(meta?.outputReserve != null ? {outputReserve: meta.outputReserve} : {}),
          };
        })
        : [];
    } catch {
      return [];
    }
  }
  defaultSelection() {
    try {
      const sel = this.ctx.get('agentDefaultModel')?.currentSelection?.();
      return sel?.provider && sel?.model
        ? {provider: sel.provider, model: sel.model, ...(sel.reasoningEffort ? {reasoningEffort: sel.reasoningEffort} : {})}
        : null;
    } catch {
      return null;
    }
  }
  resolveRole(role, options = {}) {
    const models = this.catalog.snapshot?.models ?? [];
    const parentSelection = options.parentSelection ?? this.defaultSelection();
    return resolveRoleModel(role, this.roles.snapshot(), models, {
      ...options,
      parentSelection,
      remoteDefaults: this.remoteDefaults.snapshot,
    });
  }
  rolesStatus() {
    const prefs = this.roles.snapshot();
    const resolved = Object.fromEntries(ROLE_IDS.map(role => [role, this.resolveRole(role)]));
    return {preferences: prefs.roles, resolved};
  }
  status() {
    const base = this.catalog.status();
    const remote = this.remoteDefaults.status();
    const aliasesByTarget = new Map();
    for (const [alias, target] of Object.entries(remote.aliases ?? {})) {
      if (!aliasesByTarget.has(target)) aliasesByTarget.set(target, []);
      aliasesByTarget.get(target).push(alias);
    }
    const enrichedModels = sortCatalogModels(base.models).map(m => {
      const mergedAliases = [...new Set([...(m.aliases ?? []), ...(aliasesByTarget.get(m.id) ?? [])])].sort();
      return mergedAliases.length ? {...m, aliases: mergedAliases} : m;
    });
    return {
      ...base,
      models: enrichedModels,
      integration: this.integration,
      appliedDigest: this.applied?.digest ?? null,
      configuredModels: this.configuredModels(),
      defaultModel: this.defaultSelection(),
      remoteDefaults: remote,
      roles: this.rolesStatus(),
    };
  }
  async images() {
    await Promise.all([this.catalog.ready, this.remoteDefaults.ready]);
    if (!this.catalog.snapshot) await this.catalog.refresh();
    const raw = imageModels(this.catalog.snapshot?.models ?? []);
    const remoteImg = this.remoteDefaults.snapshot?.roles?.image?.model;
    const defaultImgId = remoteImg ? resolveAliasId(remoteImg, this.remoteDefaults.snapshot?.aliases) : null;
    if (!defaultImgId) return raw;
    return raw.map(m => (m.id === defaultImgId ? {...m, is_default_image: true} : m));
  }
  async setRoles(patch) {
    await this.ready();
    await this.roles.update(patch);
    await this.applyChatDefaultSelection({forceExplicit: true});
    await this.sync();
    return this.status();
  }
  async applyChatDefaultSelection({forceExplicit = false} = {}) {
    const agentDefault = this.ctx.get('agentDefaultModel');
    if (!agentDefault?.currentSelection || !agentDefault?.saveSelection) return false;
    const models = this.catalog.snapshot?.models ?? [];
    const current = agentDefault.currentSelection();
    const chatPref = this.roles.snapshot().roles.chat;
    const chatResolved = this.resolveRole('chat');

    if (forceExplicit) {
      if (!chatResolved.model) return false;
      const next = {
        provider: 'ghostmetal',
        model: chatResolved.model,
        ...(chatResolved.reasoningEffort ? {reasoningEffort: chatResolved.reasoningEffort} : {}),
      };
      if (current?.provider === next.provider && current?.model === next.model && current?.reasoningEffort === next.reasoningEffort) {
        return false;
      }
      await agentDefault.saveSelection(next);
      return true;
    }

    if (!models.length || current?.provider !== 'ghostmetal') return false;
    const existing = models.find(m => m.id === current.model && nativeModel(m));
    if (!existing) {
      // Current default model no longer exists in /v1/models (e.g. retired glm-5.3-long):
      // migrate automatically to the server/online default chat model + its reasoning effort.
      if (!chatResolved.model) return false;
      await agentDefault.saveSelection({
        provider: 'ghostmetal',
        model: chatResolved.model,
        ...(chatResolved.reasoningEffort ? {reasoningEffort: chatResolved.reasoningEffort} : {}),
      });
      return true;
    }

    if (chatPref.model !== 'auto' && chatResolved.model && chatResolved.model !== current.model) {
      await agentDefault.saveSelection({
        provider: 'ghostmetal',
        model: chatResolved.model,
        ...(chatResolved.reasoningEffort ? {reasoningEffort: chatResolved.reasoningEffort} : {}),
      });
      return true;
    }

    if (current.reasoningEffort === undefined && chatPref.reasoning === 'default') {
      const onlineEffort = chatResolved.reasoningEffort ?? defaultReasoningEffort(existing);
      if (onlineEffort) {
        await agentDefault.saveSelection({
          provider: 'ghostmetal',
          model: existing.id,
          reasoningEffort: onlineEffort,
        });
        return true;
      }
    }
    return false;
  }
  sync() {
    if (this.closed) return Promise.resolve();
    if (this.syncing) {
      this.syncQueued = true;
      return this.syncing;
    }
    const run = async () => {
      do {
        this.syncQueued = false;
        await this.syncOnce();
      } while (this.syncQueued && !this.closed);
    };
    const job = run().finally(() => { if (this.syncing === job) this.syncing = null; });
    this.syncing = job;
    return job;
  }
  async syncOnce() {
    await this.ready();
    const next = this.catalog.snapshot, settings = this.ctx.get('settings'), llm = this.ctx.get('llm');
    if (this.closed || !next) return;
    if (!settings || !llm) { this.integration = 'waiting_for_native_services'; return; }
    if (this.busy()) { this.integration = 'deferred_until_idle'; return; }
    try {
      const descriptor = settings.describe({redactSecrets: true}).find(item => item.ns === this.namespace);
      const provider = descriptor?.value?.providers?.ghostmetal;
      if (!provider || provider.baseURL !== 'https://api.ghostmetal.io/v1' || provider.api !== 'openai-completions' || !Array.isArray(provider.models)) {
        this.integration = 'route_not_configured';
        return;
      }
      const models = mergeNativeModels(provider.models, next.models);
      const chatResolved = this.resolveRole('chat');
      const preferred = pickDefaultChatModel(next.models);
      const nextProviderReasoning = chatResolved.reasoningEffort ?? (preferred ? defaultReasoningEffort(preferred) : undefined);
      if (this.closed || this.busy()) { this.integration = 'deferred_until_idle'; return; }
      const modelsChanged = JSON.stringify(models) !== JSON.stringify(provider.models);
      const reasoningChanged = typeof provider.reasoning === 'string' && Boolean(nextProviderReasoning) && provider.reasoning !== nextProviderReasoning;
      const changed = modelsChanged || reasoningChanged;
      const previousDigest = this.applied?.digest;
      if (changed) {
        if (!settings.writable) { this.integration = 'profile_read_only'; return; }
        const ops = [];
        if (modelsChanged) ops.push({op: 'set', path: ['providers', 'ghostmetal', 'models'], value: models});
        if (reasoningChanged) ops.push({op: 'set', path: ['providers', 'ghostmetal', 'reasoning'], value: nextProviderReasoning});
        await settings.mutate(this.namespace, ops, descriptor.revision);
      }
      if (this.closed) return;
      await this.applyChatDefaultSelection({forceExplicit: false}).catch(() => {});
      this.applied = next;
      this.integration = 'applied';
      // Official native notification: selectors re-read llm.listModels().
      if (changed || previousDigest !== next.digest) this.ctx.emit('llm/models-updated', 'ghostmetal');
    } catch (error) {
      this.integration = error.code === 'SETTINGS_CONFLICT' ? 'revision_conflict' : 'native_update_failed';
    }
  }
  available(model) {
    if (!this.applied) return true;
    const direct = this.applied.models.find(m => m.id === model);
    if (direct) return direct.availability.state === 'available' && !!nativeModel(direct);
    const aliased = resolveAliasId(model, this.remoteDefaults.snapshot?.aliases);
    if (aliased && aliased !== model) {
      const found = this.applied.models.find(m => m.id === aliased);
      return !!found && found.availability.state === 'available' && !!nativeModel(found);
    }
    return false;
  }
  async close() {
    this.closed = true;
    await Promise.allSettled([this.catalog.close(), this.remoteDefaults.close()]);
    await this.syncing;
  }
}

const DEFAULT_COMPACTION_MAX_TOKENS = 16384;

function extractFailureDetail(error) {
  let maxTokens = null;
  const codes = [];
  const messages = [];
  const seen = new Set();
  for (let current = error, depth = 0; current && depth < 8 && !seen.has(current); depth++) {
    seen.add(current);
    if (typeof current === 'object') {
      if (typeof current.code === 'string' && current.code) codes.push(current.code);
      if (typeof current.message === 'string' && current.message) messages.push(current.message);
      if (maxTokens === null && Number.isInteger(current.maxTokens) && current.maxTokens > 0) {
        maxTokens = current.maxTokens;
      }
      current = current.cause;
    } else {
      messages.push(String(current));
      break;
    }
  }
  const code = codes.find(c => c === 'MAX_TOKENS' || c === 'CONTEXT_WINDOW_EXCEEDED') ?? codes[0] ?? null;
  return {code, codes, message: messages.join(' | '), maxTokens};
}

export function formatCompactionErrorDiagnostic(failure, fallbackText) {
  const code = failure?.code ?? '';
  const msg = String(failure?.message ?? '');
  if (code === 'MAX_TOKENS' || /truncated at (?:the )?(?:token cap|max_tokens)|finish_reason["']?\s*[:=]\s*["']?length/i.test(msg)) {
    return 'Compaction was truncated at max_tokens (finish_reason: length). Increase the compaction output limit or choose another compaction model; the attempt is recorded in the session log.';
  }
  if (code === 'CONTEXT_WINDOW_EXCEEDED' || /context[\s_-](?:length|window)[\s_-]exceeded/i.test(msg)) {
    return 'Compaction failed because the context window was exceeded (context_length_exceeded). Switch to a model with a larger context window or start a new session; the attempt is recorded in the session log.';
  }
  return fallbackText;
}

export function resolveCompactionCallOptions(controller, options) {
  if (!options || options.provider !== 'ghostmetal' || options.purpose !== 'compaction') return options;
  const resolved = controller.resolveRole('compaction', {
    parentSelection: {provider: options.provider, model: options.model},
  });
  const targetModel = (resolved.model && controller.available(resolved.model))
    ? resolved.model
    : options.model;
  const meta = controller.modelMetadata(targetModel);
  const desiredMaxTokens = (options.maxTokens == null || options.maxTokens <= 1024)
    ? DEFAULT_COMPACTION_MAX_TOKENS
    : options.maxTokens;
  let clampedMaxTokens = desiredMaxTokens;
  if (meta?.maxCompletionTokens && meta.maxCompletionTokens > 0) {
    clampedMaxTokens = Math.min(clampedMaxTokens, meta.maxCompletionTokens);
  }
  if (meta?.contextWindow && meta.contextWindow > 0) {
    clampedMaxTokens = Math.min(clampedMaxTokens, Math.max(1024, Math.floor(meta.contextWindow * 0.25)));
  }
  options.model = targetModel;
  options.maxTokens = clampedMaxTokens;
  if (resolved.reasoningEffort !== undefined) {
    options.reasoningEffort = resolved.reasoningEffort;
  } else {
    options.reasoningEffort = undefined;
  }
  return options;
}

export function installCompactionDiagnostics(ctx) {
  const failuresByCommand = new Map();
  const rememberFailure = (commandId, error) => {
    if (!commandId) return;
    failuresByCommand.set(commandId, extractFailureDetail(error));
    if (failuresByCommand.size > 128) {
      const oldest = failuresByCommand.keys().next().value;
      if (oldest !== commandId) failuresByCommand.delete(oldest);
    }
  };
  let restoreCompactNow = () => {};
  let restoreCommandsView = () => {};

  const compaction = ctx.get?.('compaction');
  if (compaction && typeof compaction.compactNow === 'function') {
    const origCompactNow = compaction.compactNow;
    const wrappedCompactNow = function(agent, signal, sourceCommandId) {
      let pending;
      try {
        pending = origCompactNow.call(this, agent, signal, sourceCommandId);
      } catch (error) {
        rememberFailure(sourceCommandId, error);
        throw error;
      }
      if (pending && typeof pending.then === 'function') {
        return pending.catch(error => {
          rememberFailure(sourceCommandId, error);
          throw error;
        });
      }
      return pending;
    };
    compaction.compactNow = wrappedCompactNow;
    restoreCompactNow = () => {
      if (compaction.compactNow === wrappedCompactNow) compaction.compactNow = origCompactNow;
    };
  }

  const commands = ctx.get?.('commands');
  if (commands && typeof commands.view === 'function') {
    const origView = commands.view;
    const wrappedEntries = new WeakMap();
    const wrappedView = function(agent) {
      const map = origView.call(this, agent);
      const entry = map?.get?.('compact');
      if (!entry?.definition || typeof entry.definition.handler !== 'function') return map;
      let wrapped = wrappedEntries.get(entry);
      if (!wrapped) {
        const origHandler = entry.definition.handler;
        const wrappedHandler = async invocation => {
          const result = await origHandler(invocation);
          const failure = failuresByCommand.get(invocation?.commandId);
          if (failure) failuresByCommand.delete(invocation.commandId);
          if (result?.kind === 'error') {
            const text = formatCompactionErrorDiagnostic(failure, result.text);
            if (text !== result.text) return {...result, text};
          }
          return result;
        };
        wrapped = {
          ...entry,
          definition: Object.freeze({...entry.definition, handler: wrappedHandler}),
        };
        wrappedEntries.set(entry, wrapped);
      }
      const cloned = new Map(map);
      cloned.set('compact', wrapped);
      return cloned;
    };
    commands.view = wrappedView;
    restoreCommandsView = () => {
      if (commands.view === wrappedView) commands.view = origView;
    };
  }

  return () => {
    restoreCompactNow();
    restoreCommandsView();
    failuresByCommand.clear();
  };
}

export function apply(ctx, config = {}) {
  const controller = new CatalogController(ctx, config);
  ctx.provide('gmCatalog', controller);
  ctx.inject(['settings', 'llm'], () => controller.sync());
  ctx.inject(['typert'], child => { new CatalogRpc(child, controller); });
  ctx.inject(['compaction', 'commands'], child => {
    const undo = installCompactionDiagnostics(child);
    child.effect(() => undo, 'gm-catalog:compaction-diagnostics');
  });
  ctx.on('agent/status', () => { controller.sync().catch(() => {}); });
  ctx.on('agent/created', async ({agent, source}) => {
    if (source !== 'startup' || agent?.session?.header?.origin !== 'subagent' || typeof agent?.model?.select !== 'function') return;
    await controller.ready();
    const cfg = controller.roles.snapshot().roles.subagent;
    if (cfg.model === 'inherit' && cfg.reasoning === 'inherit') return;
    const current = agent.model.current?.();
    const resolved = controller.resolveRole('subagent', {parentSelection: current});
    if (!resolved.model || resolved.source === 'inherit-fallback') return;
    const provider = cfg.model === 'inherit' && current?.provider ? current.provider : 'ghostmetal';
    agent.model.select({
      provider,
      model: resolved.model,
      ...(resolved.reasoningEffort ? {reasoningEffort: resolved.reasoningEffort} : {}),
    });
  });
  ctx.on('credentials/reference-updated', ref => {
    if (ref === 'GHOSTMETAL_API_KEY' && !controller.closed) controller.refreshAll().catch(() => {});
  });
  ctx.on('llm/stream', (options, next) => (async function*() {
    const gm = options.provider === 'ghostmetal';
    if (gm && options.purpose === 'compaction') {
      resolveCompactionCallOptions(controller, options);
    }
    if (gm && !controller.available(options.model)) {
      throw Object.assign(Error('Выбранная модель отсутствует или её возможности недоступны. Выберите другую модель; текущий выбор сохранён.'), {code: 'MODEL_UNAVAILABLE'});
    }
    if (gm) controller.active++;
    try { yield* next(); } finally { if (gm) { controller.active--; controller.sync().catch(() => {}); } }
  })());
  const hasCredential = async () => Boolean((await ctx.credentials.resolve('GHOSTMETAL_API_KEY'))?.value);
  const refreshIfSignedIn = async () => {
    if (controller.closed) return;
    if (config.allowUnauthenticatedRefresh === true || await hasCredential()) {
      await controller.refreshAll();
    }
  };
  let lastObservedModel = null;
  let lastSwitchRefreshAt = 0;
  const switchRefreshMinMs = Math.max(0, Number(config.modelSwitchRefreshMinMs) || 30_000);
  ctx.on('session/event', (_session, event) => {
    if (controller.closed || event?.type !== 'request/context') return;
    const data = event.data;
    if (data?.provider !== 'ghostmetal' || !data?.model) return;
    const modelId = data.model;
    const changed = modelId !== lastObservedModel;
    const unknown = !controller.modelMetadata(modelId);
    if (!changed && !unknown) return;
    lastObservedModel = modelId;
    const now = Date.now();
    if (!unknown && now - lastSwitchRefreshAt < switchRefreshMinMs) {
      controller.sync().catch(() => {});
      return;
    }
    lastSwitchRefreshAt = now;
    refreshIfSignedIn().catch(() => {});
  });
  const interval = Math.max(60_000, Math.min(24 * 60 * 60_000, Number(config.refreshIntervalMs) || 15 * 60_000));
  const timer = setInterval(() => refreshIfSignedIn().catch(() => {}), interval);
  timer.unref?.();
  // Does not block plugin boot, model requests, or foreground UI on network I/O.
  // Avoid pre-login network beacons until the user has signed in.
  controller.ready().then(() => {
    controller.sync().catch(() => {});
    if (config.startup !== false && !controller.closed) refreshIfSignedIn().catch(() => {});
  });
  ctx.effect(() => async () => { clearInterval(timer); await controller.close(); }, 'gm-catalog:dispose');
}
