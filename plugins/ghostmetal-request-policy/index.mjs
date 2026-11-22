import {AsyncLocalStorage} from 'node:async_hooks';
import {createUserMessage} from '@deepseek-ai/dsh-llm';

export const name = 'ghostmetal-request-policy';
export const inject = ['tools', 'sandboxPolicy'];

const readTools = new Set([
  'read', 'read_image', 'glob', 'grep', 'skill', 'load_workspace_dependencies',
  'workspace_search', 'web_search_local',
  'memory_search', 'memory_list', 'memory_status', 'evidence_search', 'lessons_search',
  'artifact_status', 'assurance_status', 'quality_runtime', 'get_goal',
  'job_list', 'job_output', 'list_agents', 'team_task_get', 'team_task_list',
  'web_fetch', 'web_search', 'web_read_page', 'read_mcp_resource',
  'list_mcp_resources', 'list_mcp_resource_templates', 'image_models', 'image_quote',
  'ask_user_question', 'todo_write',
]);
const shellTools = new Set(['pwsh', 'bash', 'Bash']);
const continuation = /^(?:а\s+)?(?:(?:теперь|снова|пожалуйста)[,\s]+)*(?:проверь|перепроверь|повтори|продолжай|продолжи|дальше|ещ[ёе]\s+раз|again|continue|retry|recheck)(?=\s|[.!?,]|$)/iu;
export const guidance = 'The current task explicitly forbids writing files. Read and compute without creating, editing, deleting or moving files, including temporary scripts and reports. Use a bounded shell command that reads inputs and prints results to stdout; respect the shell and sandbox actually available on this platform. Use only verified installed tools and interpreters. Do not work around a denied action through another tool or permission escalation. Finish with the observed result; never substitute an intention for execution.';

function humanText(message) {
  if (message?.role !== 'user' || message.source?.kind !== 'user') return '';
  return (message.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('\n');
}

// Only direct human prose can establish this policy. Quoted documents, code,
// attached text and recalled history supplied by plugins cannot grant access.
export function requestIntent(text) {
  const prose = String(text).replace(/```[\s\S]*?```/g, '')
    .replace(/^(?:\s*>.*)$/gm, '').replace(/«[^»]*»|"[^"\n]*"/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  const mutation = '(?:редактируй|изменяй|меняй|записывай|создавай|пиши|сохраняй|удаляй|трогай|перезаписывай)';
  const infinitive = '(?:редактировать|изменять|менять|записывать|создавать|писать|сохранять|удалять|трогать|перезаписывать)';
  const files = '(?:(?:мои|моих|свои|своих|никакие|никаких|новые|новых|служебные|служебных|временные|временных|исходный|исходные|исходных|этот|эту)\\s+)*(?:файл(?:ы|ов|а|у|ом|е)?|документ(?:ы|ов|а|у|ом|е)?|папк(?:а|у|и|е|ой)|папок|каталог(?:а|и|ов|у|е)?|код)(?![\\p{L}\\p{N}_])';
  const readonly = new RegExp('(?:ничего\\s+не\\s+' + mutation + '|не\\s+' + mutation + '\\s+' + files
    + '|без\\s+(?:создания|изменения|редактирования|записи|удаления)\\s+' + files
    + '|не\\s+(?:создавая|изменяя|редактируя|записывая|удаляя)\\s+' + files
    + '|никаких\\s+(?:изменений|записей|модификаций)\\s+(?:на\\s+диске|в\\s+файлах|в\\s+документах)'
    + '|ни\\s+один\\s+' + files + '\\s+не\\s+' + mutation
    + '|не\\s+(?:нужно|надо|следует)\\s+' + infinitive + '\\s+' + files
    + '|' + files + '\\s+' + infinitive + '\\s+не\\s+(?:нужно|надо|следует)'
    + '|только\\s+чтение|режим\\s+только\\s+для\\s+чтения'
    + '|(?:do\\s+not|don[\'’]t|never)\\s+(?:create|write|modify|edit|delete|touch)\\s+(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?)(?![\\p{L}\\p{N}_])'
    + '|(?:without|avoid)\\s+(?:creating|writing|modifying|editing|deleting|touching)\\s+(?:(?:the|a|any|temporary|new|existing)\\s+)*(?:files?|directories|directory|folders?|documents?)(?![\\p{L}\\p{N}_])'
    + '|read[- ]only\\s+(?:task|mode))', 'iu').test(prose);
  if (readonly) return 'read-only';
  if (/(?:^|[.!?]\s*)(?:создай|запиши|сохрани|измени|отредактируй|удали|исправь|добавь|обнови|create|write|save|edit|modify|delete|fix|update)(?=\s|[.!?,]|$)/iu.test(prose)) return 'writable';
  return undefined;
}

export function turnPolicy(session, messages) {
  const supplied = (messages ?? []).map(humanText).filter(Boolean);
  const fresh = supplied.at(-1) ?? '';
  const explicit = requestIntent(fresh);
  if (explicit) return explicit === 'read-only';
  // A new ordinary task keeps normal permissions. A short continuation can
  // retain the last task's restriction without making it a permanent preset.
  if (!continuation.test(fresh.trim())) return false;
  const history = [...(session.snapshotEvents?.() ?? []).filter(event => event.type === 'user/message').map(event => humanText(event.data)), ...supplied.slice(0, -1)];
  for (let i = history.length - 1; i >= 0; i--) {
    const text = history[i];
    if (!text || text === fresh) continue;
    const prior = requestIntent(text);
    if (prior) return prior === 'read-only';
    if (!continuation.test(text.trim())) return false;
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
    if (!record || record.turn !== payload.turn) {
      record = {turn:payload.turn, readonly:turnPolicy(session, payload.messages), guided:false};
      active.set(session, record);
    } else if ((payload.messages ?? []).some(message => humanText(message))) {
      record.readonly = turnPolicy(session, payload.messages);
    }
    const decision = await next();
    if (!record.readonly || record.guided || decision?.kind !== 'enter' || !decision.messages?.length) return decision;
    record.guided = true;
    return {...decision, messages:[createUserMessage({source:{kind:name,form:'read-only'},content:[{type:'text',text:guidance}]}),...decision.messages]};
  }, {prepend:true});
  const restricted = exec => active.get(exec.agent?.session)?.readonly === true;
  const guard = ctx.tools.guard(exec => {
    if (!restricted(exec)) return;
    if (exec.arguments?.sandbox_permissions) return 'READ_ONLY_REQUEST: расширение прав запрещено текущим запросом пользователя.';
    if (readTools.has(exec.name)) return;
    if (shellTools.has(exec.name)) {
      // Shell aliases are provided by the agent preset, not the root scope.
      const shell = exec.agent?.ctx ? exec.agent.ctx.get('shell') : ctx.shell;
      if (shell?.sandboxMode !== undefined) return;
      return 'READ_ONLY_REQUEST: команда требует доступной песочницы чтения.';
    }
    return `READ_ONLY_REQUEST: инструмент ${exec.name} может записывать файлы. Используй чтение или команду PowerShell без записи.`;
  });
  const around = ctx.on('tools/execute', (exec, next) => execution.run(restricted(exec), next));
  const end = ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end') active.delete(session);
  });
  ctx.effect(() => () => {
    before(); guard(); around(); end();
    if (ctx.sandboxPolicy.resolve === resolve) ctx.sandboxPolicy.resolve = originalResolve;
  });
}
