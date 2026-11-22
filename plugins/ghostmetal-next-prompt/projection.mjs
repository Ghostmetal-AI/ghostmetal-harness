// Derived, bounded read model. Never changes session events or model context.
export const KEY = 'gmNextPrompt';
export const cut = (value, length) => String(value ?? '').slice(0, length);
export function redact(value) {
  return String(value ?? '').replace(/\b(?:gm1_|sk[-_]|ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9._-]+/g, '[REDACTED]')
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
    .replace(/((?:api[_ -]?key|password|passwd|пароль|access[_ -]?token)\s*[:=]\s*)[^\r\n,;]+/gi, '$1[REDACTED]');
}
export function contentText(content, limit = 2600) {
  let result = '';
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type !== 'text' || typeof part.text !== 'string') continue;
    // Preserve the conclusion too; long source excerpts are only context for a hint.
    const text = part.text.length > limit ? part.text.slice(0, limit / 2) + '\n[…]\n' + part.text.slice(-limit / 2) : part.text;
    result += (result ? '\n' : '') + text;
    if (result.length >= limit) break;
  }
  return redact(result).slice(0, limit).trim();
}
export function init() {
  return { turn: -1, recent: [], constraints: [], answer: '', user: '', view: { turn: -1, seq: -1, ready: false, context: null } };
}
export function fold(state, event) {
  const data = event.data ?? {};
  switch (event.type) {
    case 'turn/start': return { ...state, turn: data.turn, answer: '', user: '', view: { turn: data.turn, seq: event.seq, ready: false, context: null } };
    case 'user/message': {
      if (data.source?.kind !== 'user') return state;
      const text = contentText(data.content);
      if (!text) return state;
      const negatives = text.split(/(?<=[.!?])\s+|\n/u).filter(x => /(?:^|\s)(?:не\s|нельзя|без\s|do not\b|don't\b|never\b)/iu.test(x)).map(x => cut(x, 280));
      const constraints = [...new Set([...state.constraints, ...negatives])].slice(-6);
      return { ...state, user: text, constraints, recent: [...state.recent, { role: 'user', text }].slice(-4) };
    }
    case 'assistant/message': {
      const message = data.message;
      if (message?.content?.some(p => p.type === 'tool-call')) return state;
      const answer = contentText(message?.content);
      return answer ? { ...state, answer } : state;
    }
    case 'turn/end': {
      if (data.turn !== state.turn) return state;
      const ready = data.reason?.kind === 'completed' && !!state.user && !!state.answer;
      const next = { ...state, recent: state.answer ? [...state.recent, { role: 'assistant', text: state.answer }].slice(-4) : state.recent };
      return { ...next, view: { turn: state.turn, seq: event.seq, ready, context: ready ? contextOf(next) : null } };
    }
    default: return state;
  }
}
export function contextOf(state) {
  return { recent: state.recent, constraints: state.constraints };
}
export function definition(z) {
  const recent = z.array(z.object({ role: z.enum(['user','assistant']), text: z.string().max(2600) })).max(4);
  const constraints = z.array(z.string().max(280)).max(6);
  const view = z.object({ turn: z.number().int(), seq: z.number().int(), ready: z.boolean(), context: z.object({recent,constraints}).nullable() });
  const state = z.object({ turn: z.number().int(), recent, constraints, answer: z.string().max(2600), user: z.string().max(2600), view });
  return { key: KEY, stateVersion: 1, stateSchema: state, init, apply: fold, wire: { viewSchema: view, view: s => s.view } };
}
