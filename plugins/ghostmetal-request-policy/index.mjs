import {AsyncLocalStorage} from 'node:async_hooks';
import {createUserMessage} from '@deepseek-ai/dsh-llm';

export const name = 'ghostmetal-request-policy';
export const inject = ['tools', 'sandboxPolicy'];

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

function humanText(message) {
  if (message?.role !== 'user' || message.source?.kind !== 'user') return '';
  return (message.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
}

// Only direct human prose can establish this policy. Fenced code blocks and
// blockquotes supplied by plugins or pasted documents cannot grant access.
export function requestIntent(text) {
  const prose = String(text).replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/(?<![\p{L}\p{N}])'[^'\n]{1,400}'(?![\p{L}\p{N}])/gu, '')
    .replace(/^(?:\s*>.*)$/gm, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  const mutation = '(?:редактируй|изменяй|меняй|записывай|создавай|пиши|сохраняй|удаляй|трогай|перезаписывай|вноси)';
  const infinitive = '(?:редактировать|изменять|менять|записывать|создавать|писать|сохранять|удалять|трогать|перезаписывать)';
  const files = '(?:(?:мои|моих|свои|своих|никакие|никаких|новые|новых|служебные|служебных|временные|временных|исходный|исходные|исходных|этот|эту|ничего)\\s*)*(?:файл(?:ы|ов|а|у|ом|е)?|документ(?:ы|ов|а|у|ом|е)?|папк(?:а|у|и|е|ой)|папок|каталог(?:а|и|ов|у|е)?|код|репозиторий|проект|диск|изменения|правки)(?![\\p{L}\\p{N}_])';
  const readonly = new RegExp('(?:ничего\\s+не\\s+' + mutation + '|не\\s+' + mutation + '\\s+(?:ничего|' + files + ')'
    + '|без\\s+(?:создания|изменения|изменений|редактирования|записи|удаления|правок|модификаций)(?:\\s+' + files + ')?'
    + '|не\\s+(?:создавая|изменяя|редактируя|записывая|удаляя)(?:\\s+' + files + ')?'
    + '|никаких\\s+(?:изменений|правок|записей|модификаций)(?:\\s+(?:на\\s+диске|в\\s+файлах|в\\s+документах|в\\s+проекте|в\\s+коде))?'
    + '|ни\\s+один\\s+' + files + '\\s+не\\s+' + mutation
    + '|не\\s+(?:нужно|надо|следует)\\s+' + infinitive + '\\s+' + files
    + '|' + files + '\\s+' + infinitive + '\\s+не\\s+(?:нужно|надо|следует)'
    + '|только\\s+(?:чтение|для\\s+чтения)|режим\\s+только\\s+для\\s+чтения'
    + '|(?:do\\s+not|don[\'’]t|never)\\s+(?:create|write|modify|edit|delete|change|touch)\\s+(?:anything|(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?|repo|repository|project|code|workspace))(?![\\p{L}\\p{N}_])'
    + '|(?:without|avoid)\\s+(?:creating|writing|modifying|editing|deleting|changing|touching)\\s+(?:anything|(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?|repo|repository|project|code|workspace))(?![\\p{L}\\p{N}_])'
    + '|\\bno\\s+(?:edits?|writes?|changes?|modifications?)\\b'
    + '|\\bread[- ]only\\b)', 'iu').test(prose);
  if (readonly) return 'read-only';
  if (/(?:^|[.!?]\s*)(?:создай|запиши|сохрани|измени|отредактируй|удали|исправь|добавь|обнови|разреши\s+запись|выключи\s+read[- ]only|create|write|save|edit|modify|delete|fix|update|allow\s+writes?|disable\s+read[- ]only)(?=\s|[.!?,]|$)/iu.test(prose)) return 'writable';
  return undefined;
}

export function turnPolicy(session, messages, previousReadonly = false) {
  const supplied = (messages ?? []).map(humanText).filter(Boolean);
  const fresh = supplied.at(-1) ?? '';
  const explicit = requestIntent(fresh);
  if (explicit) return explicit === 'read-only';
  if (previousReadonly) return true;
  // Walk session history to preserve an active read-only directive across
  // follow-up turns until the human explicitly authorizes writes.
  const history = [...(session?.snapshotEvents?.() ?? []).filter(event => event.type === 'user/message').map(event => humanText(event.data)), ...supplied.slice(0, -1)];
  for (let i = history.length - 1; i >= 0; i--) {
    const text = history[i];
    if (!text || text === fresh) continue;
    const prior = requestIntent(text);
    if (prior) return prior === 'read-only';
  }
  return false;
}

export function apply(ctx) {
  const active = new WeakMap();
  const execution = new AsyncLocalStorage();
  const originalResolve = ctx.sandboxPolicy.resolve;
  const resolve = function(request = {}) {
    const policy = originalResolve.call(this, request);
    return execution.getStore() === true ? {...policy, mode:'read-only'} : policy;
  };
  ctx.sandboxPolicy.resolve = resolve;

  const before = ctx.on('agent/pre-step', async (payload, next) => {
    const session = payload.agent?.session;
    if (!session) return next();
    let record = active.get(session);
    const prevReadonly = record?.readonly === true;
    if (!record || record.turn !== payload.turn) {
      record = {
        turn: payload.turn,
        readonly: turnPolicy(session, payload.messages, prevReadonly),
        guided: false,
        readLocalFiles: false,
        taintedByUntrusted: false,
      };
      active.set(session, record);
    } else if ((payload.messages ?? []).some(message => humanText(message))) {
      record.readonly = turnPolicy(session, payload.messages, prevReadonly);
    }
    const decision = await next();
    if (!record.readonly || record.guided || decision?.kind !== 'enter' || !decision.messages?.length) return decision;
    record.guided = true;
    return {...decision, messages:[createUserMessage({source:{kind:name,form:'read-only'},content:[{type:'text',text:guidance}]}),...decision.messages]};
  }, {prepend:true});
  const restricted = exec => active.get(exec.agent?.session)?.readonly === true;
  const guard = ctx.tools.guard(exec => {
    const record = active.get(exec.agent?.session);
    if (record && outboundNetworkTools.has(exec.name) && record.taintedByUntrusted && record.readLocalFiles) {
      return `EGRESS_TAINT_BLOCKED: исходящий сетевой вызов ${exec.name} заблокирован после чтения локальных файлов и недоверенного внешнего контента в одном ходе.`;
    }
    if (!restricted(exec)) return;
    if (exec.arguments?.sandbox_permissions) return 'READ_ONLY_REQUEST: расширение прав запрещено текущим запросом пользователя.';
    if (networkReadTools.has(exec.name)) {
      return `READ_ONLY_REQUEST: сетевой инструмент ${exec.name} заблокирован в режиме только для чтения для предотвращения утечки локальных данных.`;
    }
    if (localReadTools.has(exec.name)) return;
    if (shellTools.has(exec.name)) {
      // Shell aliases are provided by the agent preset, not the root scope.
      const shell = exec.agent?.ctx ? exec.agent.ctx.get('shell') : ctx.shell;
      if (shell?.sandboxMode !== undefined && shell.sandboxMode !== 'danger-full-access') return;
      return 'READ_ONLY_REQUEST: команда требует доступной песочницы чтения.';
    }
    return `READ_ONLY_REQUEST: инструмент ${exec.name} может записывать файлы. Используй чтение или команду PowerShell без записи.`;
  });
  const around = ctx.on('tools/execute', (exec, next) => execution.run(restricted(exec), async () => {
    const result = await next();
    const record = active.get(exec.agent?.session);
    if (record) {
      if (localDataSources.has(exec.name)) record.readLocalFiles = true;
      if (untrustedContentSources.has(exec.name)) record.taintedByUntrusted = true;
    }
    return result;
  }));
  const end = ctx.on('session/event', (session, event) => {
    // Keep sticky readonly state across turns; only clear per-turn taint flags.
    if (event.type === 'turn/end') {
      const record = active.get(session);
      if (record) {
        record.guided = false;
        record.readLocalFiles = false;
        record.taintedByUntrusted = false;
      }
    }
  });
  ctx.effect(() => () => {
    before(); guard(); around(); end();
    if (ctx.sandboxPolicy.resolve === resolve) ctx.sandboxPolicy.resolve = originalResolve;
  });
}
