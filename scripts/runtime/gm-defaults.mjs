import path from 'node:path';

export const GM_PLUGINS = Object.freeze({
  'ghostmetal-account': 'index.js', 'ghostmetal-assurance': 'index.js', 'ghostmetal-batch-guidance': 'index.mjs',
  'ghostmetal-brand': 'index.js', 'ghostmetal-cache-affinity': 'index.v4.mjs', 'ghostmetal-images': 'index.js',
  'ghostmetal-image-replay': 'index.mjs',
  'ghostmetal-model-catalog': 'index.mjs', 'ghostmetal-connectors': 'index.mjs', 'ghostmetal-laya': 'index.js',
  'ghostmetal-latency-telemetry': 'index.v2.mjs', 'ghostmetal-memory': 'index.js', 'ghostmetal-network-route': 'index.v2.mjs',
  'ghostmetal-next-prompt': 'index.js', 'ghostmetal-quality': 'index.js', 'ghostmetal-request-policy': 'index.mjs',
  'ghostmetal-russian-language': 'lib/index.js', 'ghostmetal-semantic-process': 'index.mjs',
  'ghostmetal-startup-ready': 'index.mjs', 'ghostmetal-workbench': 'index.js', 'ghostmetal-specialists': 'index.mjs',
  'ghostmetal-workspace-context': 'index.mjs',
});
// Explicit public route contract, transcribed from the inspected configured
// baseline. No key, prompt, session or private provider header is imported.
export const GM_PROVIDER = Object.freeze({ displayName: 'GhostMetal', apiKeyEnv: 'GHOSTMETAL_API_KEY',
  api: 'openai-completions', baseURL: 'https://api.ghostmetal.io/v1', reasoning: 'low',
  compat: { supportsStore: false, supportsDeveloperRole: false, maxTokensField: 'max_tokens', supportsStrictMode: false,
    supportsReasoningEffort: true, supportsUsageInStreaming: true }, timeoutMs: 600000, streamIdleTimeoutMs: 600000,
  retryPolicy: { mode: 'normal', maxRetries: 1, retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TRANSPORT'],
    backoff: { initialDelayMs: 2000, maxDelayMs: 60000, jitterRatio: 0.2 } },
  models: [
    { id: 'glm-5.3-long', name: 'GLM 5.3 Long', contextWindow: 1048576, maxTokens: 32768, input: ['text', 'image'],
      reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' } },
    { id: 'glm-5.3', name: 'GLM 5.3', contextWindow: 262144, maxTokens: 16384, input: ['text', 'image'],
      reasoningEfforts: { low: 'low', medium: 'medium', high: 'high' } },
    { id: 'qwen-3.8-next', name: 'Qwen 3.8 Next', contextWindow: 524288, maxTokens: 32768, input: ['text', 'image'],
      reasoningEfforts: { low: 'low', medium: 'medium', xhigh: 'xhigh' } },
  ] });
export const BASELINE_COMPACTION = Object.freeze({ auto: true,
  modelPolicies: [{ provider: 'ghostmetal', model: 'glm-5.3-long', thresholdRatio: 0.8, retainTokens: 32768, maxTokens: 8192 }] });
// Native DSH otherwise reserves 65,536 tokens even on newly discovered small
// models, triggering compaction far below 80%. New public routes reserve at
// most 10% for output. Preserve the effective established GLM-long policy.
export const PUBLIC_COMPACTION = Object.freeze({auto:true,thresholdRatio:0.8,headroomTokens:0,maxTokens:1024,maxOverflowRetries:0,
  modelPolicies:BASELINE_COMPACTION.modelPolicies.map(policy=>({...policy,headroomTokens:65536}))});
export const PRUNER = { thresholdChars: 8192, headChars: 4096, tailChars: 1024 };
const PREFIX = 'You are GhostMetal, a practical assistant powered by {{model}}. Help with coding, files, web research, images, analysis and everyday tasks. Use specialized workflows only when relevant. Follow the user\'s constraints; distinguish tool readiness, verified results and unverified work.';

export function adaptPreset(entry, { installRoot, platform = process.platform }) {
  function visit(value) {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object') return value;
    if (Object.hasOwn(value, '$expression')) {
      if (value.$expression === "process.platform === 'win32'") return platform === 'win32';
      if (value.$expression === "process.platform !== 'win32'") return platform !== 'win32';
      if (value.$expression === "!ctx.get('profileContext')") return false;
      if (value.$expression === "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')") return path.join(installRoot, 'node_modules/@deepseek-ai/dsh-agent-preset/skills');
      throw new Error('UNREVIEWED_PRESET_EXPRESSION');
    }
    const next = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    if (next.id === 'compaction-basic') next.config = structuredClone(PUBLIC_COMPACTION);
    if (next.id === 'tool-result-pruner') { next.config = { ...PRUNER }; next.disabled = true; }
    if (next.id === 'image-offload') next.disabled = true;
    if (next.id === 'persona') next.config = { ...next.config, prefix: PREFIX };
    if (next.id === 'skill-filesystem') next.config = { providerName: 'ghostmetal-local', includeDefaultRoots: false, customSkillDirs: [path.join(installRoot, 'skills')] };
    if (['tool-plugin-manager', 'tool-plugin-market'].includes(next.id)) next.disabled = true;
    return next;
  }
  return visit(entry);
}

export function gmEntries({ installRoot, home, workspace, presets = [], port = 3080, platform = process.platform }) {
  const file = (...segments) => path.join(home, ...segments);
  const config = {
    'ghostmetal-account': { keyPath: file('credentials/ghostmetal.dpapi') },
    'ghostmetal-connectors': { storePath: file('credentials/connectors.dpapi') },
    'ghostmetal-model-catalog': { stateDir: file('model-catalog') },
    'ghostmetal-laya': { stateDir: file('laya') },
    'ghostmetal-assurance': { mode: 'active', strictTrace: true, stateDir: file('assurance'), traceDir: file('assurance/traces'),
      evidenceRoot: file('assurance/evidence'), validationRoot: file('assurance/validation'), terraphim: { enabled: true, allowedRoots: workspace ? [workspace] : [] } },
    'ghostmetal-cache-affinity': { statusPath: file('performance/cache-affinity.json'), imageCacheRoot: file('performance/lossless-images'), requireReader: true },
    'ghostmetal-images': { stateDir: home }, 'ghostmetal-latency-telemetry': { outputPath: file('performance/latency.json') },
    'ghostmetal-memory': { databasePath: file('memory/memory.sqlite'), memoryProvider: 'ghostmetal', memoryModel: 'qwen-3.8-next', maxRetrieved: 6, maxContextChars: 5000, timeoutMs: 45000 },
    'ghostmetal-network-route': { hosts: ['*'], statusPath: file('performance/network-route.json'), settingsPath: file('performance/network-proxy.json'), pollIntervalMs: 30000, preferDirect: false },
    'ghostmetal-next-prompt': { model: 'qwen-3.8-next', timeoutMs: 3000 },
    'ghostmetal-quality': { stateDir: file('quality'), configureShell: false, preflightOnBoot: false, forbidRuntimeInstalls: false, presentationScanPolicy:'task', maxRepairAttempts: 2 },
    'ghostmetal-startup-ready': { desktopOnly: false, required: ['quality_runtime', 'workspace_search', 'assurance_status', 'generate_image', 'specialist_roles', 'spawn_specialist'], maxWaitMs: 15000, statusPath: file('performance/startup-ready.json') },
    'ghostmetal-workbench': { dataDir: file('workbench'), configPath: file('workbench.json'), memoryPath: file('memory/memory.sqlite'), projectPath: workspace },
    'ghostmetal-workspace-context': { storePath: file('workspace-context/projects.json'), projectPath: workspace },
  };
  return [
    ...['plugin-manager', 'tool-plugin-manager', 'hmr', 'otel', 'desktop-product-telemetry', 'product-analytics', 'session-title-llm', 'deepseek-account', 'llm-deepseek', 'llm-deepseek-account', 'deepseek-llm-api-extensions', 'image-offload', 'ui-brand-official', 'ui-settings-account', 'ui-account-notifications', 'session-log-deepseek', 'plugin-package-inventory-deepseek', 'ui-message-feedback', 'message-feedback'].map(id => ({ id, disabled: true })),
    { id: 'locale', config: { preference: 'en' } },
    { id: 'ui-theme', config: { preference: 'dark' } },
    { id: 'office-kit', config: { timeoutMs: 180000 } },
    { id: 'ui-settings-models', config: { credentialOnboarding: false } },
    { id: 'session-telemetry-otel', disabled: true, config: { mode: 'DISABLED', exporter: { url: 'http://127.0.0.1:9/disabled' } } },
    { id: 'agent-team', config: { maxTasks: 256, defaultEnabled: true } },
    { id: 'llm-pi-ai', config: { providers: { ghostmetal: structuredClone(GM_PROVIDER) } } },
    { id: 'agent-default-model', config: { provider: 'ghostmetal', model: 'glm-5.3-long' } },
    { id: 'system-prompt', config: { personaPrefix: PREFIX } },
    { id: 'session-persistence-jsonl', config: { root: file('sessions') } },
    { id: 'storage-json', config: { root: file('storages') } },
    { id: 'sandbox-policy', config: { mode: 'workspace-write', ...(workspace ? {workspaceRoot: workspace} : {}), additionalWritableRoots: [] } },
    { id: 'approval', config: { policy: 'ask' } },
    { id: 'webserver', config: { host: '127.0.0.1', port } }, { id: 'web-runtime', config: { openBrowser: false } },
    ...presets.map(entry => adaptPreset({ id: entry.id, config: entry.config }, { installRoot, platform })),
    { insert: [{ id: 'gm-local-skills', name: '@deepseek-ai/dsh-skill-filesystem', config: { providerName: 'ghostmetal-local',
      includeDefaultRoots: false, customSkillDirs: [path.join(installRoot, 'skills')], watch: false, watchFollowSymlinks: false } }] },
    { insert: [{ id:'ghostmetal-shell-guard', name:path.join(installRoot,'plugins/ghostmetal-assurance/native-guards.mjs').replaceAll('\\','/') }] },
    { insert: Object.entries(GM_PLUGINS).map(([id, name]) => ({ id, name: path.join(installRoot, 'plugins', id, name).replaceAll('\\', '/'),
      ...(config[id] ? { config: config[id] } : {}),
      ...(id === 'ghostmetal-semantic-process' ? { disabled: true } : {}) })) },
  ];
}
