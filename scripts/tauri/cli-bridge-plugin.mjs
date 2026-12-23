import { randomUUID } from 'node:crypto';
import net from 'node:net';

export const name = 'ghostmetal-cli-bridge';
export const inject = ['sessionController', 'agents', 'sessions', 'llm', 'approval'];

const COMMAND_NAMES = {
  goal: '@deepseek-ai/dsh-command-goal',
  plan: '@deepseek-ai/dsh-plan-mode',
  compact: '@deepseek-ai/dsh-command-compact',
  permission: '@deepseek-ai/dsh-permission-presets',
};

export function resolveBuiltinCommandLine(text, descriptors = []) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed.startsWith('/')) return undefined;
  const sep = trimmed.search(/\s/u);
  const token = sep === -1 ? trimmed.slice(1) : trimmed.slice(1, sep);
  const exact = descriptors.find((d) => d.name === token);
  let descriptor = exact;
  if (!descriptor) {
    const aliasDefId = COMMAND_NAMES[token];
    if (aliasDefId) {
      descriptor = descriptors.find((d) => d.definitionId === aliasDefId);
    }
  }
  if (!descriptor) return undefined;
  const rawInput = sep === -1 ? '' : trimmed.slice(sep).replace(/^[^\S \t\r\n]/u, ' ');
  if (descriptor.definitionId === COMMAND_NAMES.compact && sep === -1) return `/${descriptor.name}`;
  if (descriptor.definitionId === COMMAND_NAMES.permission) return `/${descriptor.name}${rawInput}`;
  if (descriptor.definitionId === COMMAND_NAMES.plan || descriptor.definitionId === COMMAND_NAMES.goal) {
    return `/${descriptor.name}${rawInput}`;
  }
  return undefined;
}

const DEFAULT_PERMISSION_OPTIONS = [
  {
    name: 'workspace-write',
    label: 'workspace-write',
    description: 'Write inside the workspace and permitted temporary directories; wider retries require approval.',
    sandbox: 'workspace-write',
    approval: 'ask',
  },
  {
    name: 'read-only',
    label: 'read-only',
    description: 'Read files without modifying the workspace.',
    sandbox: 'read-only',
    approval: 'ask',
  },
  {
    name: 'danger-full-access',
    label: 'danger-full-access',
    description: 'Full file access without approval prompts.',
    sandbox: 'danger-full-access',
    approval: 'never',
  },
];

function normalizePermissionOptions(permSvc) {
  if (!permSvc || typeof permSvc.catalog !== 'function') {
    return { defaultPreset: 'workspace-write', options: DEFAULT_PERMISSION_OPTIONS };
  }
  const catalog = permSvc.catalog() ?? {};
  const rawOptions = Array.isArray(catalog.options) ? catalog.options : [];
  const options = rawOptions.map((opt) => {
    const key = typeof opt?.value === 'string' && opt.value
      ? opt.value
      : (typeof opt?.name === 'string' ? opt.name : '');
    let spec = null;
    if (key && typeof permSvc.resolve === 'function') {
      try { spec = permSvc.resolve(key); } catch {}
    }
    return {
      name: key,
      label: typeof opt?.name === 'string' && opt.name ? opt.name : key,
      description: typeof opt?.description === 'string'
        ? opt.description
        : (typeof spec?.description === 'string' ? spec.description : ''),
      sandbox: typeof spec?.sandbox === 'string'
        ? spec.sandbox
        : (typeof opt?.sandbox === 'string' ? opt.sandbox : ''),
      approval: typeof spec?.approval === 'string'
        ? spec.approval
        : (typeof opt?.approval === 'string' ? opt.approval : ''),
    };
  }).filter((opt) => opt.name);
  return {
    defaultPreset: typeof catalog.defaultPreset === 'string' ? catalog.defaultPreset : 'workspace-write',
    options: options.length > 0 ? options : DEFAULT_PERMISSION_OPTIONS,
  };
}

export function cleanSessionTitle(raw, maxChars = 64) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  const budget = Math.max(1, maxChars - 3);
  return `${chars.slice(0, budget).join('').trimEnd()}...`;
}

export function extractLoggedSessionTitle(records) {
  if (!Array.isArray(records)) return null;
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i];
    const ev = rec?.event ?? rec;
    if (ev?.type === 'session/title') {
      const title = cleanSessionTitle(ev?.data?.title, 80);
      if (title) return title;
    }
  }
  return null;
}

export function extractFirstUserMessageText(records) {
  if (!Array.isArray(records)) return null;
  for (const rec of records) {
    const ev = rec?.event ?? rec;
    if (ev?.type !== 'user/message') continue;
    const sourceKind = ev?.data?.source?.kind;
    if (sourceKind && sourceKind !== 'user') continue;
    const content = ev?.data?.content;
    if (!Array.isArray(content)) continue;
    const parts = [];
    for (const block of content) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        parts.push(block.text);
      }
    }
    const title = cleanSessionTitle(parts.join(' '), 64);
    if (title) return title;
  }
  return null;
}

export function resolveSessionTitle(item) {
  if (!item || typeof item !== 'object') return null;
  const direct = cleanSessionTitle(item.title, 80);
  if (direct) return direct;
  const projTitle = cleanSessionTitle(item.projections?.values?.title, 80);
  if (projTitle) return projTitle;
  const rawSessionTitle = item.projections?.values?.sessionTitle;
  const projSessionTitle = cleanSessionTitle(
    typeof rawSessionTitle === 'string' ? rawSessionTitle : rawSessionTitle?.title,
    80,
  );
  if (projSessionTitle) return projSessionTitle;
  const firstInput = cleanSessionTitle(item.projections?.values?.titleInput?.first?.text, 64);
  if (firstInput) return firstInput;
  return null;
}

function serializeError(error) {
  if (!error) return { code: 'CLI_BRIDGE_ERROR', message: 'Unknown error' };
  const code = typeof error.code === 'string' && error.code ? error.code : 'CLI_BRIDGE_ERROR';
  const message = error instanceof Error ? error.message : String(error);
  return { code, message };
}

async function createAskCancelledError() {
  try {
    const mod = await import('@deepseek-ai/dsh-user-questions');
    if (mod && typeof mod.UserQuestionError === 'function') {
      return new mod.UserQuestionError('The user dismissed the CLI question', 'ASK_CANCELLED');
    }
  } catch {}
  return Object.assign(new Error('The user dismissed the CLI question'), {
    name: 'UserQuestionError',
    code: 'ASK_CANCELLED',
  });
}

export function createCliBridge(ctx, { port, token, host = '127.0.0.1' }) {
  const socket = net.createConnection({ host, port });
  let connected = false;
  let closed = false;
  let buffer = '';
  const pendingServerRequests = new Map();
  const lifetime = new AbortController();

  function sendFrame(payload) {
    if (closed || socket.destroyed) return false;
    try {
      socket.write(JSON.stringify(payload) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  function sendEvent(event, extra = {}) {
    sendFrame({ type: 'event', event, ...extra });
  }

  function rejectPendingRequests(reason) {
    for (const [id, entry] of pendingServerRequests.entries()) {
      pendingServerRequests.delete(id);
      entry.cleanup?.();
      entry.reject(new Error(reason));
    }
  }

  function sendServerRequest(method, params, signal) {
    if (closed || !connected || socket.destroyed) {
      return Promise.reject(new Error('CLI_BRIDGE_DISCONNECTED'));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error('CLI_REQUEST_ABORTED'));
    }
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!pendingServerRequests.has(id)) return;
        pendingServerRequests.delete(id);
        reject(new Error('CLI_REQUEST_ABORTED'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      pendingServerRequests.set(id, {
        resolve,
        reject,
        cleanup: () => signal?.removeEventListener('abort', onAbort),
      });
      if (!sendFrame({ type: 'server_request', id, method, params })) {
        pendingServerRequests.delete(id);
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('CLI_BRIDGE_WRITE_FAILED'));
      }
    });
  }

  async function handleRequest(msg) {
    const id = msg.id;
    const method = msg.method;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
    try {
      const result = await dispatchRequest(method, params);
      sendFrame({ type: 'response', id, ok: true, result });
    } catch (error) {
      sendFrame({ type: 'response', id, ok: false, error: serializeError(error) });
    }
  }

  async function dispatchRequest(method, params) {
    const signal = lifetime.signal;
    switch (method) {
      case 'ping':
        return {
          ok: true,
          cwd: process.cwd(),
          hasAccount: Boolean(ctx.get('gmAccount')),
          hasCommands: Boolean(ctx.get('commands')),
        };

      case 'session/create': {
        const cwd = typeof params.cwd === 'string' && params.cwd.trim() ? params.cwd : process.cwd();
        const req = { cwd };
        if (typeof params.sessionId === 'string' && params.sessionId.trim()) {
          req.sessionId = params.sessionId.trim();
        }
        return await ctx.sessionController.create(req);
      }

      case 'session/list': {
        const limit = Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 200) : 50;
        const listed = await ctx.sessionController.list({}, signal);
        const items = Array.isArray(listed?.items) ? [...listed.items] : [];
        items.sort((a, b) => Number(b?.updatedAt ?? b?.createdAt ?? 0) - Number(a?.updatedAt ?? a?.createdAt ?? 0));
        const sliced = items.slice(0, limit);
        const titleSvc = ctx.get?.('sessionTitle');
        let coldLookups = 0;
        const normalizedItems = [];
        for (const item of sliced) {
          let title = resolveSessionTitle(item);
          const isBlank = Boolean(item?.blank);
          if (!title && !isBlank && item?.sessionId) {
            const live = ctx.sessions?.get?.(item.sessionId);
            if (live) {
              try {
                title = cleanSessionTitle(titleSvc?.read?.(live)?.title, 80);
              } catch {}
              if (!title && Array.isArray(live.events)) {
                title = extractLoggedSessionTitle(live.events) || extractFirstUserMessageText(live.events);
              }
            }
            if (!title && coldLookups < 12) {
              coldLookups++;
              try {
                const page = await ctx.sessionController.events({
                  address: { kind: 'session', sessionId: item.sessionId },
                  maxMessages: 10,
                }, signal);
                const records = Array.isArray(page?.records) ? page.records : [];
                title = extractLoggedSessionTitle(records) || extractFirstUserMessageText(records);
              } catch {}
            }
          }
          normalizedItems.push({ ...item, title, blank: isBlank });
        }
        return { items: normalizedItems };
      }

      case 'session/resume': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        const resolved = await ctx.sessionController.resolveAgent(sessionId);
        if (resolved && 'error' in resolved) throw resolved.error;
        const maxMessages = Number.isInteger(params.maxMessages) && params.maxMessages > 0
          ? Math.min(params.maxMessages, 250)
          : 100;
        const page = await ctx.sessionController.events({
          address: { kind: 'session', sessionId },
          maxMessages,
        }, signal);
        const records = Array.isArray(page?.records) ? page.records : [];
        let title = extractLoggedSessionTitle(records);
        if (!title) {
          const live = ctx.sessions?.get?.(sessionId);
          if (live) {
            try {
              title = cleanSessionTitle(ctx.get?.('sessionTitle')?.read?.(live)?.title, 80);
            } catch {}
          }
        }
        if (!title) {
          title = extractFirstUserMessageText(records);
        }
        return {
          sessionId,
          title,
          history: records,
        };
      }

      case 'session/prompt': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        const text = typeof params.text === 'string' ? params.text : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        if (!text.trim()) throw new Error('PROMPT_TEXT_REQUIRED');
        const commands = ctx.get('commands');
        if (text.trim().startsWith('/') && commands) {
          const resolved = await ctx.sessionController.resolveAgent(sessionId);
          if (resolved && 'error' in resolved) throw resolved.error;
          const agent = resolved.agent;
          const line = resolveBuiltinCommandLine(text, commands.list(agent));
          if (line !== undefined) {
            const execution = await commands.execute(agent, line, [], signal);
            if (!execution) throw new Error('COMMAND_UNAVAILABLE');
            return { kind: 'command', execution };
          }
        }
        const mode = params.delivery === 'steer' ? 'steer' : 'queue';
        const receipt = await ctx.sessionController.prompt({
          sessionId,
          requestId: randomUUID(),
          content: [{ type: 'text', text }],
          mode,
        }, signal);
        return { kind: 'prompt', receipt };
      }

      case 'session/permissions': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        const resolved = await ctx.sessionController.resolveAgent(sessionId);
        if (resolved && 'error' in resolved) throw resolved.error;
        const agent = resolved.agent;
        const permSvc = ctx.get?.('permissionPresets');
        const normalized = normalizePermissionOptions(permSvc);
        const current = permSvc && typeof permSvc.current === 'function'
          ? String(permSvc.current(agent.session) ?? normalized.defaultPreset)
          : normalized.defaultPreset;
        return {
          current,
          defaultPreset: normalized.defaultPreset,
          options: normalized.options,
        };
      }

      case 'session/setPermission': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        const preset = typeof params.preset === 'string' ? params.preset.trim() : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        if (!preset) throw new Error('PERMISSION_PRESET_REQUIRED');
        const resolved = await ctx.sessionController.resolveAgent(sessionId);
        if (resolved && 'error' in resolved) throw resolved.error;
        const agent = resolved.agent;
        const permSvc = ctx.get?.('permissionPresets');
        if (permSvc && typeof permSvc.apply === 'function') {
          const validNames = Array.isArray(permSvc.names) ? permSvc.names : null;
          if (validNames && !validNames.includes(preset)) {
            throw new Error(`UNKNOWN_PERMISSION_PRESET: ${preset} (available: ${validNames.join(', ')})`);
          }
          permSvc.apply(agent.session, preset, (policy) => {
            ctx.approval.setPolicy(agent, policy);
          });
          const active = typeof permSvc.current === 'function'
            ? String(permSvc.current(agent.session) ?? preset)
            : preset;
          return { preset: active, text: `Permission preset set to ${active}` };
        }
        const commands = ctx.get?.('commands');
        if (!commands || typeof commands.execute !== 'function') {
          throw new Error('PERMISSION_SERVICE_UNAVAILABLE');
        }
        const line = resolveBuiltinCommandLine(`/permission ${preset}`, commands.list(agent));
        if (!line) throw new Error('PERMISSION_COMMAND_UNAVAILABLE');
        const execution = await commands.execute(agent, line, [], signal);
        return { preset, text: execution?.text || `Permission preset set to ${preset}`, execution };
      }

      case 'session/command': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        const rawLine = typeof params.line === 'string' ? params.line.trim() : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        if (!rawLine.startsWith('/')) throw new Error('SLASH_COMMAND_REQUIRED');
        const resolved = await ctx.sessionController.resolveAgent(sessionId);
        if (resolved && 'error' in resolved) throw resolved.error;
        const agent = resolved.agent;
        const commands = ctx.get?.('commands');
        if (!commands || typeof commands.execute !== 'function') {
          throw new Error('COMMANDS_UNAVAILABLE');
        }
        const line = resolveBuiltinCommandLine(rawLine, commands.list(agent));
        if (!line) {
          throw new Error(`UNKNOWN_OR_UNSUPPORTED_COMMAND: ${rawLine}`);
        }
        const execution = await commands.execute(agent, line, [], signal);
        if (!execution) throw new Error('COMMAND_UNAVAILABLE');
        return { kind: 'command', line, execution };
      }

      case 'session/cancel': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        if (!sessionId) throw new Error('SESSION_ID_REQUIRED');
        return ctx.sessionController.cancel({ sessionId });
      }

      case 'session/models':
        return await ctx.sessionController.modelCatalog();

      case 'session/selectModel': {
        const sessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
        const provider = typeof params.provider === 'string' ? params.provider.trim() : '';
        const model = typeof params.model === 'string' ? params.model.trim() : '';
        if (!sessionId || !provider || !model) throw new Error('MODEL_SELECTION_INVALID');
        const req = { sessionId, provider, model };
        if (typeof params.reasoningEffort === 'string' && params.reasoningEffort.trim()) {
          req.reasoningEffort = params.reasoningEffort.trim();
        }
        return await ctx.sessionController.selectModel(req);
      }

      case 'account/status':
      case 'account/refresh':
      case 'account/login':
      case 'account/logout':
      case 'account/startBrowserLogin':
      case 'account/pollBrowserLogin':
      case 'account/cancelBrowserLogin': {
        const account = ctx.get('gmAccount');
        if (!account) throw new Error('GM_ACCOUNT_UNAVAILABLE');
        const fnName = method.split('/')[1];
        if (typeof account[fnName] !== 'function') throw new Error(`UNKNOWN_ACCOUNT_METHOD: ${method}`);
        if (fnName === 'login') return await account.login({ key: params.key });
        if (fnName === 'pollBrowserLogin') return await account.pollBrowserLogin({ sessionId: params.sessionId });
        return await account[fnName]();
      }

      case 'shutdown': {
        setTimeout(() => {
          try { process.kill(process.pid, 'SIGTERM'); } catch { process.exit(0); }
        }, 25).unref();
        return { ok: true };
      }

      default:
        throw new Error(`UNKNOWN_CLI_BRIDGE_METHOD: ${method}`);
    }
  }

  function handleLine(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'request' && msg.id !== undefined && typeof msg.method === 'string') {
      void handleRequest(msg);
      return;
    }
    if (msg.type === 'reply' && msg.id !== undefined) {
      const pending = pendingServerRequests.get(msg.id);
      if (!pending) return;
      pendingServerRequests.delete(msg.id);
      pending.cleanup?.();
      if (msg.ok === false) {
        pending.reject(new Error(msg.error?.message || 'CLI_REPLY_ERROR'));
      } else {
        pending.resolve(msg.result);
      }
    }
  }

  socket.setEncoding('utf8');
  socket.on('connect', () => {
    connected = true;
    sendFrame({ type: 'hello', token });
  });
  socket.on('data', (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      handleLine(line);
    }
  });
  socket.on('error', () => {
    connected = false;
    rejectPendingRequests('CLI_BRIDGE_SOCKET_ERROR');
  });
  socket.on('close', () => {
    connected = false;
    rejectPendingRequests('CLI_BRIDGE_SOCKET_CLOSED');
  });

  const disposers = [];
  disposers.push(ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    sendEvent('assistant.stream', {
      sessionId: String(agent.session.id),
      frame,
    });
  }));
  disposers.push(ctx.on('session/event', (session, event) => {
    sendEvent('session.event', {
      sessionId: String(session.id),
      data: event,
    });
  }));
  disposers.push(ctx.on('agent/status', ({ agent, status }) => {
    sendEvent('session.status', {
      sessionId: String(agent.session.id),
      status,
    });
  }));
  disposers.push(ctx.on('agent/error', ({ agent, error }) => {
    sendEvent('session.error', {
      sessionId: String(agent.session.id),
      message: error instanceof Error ? error.message : String(error),
    });
  }));

  disposers.push(ctx.on('approval/request', async (request, next) => {
    if (closed || !connected || socket.destroyed) return next();
    const signal = request.signal
      ? AbortSignal.any([request.signal, lifetime.signal])
      : lifetime.signal;
    try {
      const result = await sendServerRequest('approval/request', {
        sessionId: String(request.agent.session.id),
        toolName: request.toolName,
        ...(request.callId === undefined ? {} : { callId: request.callId }),
        ...(request.reason === undefined ? {} : { reason: request.reason }),
      }, signal);
      const outcome = result?.outcome;
      if (outcome === 'allowed-once' || outcome === 'rejected' || outcome === 'cancelled') {
        return outcome;
      }
      return 'cancelled';
    } catch {
      return 'cancelled';
    }
  }));

  disposers.push(ctx.on('user-questions/request', async (request, next) => {
    if (closed || !connected || socket.destroyed) return next();
    const sessionId = request.agent ? String(request.agent.session.id) : '';
    const requestId = randomUUID();
    const signal = request.signal
      ? AbortSignal.any([request.signal, lifetime.signal])
      : lifetime.signal;
    try {
      const result = await sendServerRequest('user-question/ask', {
        requestId,
        sessionId,
        questions: request.questions,
      }, signal);
      if (result?.cancelled === true) {
        throw await createAskCancelledError();
      }
      if (Array.isArray(result?.answers)) {
        return { answers: result.answers };
      }
      throw await createAskCancelledError();
    } catch (error) {
      if (error?.name === 'UserQuestionError') throw error;
      throw await createAskCancelledError();
    }
  }));

  function dispose() {
    if (closed) return;
    closed = true;
    lifetime.abort(new Error('CLI bridge disposed'));
    rejectPendingRequests('CLI_BRIDGE_DISPOSED');
    while (disposers.length > 0) {
      try { disposers.pop()?.(); } catch {}
    }
    try { socket.destroy(); } catch {}
  }

  return { dispose, socket };
}

export function apply(ctx) {
  const portRaw = process.env.GM_CLI_BRIDGE_PORT;
  const token = typeof process.env.GM_CLI_BRIDGE_TOKEN === 'string'
    ? process.env.GM_CLI_BRIDGE_TOKEN.trim()
    : '';
  delete process.env.GM_CLI_BRIDGE_TOKEN;
  delete process.env.GM_CLI_BRIDGE_PORT;

  const port = Number(portRaw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || !token) {
    return;
  }

  const bridge = createCliBridge(ctx, { port, token });
  ctx.effect(() => () => bridge.dispose(), 'ghostmetal-cli-bridge:dispose');
}
