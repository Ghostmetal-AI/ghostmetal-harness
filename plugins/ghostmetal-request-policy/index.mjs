import {AsyncLocalStorage} from 'node:async_hooks';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {TypertRemoteService, Remote, principalOf} from '@deepseek-ai/dsh-typert-protocol';

export const name = 'ghostmetal-request-policy';
export const inject = ['tools', 'sandboxPolicy'];
export const REQUEST_POLICY_REMOTE_METHODS = ['status', 'setMode'];

const localReadTools = new Set([
  'read', 'read_image', 'glob', 'grep', 'skill', 'load_workspace_dependencies',
  'workspace_search', 'ref_folder_list', 'ref_folder_read', 'ref_folder_search',
  'memory_search', 'memory_list', 'memory_status', 'evidence_search', 'lessons_search',
  'artifact_status', 'assurance_status', 'quality_runtime', 'get_goal',
  'job_list', 'job_output', 'list_agents', 'team_task_get', 'team_task_list',
  'read_mcp_resource', 'list_mcp_resources', 'list_mcp_resource_templates',
  'image_models', 'image_quote', 'ask_user_question',
]);
const networkReadTools = new Set([
  'web_search_local', 'web_fetch', 'web_search', 'web_read_page',
]);
const localDataSources = new Set([
  'read', 'read_image', 'glob', 'grep', 'workspace_search', 'document_extract', 'document_audit',
  'ref_folder_list', 'ref_folder_read', 'ref_folder_search',
]);
const untrustedContentSources = new Set([
  'web_read_page', 'web_search_local', 'web_fetch', 'web_search', 'document_extract',
]);
const outboundNetworkTools = new Set([
  'web_read_page', 'web_search_local', 'web_fetch', 'web_search', 'research_verify',
]);
const shellTools = new Set(['pwsh', 'PowerShell', 'bash', 'Bash']);
export const guidance = 'The current task explicitly forbids writing files and external data exfiltration. Read and compute locally without creating, editing, deleting or moving files, including temporary scripts and reports, and without sending local data to external web endpoints. Use a bounded shell command that reads inputs and prints results to stdout; respect the shell and sandbox actually available on this platform. Use only verified installed tools and interpreters. Do not work around a denied action through another tool or permission escalation. Finish with the observed result; never substitute an intention for execution.';

const mutation = '(?:редактируй|изменяй|меняй|записывай|создавай|пиши|сохраняй|удаляй|трогай|перезаписывай|вноси)';
const infinitive = '(?:редактировать|изменять|менять|записывать|создавать|писать|сохранять|удалять|трогать|перезаписывать)';
const files = '(?:(?:мои|моих|свои|своих|никакие|никаких|новые|новых|служебные|служебных|временные|временных|исходный|исходные|исходных|этот|эту|ничего)\\s*)*(?:файл(?:ы|ов|а|у|ом|е)?|документ(?:ы|ов|а|у|ом|е)?|папк(?:а|у|и|е|ой)|папок|каталог(?:а|и|ов|у|е)?|код|репозиторий|проект|диск|изменения|правки)(?![\\p{L}\\p{N}_])';

const explicitDisableRe = /(?:(?:выключи|отключи|сними|убери|отмени)\s+(?:режим\s+)?(?:только\s+(?:чтение|для\s+чтения)|["«“]?read[- ]only["»”]?)|разреши\s+(?:запись|изменения|правки|редактирование)|(?:disable|turn\s+off|exit|leave|clear|remove)\s+(?:the\s+)?["“]?read[- ]only["”]?(?:\s+mode)?|allow\s+(?:writes?|edits?|modifications?))(?=$|[\s.,!?;:)\]])/iu;
const disableNegationRe = /(?:^|[\s.,!?;:(\[])(?:не|don['’]t|do\s+not|never)\s+$/iu;

const strictReadonlyRe = new RegExp('(?:ничего\\s+не\\s+' + mutation + '|не\\s+' + mutation + '\\s+(?:ничего|' + files + ')'
  + '|без\\s+(?:создания|изменения|изменений|редактирования|записи|удаления|правок|модификаций)(?:\\s+' + files + ')?'
  + '|не\\s+(?:создавая|изменяя|редактируя|записывая|удаляя)(?:\\s+' + files + ')?'
  + '|никаких\\s+(?:изменений|правок|записей|модификаций)(?:\\s+(?:на\\s+диске|в\\s+файлах|в\\s+документах|в\\s+проекте|в\\s+коде))?'
  + '|ни\\s+один\\s+' + files + '\\s+не\\s+' + mutation
  + '|не\\s+(?:нужно|надо|следует)\\s+' + infinitive + '\\s+' + files
  + '|' + files + '\\s+' + infinitive + '\\s+не\\s+(?:нужно|надо|следует)'
  + '|(?:do\\s+not|don[\'’]t|never)\\s+(?:create|write|modify|edit|delete|change|touch)\\s+(?:anything|(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?|repo|repository|project|code|workspace))(?![\\p{L}\\p{N}_])'
  + '|(?:without|avoid)\\s+(?:creating|writing|modifying|editing|deleting|changing|touching)\\s+(?:anything|(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?|repo|repository|project|code|workspace))(?![\\p{L}\\p{N}_])'
  + '|\\bno\\s+(?:edits?|writes?|changes?|modifications?)\\b(?!\\s+(?:option|flag|parameter|field|setting|mode)\\b))', 'iu');

const readonlyTermRe = /(?<![\p{L}\p{N}_])(?:режим\s+только\s+(?:чтения|для\s+чтения)|только\s+(?:чтение|для\s+чтения)|["«“]?read[- ]only["»”]?)(?![\p{L}\p{N}_])/giu;

const techAfterRe = /^(?:(?:mode|access|flag|option|setting|attribute|property|field|parameter|config)\s+(?:for|of|in|on|у|для|в)\b|(?:rootfs|root\s+fs|root\s+filesystem|filesystem|file\s+system|fs|mount(?:s|ed|ing)?|volume(?:s)?|replica(?:s)?|memory|rom|property|properties|field(?:s)?|attribute(?:s)?|flag(?:s)?|option(?:s)?|parameter(?:s)?|param(?:s)?|config(?:uration)?|setting(?:s)?|database(?:s)?|db|table(?:s)?|view(?:s)?|user(?:s)?|role(?:s)?|token(?:s)?|key(?:s)?|secret(?:s)?|permission(?:s)?|branch(?:es)?|disk(?:s)?|partition(?:s)?|layer(?:s)?|container(?:s)?|pod(?:s)?|image(?:s)?|endpoint(?:s)?|api(?:s)?|buffer(?:s)?|array(?:s)?|map(?:s)?|set(?:s)?|struct(?:s)?|class(?:es)?|interface(?:s)?|type(?:s)?|var(?:iable)?s?|state|ref(?:s)?|reference\s+folder(?:s)?|folder(?:s)?|director(?:y|ies)|file(?:s)?|input(?:s)?|control(?:s)?|prop(?:s)?|binding(?:s)?|object(?:s)?|snapshot(?:s)?|mirror(?:s)?|cache|index|store|storage|bucket(?:s)?|share(?:s)?|export(?:s)?|stream(?:s)?|channel(?:s)?|pipe(?:s)?|socket(?:s)?|device(?:s)?|block(?:s)?|media|файлов\w*|фс|раздел\w*|том\w*|реплик\w*|пол[ея]\w*|свойств\w*|атрибут\w*|флаг\w*|параметр\w*|настройк\w*|диск\w*|контейнер\w*|баз[аеуы]\w*|таблиц\w*|пользовател\w*|токен\w*|ключ\w*|папк\w*|каталог\w*|доступ\w*|режим\s+(?:контейнер\w*|фс|файлов\w*|том\w*|диск\w*|баз\w*|реплик\w*)))(?![\p{L}\p{N}_])/iu;

const techBeforeRe = /(?:упоминает(?:ся)?|упомянут\w*|описывает(?:ся)?|описан\w*|говорит(?:ся)?\s+(?:о|про)|написано(?:\s+про)?|содержит|опиши|объясни|расскажи(?:\s+(?:о|про))?|что\s+такое|указан\w*|прописан\w*|с\s+(?:флагом|параметром|опцией|свойством|настройкой|атрибутом|режимом)|флаг\w*|параметр\w*|опци\w*|свойств\w*|атрибут\w*|пол[ея]\w*|файлов\w*\s+систем\w*|корнев\w*\s+фс|контейнер\w*|раздел\w*|том\w*|реплик\w*|диск\w*|баз[аеуы]\w*|таблиц\w*|доступ\w*|папк\w*|каталог\w*|mentions?|mentioned|mentioning|describ(?:es?|ed|ing)|about|explain(?:s|ed|ing)?|what\s+is|with(?:\s+a|\s+an|\s+the)?|has(?:\s+a|\s+an)?|using(?:\s+a|\s+the)?|configured\s+(?:as|with)|set\s+(?:to|as)|mounted(?:\s+as)?|flag|option|parameter|property|attribute|field|rootfs|filesystem|fs|volume|replica|container|mount|database|db|disk|partition|memory|folder|directory|file)\s*$/iu;

const writableImperativeRe = /(?:^|[.!?]\s*)(создай|запиши|сохрани|измени|отредактируй|удали|исправь|добавь|обнови|create|write|save|edit|modify|delete|fix|update)(?=\s|[.!?,]|$)/iu;

function clipExcerpt(value, limit = 80) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean;
}

function stripProse(text) {
  return String(text ?? '').replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/(?<![\p{L}\p{N}])'[^'\n]{1,400}'(?![\p{L}\p{N}])/gu, '')
    .replace(/^(?:\s*>.*)$/gm, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function humanText(message) {
  if (message?.role !== 'user' || message.source?.kind !== 'user') return '';
  return (message.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
}

function findReadonlyDirective(prose) {
  const strict = prose.match(strictReadonlyRe);
  if (strict) return clipExcerpt(strict[0]);
  readonlyTermRe.lastIndex = 0;
  let match;
  while ((match = readonlyTermRe.exec(prose)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const before = prose.slice(Math.max(0, start - 64), start).trimEnd();
    const after = prose.slice(end, Math.min(prose.length, end + 64)).trimStart();
    if (techAfterRe.test(after)) continue;
    if (techBeforeRe.test(before)) continue;
    return clipExcerpt(match[0]);
  }
  return null;
}

function findExplicitDisable(prose) {
  const match = prose.match(explicitDisableRe);
  if (!match) return null;
  const before = prose.slice(Math.max(0, match.index - 24), match.index);
  if (disableNegationRe.test(before)) return null;
  return clipExcerpt(match[0]);
}

// Only direct human prose can establish this policy. Fenced code blocks and
// blockquotes supplied by plugins or pasted documents cannot grant access.
export function analyzeRequestIntent(text) {
  const prose = stripProse(text);
  if (!prose) {
    return {intent: undefined, reasonCode: null, matched: null, readonlyMatch: null, writableMatch: null};
  }
  const disableMatch = findExplicitDisable(prose);
  if (disableMatch) {
    return {intent: 'writable', reasonCode: 'explicit_disable_readonly', matched: disableMatch, readonlyMatch: null, writableMatch: disableMatch};
  }
  const readonlyMatch = findReadonlyDirective(prose);
  const writableResult = prose.match(writableImperativeRe);
  const writableMatch = writableResult ? clipExcerpt(writableResult[1]) : null;
  if (readonlyMatch && writableMatch) {
    return {
      intent: 'ambiguous',
      reasonCode: 'ambiguous_mixed_intent',
      matched: `${writableMatch} / ${readonlyMatch}`,
      readonlyMatch,
      writableMatch,
    };
  }
  if (readonlyMatch) {
    return {intent: 'read-only', reasonCode: 'explicit_readonly', matched: readonlyMatch, readonlyMatch, writableMatch: null};
  }
  if (writableMatch) {
    return {intent: 'writable', reasonCode: 'explicit_writable', matched: writableMatch, readonlyMatch: null, writableMatch};
  }
  return {intent: undefined, reasonCode: null, matched: null, readonlyMatch: null, writableMatch: null};
}

export function requestIntent(text) {
  return analyzeRequestIntent(text).intent;
}

function sessionUserMessages(session) {
  let turn = 0;
  const rows = [];
  for (const event of session?.snapshotEvents?.() ?? []) {
    if (event.type === 'turn/start' && Number.isInteger(event.data?.turn)) {
      turn = event.data.turn;
    } else if (event.type === 'user/message') {
      const text = humanText(event.data);
      if (text) rows.push({text, turn: turn || null});
    }
  }
  return rows;
}

export function resolveTurnPolicy(session, messages, previousState = null, currentTurn = null) {
  const prevReadonly = typeof previousState === 'boolean' ? previousState : previousState?.readonly === true;
  const prevReasonCode = typeof previousState === 'object' && previousState ? previousState.reasonCode ?? null : null;
  const prevMatched = typeof previousState === 'object' && previousState ? previousState.matched ?? null : null;
  const prevSourceTurn = typeof previousState === 'object' && previousState ? previousState.sourceTurn ?? null : null;
  const prevOverride = typeof previousState === 'object' && previousState ? previousState.manualOverride ?? null : null;

  const supplied = (messages ?? []).map(humanText).filter(Boolean);
  const fresh = supplied.at(-1) ?? '';
  const explicit = analyzeRequestIntent(fresh);

  if (explicit.intent === 'writable') {
    return {
      readonly: false,
      mode: 'writable',
      reasonCode: explicit.reasonCode,
      matched: explicit.matched,
      sourceTurn: currentTurn,
      needsClarification: false,
      manualOverride: null,
    };
  }
  if (explicit.intent === 'read-only') {
    return {
      readonly: true,
      mode: 'read-only',
      reasonCode: explicit.reasonCode,
      matched: explicit.matched,
      sourceTurn: currentTurn,
      needsClarification: false,
      manualOverride: null,
    };
  }
  if (explicit.intent === 'ambiguous') {
    return {
      readonly: true,
      mode: 'clarification',
      reasonCode: explicit.reasonCode,
      matched: explicit.matched,
      sourceTurn: currentTurn,
      needsClarification: true,
      manualOverride: null,
    };
  }

  if (prevOverride === 'writable') {
    return {
      readonly: false,
      mode: 'writable',
      reasonCode: 'manual_writable',
      matched: null,
      sourceTurn: prevSourceTurn,
      needsClarification: false,
      manualOverride: 'writable',
    };
  }
  if (prevOverride === 'read-only') {
    return {
      readonly: true,
      mode: 'read-only',
      reasonCode: 'manual_readonly',
      matched: null,
      sourceTurn: prevSourceTurn,
      needsClarification: false,
      manualOverride: 'read-only',
    };
  }
  if (prevReadonly) {
    return {
      readonly: true,
      mode: 'read-only',
      reasonCode: prevReasonCode ?? 'sticky_readonly',
      matched: prevMatched,
      sourceTurn: prevSourceTurn,
      needsClarification: false,
      manualOverride: null,
    };
  }

  // Walk session history to preserve an active read-only directive across
  // follow-up turns until the human explicitly authorizes writes.
  const history = [...sessionUserMessages(session), ...supplied.slice(0, -1).map(text => ({text, turn: currentTurn}))];
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (!entry?.text || entry.text === fresh) continue;
    const prior = analyzeRequestIntent(entry.text);
    if (prior.intent === 'read-only' || prior.intent === 'ambiguous') {
      return {
        readonly: true,
        mode: 'read-only',
        reasonCode: prior.reasonCode,
        matched: prior.matched,
        sourceTurn: entry.turn ?? prevSourceTurn,
        needsClarification: false,
        manualOverride: null,
      };
    }
    if (prior.intent === 'writable') {
      return {
        readonly: false,
        mode: 'writable',
        reasonCode: prior.reasonCode,
        matched: prior.matched,
        sourceTurn: entry.turn ?? prevSourceTurn,
        needsClarification: false,
        manualOverride: null,
      };
    }
  }
  return {
    readonly: false,
    mode: 'writable',
    reasonCode: null,
    matched: null,
    sourceTurn: null,
    needsClarification: false,
    manualOverride: null,
  };
}

export function turnPolicy(session, messages, previousReadonly = false) {
  return resolveTurnPolicy(session, messages, previousReadonly).readonly;
}

function getShellSandboxMode(agent, ctx) {
  const shell = agent?.ctx?.get ? agent.ctx.get('shell') : ctx.get?.('shell');
  return shell?.sandboxMode;
}

function getModelToolNames(agent, ctx, observedTools) {
  const session = agent?.session;
  if (session && observedTools.has(session)) return observedTools.get(session);
  const headerTools = session?.requestHeader?.()?.tools;
  if (Array.isArray(headerTools) && headerTools.length > 0) {
    return headerTools.map(tool => tool?.name).filter(Boolean);
  }
  if (typeof ctx.tools?.definitions === 'function') {
    try {
      const defs = ctx.tools.definitions(agent);
      if (Array.isArray(defs) && defs.length > 0) return defs.map(tool => tool?.name).filter(Boolean);
    } catch {}
  }
  return null;
}

export function evaluateToolAvailability(toolNames, sandboxMode) {
  if (!Array.isArray(toolNames) || toolNames.length === 0) {
    return {known: false, availableTools: [], allowedTools: [], blockedTools: [], conflict: false};
  }
  const availableTools = [...new Set(toolNames)];
  const allowedTools = [];
  const blockedTools = [];
  for (const toolName of availableTools) {
    if (networkReadTools.has(toolName)) {
      blockedTools.push(toolName);
    } else if (localReadTools.has(toolName)) {
      allowedTools.push(toolName);
    } else if (shellTools.has(toolName)) {
      if (sandboxMode !== undefined && sandboxMode !== 'danger-full-access') allowedTools.push(toolName);
      else blockedTools.push(toolName);
    } else {
      blockedTools.push(toolName);
    }
  }
  return {
    known: true,
    availableTools,
    allowedTools,
    blockedTools,
    conflict: allowedTools.length === 0,
  };
}

function describeReason(record) {
  if (record.reasonCode === 'manual_readonly') return 'manual read-only toggle';
  if (record.reasonCode === 'ambiguous_mixed_intent') {
    return record.matched ? `mixed write and read-only wording ("${record.matched}")` : 'mixed write and read-only wording';
  }
  if (record.matched) {
    return record.sourceTurn ? `user directive "${record.matched}" (turn ${record.sourceTurn})` : `user directive "${record.matched}"`;
  }
  return 'active read-only constraint';
}

function buildStepGuidance(record, availability) {
  const reason = describeReason(record);
  if (record.needsClarification) {
    const conflictNote = availability.conflict
      ? ` In addition, the active profile exposes no read-only tools (${availability.availableTools.join(', ')} is blocked).`
      : '';
    return `READ-ONLY CLARIFICATION REQUIRED (${reason}): The user's message combines a write request with a read-only constraint. Write operations remain blocked until the user confirms.${conflictNote} Do NOT call mutating or blocked tools. Ask the user concisely to clarify whether file writes are allowed for this request, or whether you should only answer/inspect without modifying files.`;
  }
  if (availability.conflict) {
    const toolsText = availability.availableTools.join(', ') || 'none';
    const sandboxNote = record.sandboxMode ? ` Current sandbox mode: ${record.sandboxMode}.` : '';
    return `READ-ONLY PROFILE CONFLICT (${reason}): The current request is restricted to read-only mode, but this profile exposes zero permitted tools for read-only execution (exposed tools: ${toolsText}).${sandboxNote} Do NOT call ${toolsText} or retry blocked tool calls. Immediately explain this conflict to the user in plain text, keep the user's read-only constraint intact, and offer to either switch to a profile with direct read tools or explicitly allow writes if writes were intended.`;
  }
  if (!availability.known) {
    return `${guidance} Active reason: ${reason}.`;
  }
  const hasShell = availability.allowedTools.some(t => shellTools.has(t));
  const allowedList = availability.allowedTools.slice(0, 12).join(', ');
  const shellGuidance = hasShell
    ? 'Use a bounded shell command that reads inputs and prints results to stdout; respect the shell and sandbox actually available on this platform.'
    : 'Shell commands are unavailable in the current read-only sandbox; rely only on the permitted read tools listed below.';
  return `The current task explicitly forbids writing files and external data exfiltration (reason: ${reason}). Read and compute locally without creating, editing, deleting or moving files, including temporary scripts and reports, and without sending local data to external web endpoints. ${shellGuidance} Permitted tools in this turn: ${allowedList}. Do not work around a denied action through another tool or permission escalation. Finish with the observed result; never substitute an intention for execution.`;
}

function buildConflictSteering(record) {
  const reason = describeReason(record);
  const denied = record.lastDeniedTool || 'tool';
  return `STOP CALLING BLOCKED TOOLS: "${denied}" is blocked under read-only mode (${reason}), and the active profile has no permitted read-only tools. Do not make any further tool calls. Respond to the user in plain text now explaining the conflict, keeping the user's read-only restriction intact, and letting them know they can switch profiles or explicitly allow writes.`;
}

function snapshotStatus(sessionId, record) {
  if (!record) {
    return {
      sessionId: sessionId ?? null,
      readonly: false,
      mode: 'writable',
      reasonCode: null,
      matched: null,
      sourceTurn: null,
      manualOverride: null,
      profileConflict: false,
      availableTools: [],
      allowedTools: [],
      sandboxMode: null,
      consecutiveDenials: 0,
      loopStopped: false,
      lastDeniedTool: null,
    };
  }
  return {
    sessionId: sessionId ?? record.sessionId ?? null,
    readonly: record.readonly === true,
    mode: record.readonly ? (record.needsClarification ? 'clarification' : 'read-only') : 'writable',
    reasonCode: record.reasonCode ?? null,
    matched: record.matched ?? null,
    sourceTurn: record.sourceTurn ?? null,
    manualOverride: record.manualOverride ?? null,
    profileConflict: record.profileConflict === true,
    availableTools: [...(record.availableTools ?? [])],
    allowedTools: [...(record.allowedTools ?? [])],
    sandboxMode: record.sandboxMode ?? null,
    consecutiveDenials: record.consecutiveDenials ?? 0,
    loopStopped: record.loopStopped === true,
    lastDeniedTool: record.lastDeniedTool ?? null,
  };
}

const rpcInitializers = [];

export class RequestPolicyRpc extends TypertRemoteService {
  constructor(ctx, controller) {
    super(ctx, 'gmRequestPolicy');
    for (const fn of rpcInitializers) fn.call(this);
    this.controller = controller;
  }
  requireOwner() {
    if (principalOf(this.ctx.invocation)) throw Error('OWNER_REQUIRED');
  }
  async status(args) {
    this.requireOwner();
    const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : '';
    if (!sessionId || sessionId.length > 200) throw Error('INVALID_SESSION_ID');
    return this.controller.getStatus(sessionId);
  }
  async setMode(args) {
    this.requireOwner();
    const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : '';
    if (!sessionId || sessionId.length > 200) throw Error('INVALID_SESSION_ID');
    if (typeof args?.readonly !== 'boolean') throw Error('INVALID_READONLY_MODE');
    return this.controller.setManualMode(sessionId, args.readonly);
  }
}

for (const method of REQUEST_POLICY_REMOTE_METHODS) {
  Remote(RequestPolicyRpc.prototype[method], {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer: fn => rpcInitializers.push(fn),
  });
}

export function apply(ctx) {
  const active = new WeakMap();
  const bySessionId = new Map();
  const observedTools = new WeakMap();
  const execution = new AsyncLocalStorage();

  const originalResolve = ctx.sandboxPolicy.resolve;
  const resolve = function(request = {}) {
    const policy = originalResolve.call(this, request);
    return execution.getStore() === true ? {...policy, mode: 'read-only'} : policy;
  };
  ctx.sandboxPolicy.resolve = resolve;

  function remember(session, record) {
    if (session) active.set(session, record);
    const id = session?.id ?? record.sessionId;
    if (typeof id === 'string' && id) {
      record.sessionId = id;
      bySessionId.set(id, record);
      if (bySessionId.size > 256) {
        const oldest = bySessionId.keys().next().value;
        if (oldest !== id) bySessionId.delete(oldest);
      }
    }
    return record;
  }

  function lookupRecord(session) {
    if (!session) return undefined;
    const direct = active.get(session);
    if (direct) return direct;
    if (typeof session.id === 'string' && session.id && bySessionId.has(session.id)) {
      const stored = bySessionId.get(session.id);
      active.set(session, stored);
      return stored;
    }
    return undefined;
  }

  function ensureRecordForId(sessionId) {
    const existing = bySessionId.get(sessionId);
    if (existing) return existing;
    const session = ctx.get?.('sessions')?.get?.(sessionId);
    if (!session) return null;
    const resolved = resolveTurnPolicy(session, [], null, null);
    const record = {
      sessionId,
      turn: null,
      readonly: resolved.readonly,
      mode: resolved.mode,
      reasonCode: resolved.reasonCode,
      matched: resolved.matched,
      sourceTurn: resolved.sourceTurn,
      needsClarification: resolved.needsClarification,
      manualOverride: resolved.manualOverride,
      guided: false,
      conflictSteered: false,
      readLocalFiles: false,
      taintedByUntrusted: false,
      profileConflict: false,
      availableTools: [],
      allowedTools: [],
      sandboxMode: null,
      consecutiveDenials: 0,
      loopStopped: false,
      lastDeniedTool: null,
    };
    return remember(session, record);
  }

  const controller = {
    getStatus(sessionId) {
      const record = ensureRecordForId(sessionId);
      return snapshotStatus(sessionId, record);
    },
    setManualMode(sessionId, readonly) {
      const session = ctx.get?.('sessions')?.get?.(sessionId);
      const existing = ensureRecordForId(sessionId);
      const record = existing ?? {
        sessionId,
        turn: null,
        guided: false,
        conflictSteered: false,
        readLocalFiles: false,
        taintedByUntrusted: false,
        availableTools: [],
        allowedTools: [],
        sandboxMode: null,
      };
      record.readonly = readonly;
      record.mode = readonly ? 'read-only' : 'writable';
      record.manualOverride = readonly ? 'read-only' : 'writable';
      record.reasonCode = readonly ? 'manual_readonly' : 'manual_writable';
      record.matched = null;
      record.needsClarification = false;
      record.consecutiveDenials = 0;
      record.loopStopped = false;
      record.lastDeniedTool = null;
      record.conflictSteered = false;
      if (!readonly) {
        record.profileConflict = false;
      } else if (record.availableTools?.length) {
        const availability = evaluateToolAvailability(record.availableTools, record.sandboxMode);
        record.allowedTools = availability.allowedTools;
        record.profileConflict = availability.conflict;
      }
      remember(session, record);
      return snapshotStatus(sessionId, record);
    },
  };

  let restoreAssemble = () => {};
  if (typeof ctx.inject === 'function') {
    ctx.inject(['typert'], ui => {
      new RequestPolicyRpc(ui, controller);
    });
    ctx.inject(['systemPrompt'], spCtx => {
      const sp = spCtx.systemPrompt;
      if (!sp || typeof sp.assemble !== 'function') return;
      const originalAssemble = sp.assemble;
      const wrappedAssemble = async function(context = {}) {
        const result = await originalAssemble.call(this, context);
        const session = context?.agent?.session;
        if (session && Array.isArray(result?.tools)) {
          observedTools.set(session, result.tools.map(t => t?.name).filter(Boolean));
        }
        return result;
      };
      sp.assemble = wrappedAssemble;
      const undo = () => {
        if (sp.assemble === wrappedAssemble) sp.assemble = originalAssemble;
      };
      restoreAssemble = undo;
      spCtx.effect(() => undo);
    });
  }

  const before = ctx.on('agent/pre-step', async (payload, next) => {
    const session = payload.agent?.session;
    if (!session) return next();
    let record = lookupRecord(session);
    const hasHuman = (payload.messages ?? []).some(message => humanText(message));
    if (!record || record.turn !== payload.turn) {
      const resolved = resolveTurnPolicy(session, payload.messages, record, payload.turn);
      record = remember(session, {
        sessionId: session.id ?? record?.sessionId ?? null,
        turn: payload.turn,
        readonly: resolved.readonly,
        mode: resolved.mode,
        reasonCode: resolved.reasonCode,
        matched: resolved.matched,
        sourceTurn: resolved.sourceTurn,
        needsClarification: resolved.needsClarification,
        manualOverride: resolved.manualOverride,
        guided: false,
        conflictSteered: false,
        readLocalFiles: false,
        taintedByUntrusted: false,
        profileConflict: false,
        availableTools: [],
        allowedTools: [],
        sandboxMode: null,
        consecutiveDenials: 0,
        loopStopped: false,
        lastDeniedTool: null,
      });
    } else if (hasHuman) {
      const resolved = resolveTurnPolicy(session, payload.messages, record, payload.turn);
      record.readonly = resolved.readonly;
      record.mode = resolved.mode;
      record.reasonCode = resolved.reasonCode;
      record.matched = resolved.matched;
      record.sourceTurn = resolved.sourceTurn;
      record.needsClarification = resolved.needsClarification;
      record.manualOverride = resolved.manualOverride;
      if (!resolved.readonly) {
        record.profileConflict = false;
        record.consecutiveDenials = 0;
        record.loopStopped = false;
        record.conflictSteered = false;
        record.lastDeniedTool = null;
      }
    }

    const sandboxMode = getShellSandboxMode(payload.agent, ctx);
    record.sandboxMode = sandboxMode ?? null;
    const toolNames = getModelToolNames(payload.agent, ctx, observedTools);
    const availability = evaluateToolAvailability(toolNames, sandboxMode);
    if (availability.known) {
      record.availableTools = availability.availableTools;
      record.allowedTools = availability.allowedTools;
      record.profileConflict = record.readonly && availability.conflict;
    } else if (!record.readonly) {
      record.profileConflict = false;
    }

    if (record.readonly) {
      const maxDenials = (record.profileConflict || record.lastDeniedTool === 'run_code') ? 2 : 3;
      if (record.consecutiveDenials >= maxDenials) {
        record.loopStopped = true;
        return {kind: 'reject'};
      }
    }

    const decision = await next();
    if (!record.readonly || decision?.kind !== 'enter') return decision;

    if (record.consecutiveDenials >= 1 && (record.profileConflict || record.lastDeniedTool === 'run_code') && !record.conflictSteered) {
      record.conflictSteered = true;
      const steer = createUserMessage({
        source: {kind: name, form: 'read-only-conflict'},
        content: [{type: 'text', text: buildConflictSteering(record)}],
      });
      return {...decision, messages: [...(decision.messages ?? []), steer]};
    }

    if (record.guided || !decision.messages?.length) return decision;
    record.guided = true;
    const form = record.needsClarification
      ? 'read-only-clarification'
      : (record.profileConflict ? 'read-only-conflict' : 'read-only');
    return {
      ...decision,
      messages: [
        createUserMessage({source: {kind: name, form}, content: [{type: 'text', text: buildStepGuidance(record, availability)}]}),
        ...decision.messages,
      ],
    };
  }, {prepend: true});

  const restricted = exec => lookupRecord(exec.agent?.session)?.readonly === true;

  function recordDenial(record, exec) {
    if (!record) return;
    record.consecutiveDenials = (record.consecutiveDenials ?? 0) + 1;
    record.lastDeniedTool = exec.name;
    if (exec.name === 'run_code' && (!record.allowedTools || record.allowedTools.length === 0)) {
      record.profileConflict = true;
      if (!record.availableTools?.includes('run_code')) {
        record.availableTools = [...(record.availableTools ?? []), 'run_code'];
      }
    }
  }

  const guard = ctx.tools.guard(exec => {
    const record = lookupRecord(exec.agent?.session);
    if (record && outboundNetworkTools.has(exec.name) && record.taintedByUntrusted && record.readLocalFiles) {
      return `EGRESS_TAINT_BLOCKED: исходящий сетевой вызов ${exec.name} заблокирован после чтения локальных файлов и недоверенного внешнего контента в одном ходе.`;
    }
    if (!restricted(exec)) return;
    if (exec.arguments?.sandbox_permissions) {
      recordDenial(record, exec);
      return 'READ_ONLY_REQUEST: расширение прав запрещено текущим запросом пользователя.';
    }
    if (networkReadTools.has(exec.name)) {
      recordDenial(record, exec);
      return `READ_ONLY_REQUEST: сетевой инструмент ${exec.name} заблокирован в режиме только для чтения для предотвращения утечки локальных данных.`;
    }
    if (localReadTools.has(exec.name)) return;
    if (shellTools.has(exec.name)) {
      // Shell aliases are provided by the agent preset, not the root scope.
      const sandboxMode = getShellSandboxMode(exec.agent, ctx);
      if (sandboxMode !== undefined && sandboxMode !== 'danger-full-access') return;
      recordDenial(record, exec);
      return 'READ_ONLY_REQUEST: команда требует доступной песочницы чтения.';
    }
    recordDenial(record, exec);
    const reason = record ? describeReason(record) : 'read-only';
    if (exec.name === 'run_code' || record?.profileConflict) {
      return `READ_ONLY_REQUEST: инструмент ${exec.name} недоступен в режиме «только чтение» (${reason}). В текущем профиле нет разрешённых инструментов для этого режима — не повторяй вызов и объясни конфликт пользователю.`;
    }
    const allowed = record?.allowedTools ?? [];
    if (allowed.length > 0) {
      return `READ_ONLY_REQUEST: инструмент ${exec.name} может записывать файлы (${reason}). Используй только разрешённые инструменты чтения: ${allowed.slice(0, 8).join(', ')}.`;
    }
    return `READ_ONLY_REQUEST: инструмент ${exec.name} может записывать файлы. Используй чтение или команду PowerShell без записи.`;
  });

  const around = ctx.on('tools/execute', (exec, next) => execution.run(restricted(exec), async () => {
    const result = await next();
    const record = lookupRecord(exec.agent?.session);
    if (record) {
      if (!result?.isError) record.consecutiveDenials = 0;
      if (localDataSources.has(exec.name)) record.readLocalFiles = true;
      if (untrustedContentSources.has(exec.name)) record.taintedByUntrusted = true;
    }
    return result;
  }));

  const end = ctx.on('session/event', (session, event) => {
    // Keep sticky readonly state across turns; only clear per-turn taint and step flags.
    if (event.type === 'turn/end') {
      const record = lookupRecord(session);
      if (record) {
        record.guided = false;
        record.conflictSteered = false;
        record.readLocalFiles = false;
        record.taintedByUntrusted = false;
        record.consecutiveDenials = 0;
      }
    }
  });

  ctx.effect(() => () => {
    before(); guard(); around(); end(); restoreAssemble();
    if (ctx.sandboxPolicy.resolve === resolve) ctx.sandboxPolicy.resolve = originalResolve;
  });
}
