import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {Context} from '@deepseek-ai/cordis';
import {TypertRegistry} from '@deepseek-ai/dsh-typert-registry';
import {TypertGatewayService} from '@deepseek-ai/dsh-api-gateway';
import {
  analyzeRequestIntent,
  requestIntent,
  resolveTurnPolicy,
  evaluateToolAvailability,
  REQUEST_POLICY_REMOTE_METHODS,
  apply as applyRequestPolicy,
} from './index.mjs';

function userMsg(text) {
  return {role: 'user', source: {kind: 'user'}, content: [{type: 'text', text}]};
}

test('requestIntent distinguishes technical read-only terms from user directives', () => {
  // Exact reproduction from the bug report
  assert.equal(requestIntent('Создай заметку о настройках контейнера.'), 'writable');
  assert.equal(
    requestIntent('Создай заметку о настройках контейнера. В описании упоминается read-only rootfs.'),
    'writable',
  );

  // Additional technical / subject-matter mentions must not trigger read-only
  assert.equal(requestIntent('Объясни, что такое read-only rootfs и read-only mount.'), undefined);
  assert.equal(requestIntent('Настрой контейнер с read-only filesystem и read-only volume.'), undefined);
  assert.equal(requestIntent('Добавь поле только для чтения в схему формы.'), 'writable');
  assert.equal(requestIntent('В описании упоминается режим только для чтения у контейнера.'), undefined);
  assert.equal(requestIntent('Update the docs about read-only replicas and read-only fields.'), 'writable');
  assert.equal(requestIntent('Explain `do not modify files` option'), undefined);
  assert.equal(requestIntent("Explain 'no edits' flag"), undefined);

  // Explicit opt-out phrases must disable read-only (previously unreachable dead code)
  assert.equal(requestIntent('Выключи read-only'), 'writable');
  assert.equal(requestIntent('disable read-only'), 'writable');
  assert.equal(requestIntent('Отключи режим только для чтения'), 'writable');
  assert.equal(analyzeRequestIntent('Выключи read-only').reasonCode, 'explicit_disable_readonly');
  // Negated opt-out must NOT disable read-only
  assert.equal(requestIntent('Не выключай read-only'), 'read-only');

  // Explicit user read-only directives must remain enforced
  for (const prompt of [
    'Work in "read-only" please',
    'read-only please',
    'read-only inspection',
    'Посмотри репозиторий без правок',
    'Только чтение, посмотри конфиг',
    'Работай в режиме только для чтения',
    "Don't touch the repo, just inspect",
    "Don't touch the files",
    'No edits',
    'Ничего не меняй',
  ]) {
    assert.equal(requestIntent(prompt), 'read-only', `expected read-only for: ${prompt}`);
  }
});

test('mixed write and read-only directive is classified as ambiguous and asks for clarification fail-closed', async t => {
  const analysis = analyzeRequestIntent('Создай заметку, но ничего не меняй на диске.');
  assert.equal(analysis.intent, 'ambiguous');
  assert.equal(analysis.reasonCode, 'ambiguous_mixed_intent');

  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const guards = [];
  ctx.provide('tools', {guard(fn) { guards.push(fn); return () => {}; }});
  ctx.provide('sandboxPolicy', {resolve: () => ({mode: 'workspace-write'})});
  await ctx.plugin({name: 'ghostmetal-request-policy', inject: ['tools', 'sandboxPolicy'], apply: applyRequestPolicy});

  const session = {id: 's-ambig', snapshotEvents: () => []};
  const agent = {session, ctx: {get: k => (k === 'shell' ? {sandboxMode: 'workspace-write'} : undefined)}};
  const decision = await ctx.serial(
    'agent/pre-step',
    {agent, turn: 1, messages: [userMsg('Создай заметку, но ничего не меняй на диске.')]},
    async () => ({kind: 'enter', messages: [userMsg('Создай заметку, но ничего не меняй на диске.')]}),
  );

  assert.equal(decision.kind, 'enter');
  assert.equal(decision.messages[0].source.form, 'read-only-clarification');
  assert.match(decision.messages[0].content[0].text, /CLARIFICATION REQUIRED/i);
  // Fail-closed until clarified: mutating tools remain blocked
  assert.match(guards[0]({agent, name: 'write', arguments: {}}), /READ_ONLY_REQUEST/);
  assert.equal(guards[0]({agent, name: 'ask_user_question', arguments: {}}), undefined);
});

test('PTC profile with only run_code detects zero-tool conflict and stops repeated blocked calls', async t => {
  assert.equal(evaluateToolAvailability(['run_code'], 'danger-full-access').conflict, true);
  assert.equal(evaluateToolAvailability(['run_code'], 'workspace-write').conflict, true);
  assert.equal(evaluateToolAvailability(['read', 'write'], 'danger-full-access').conflict, false);
  assert.equal(evaluateToolAvailability(['PowerShell', 'write'], 'danger-full-access').conflict, true);

  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const guards = [];
  const systemPrompt = {
    async assemble(_context) {
      return {sections: [], contexts: [], variables: {}, tools: [{name: 'run_code'}]};
    },
  };
  ctx.provide('tools', {guard(fn) { guards.push(fn); return () => {}; }});
  ctx.provide('sandboxPolicy', {resolve: () => ({mode: 'danger-full-access'})});
  ctx.provide('systemPrompt', systemPrompt);
  await ctx.plugin({name: 'ghostmetal-request-policy', inject: ['tools', 'sandboxPolicy'], apply: applyRequestPolicy});

  const session = {id: 's-ptc', snapshotEvents: () => []};
  const agent = {session, ctx: {get: k => (k === 'shell' ? {sandboxMode: 'danger-full-access'} : undefined)}};

  // Step 1: systemPrompt.assemble exposes only run_code
  await systemPrompt.assemble({agent});
  const step1 = await ctx.serial(
    'agent/pre-step',
    {agent, turn: 1, messages: [userMsg('Посмотри репозиторий без правок')]},
    async () => ({kind: 'enter', messages: [userMsg('Посмотри репозиторий без правок')]}),
  );
  assert.equal(step1.kind, 'enter');
  assert.equal(step1.messages[0].source.form, 'read-only-conflict');
  assert.match(step1.messages[0].content[0].text, /zero permitted tools/i);
  assert.doesNotMatch(step1.messages[0].content[0].text, /Use a bounded shell command/i);

  // Denial #1: run_code is blocked without misleading PowerShell recommendation
  const denial1 = guards[0]({agent, name: 'run_code', arguments: {code: '1+1'}});
  assert.match(denial1, /READ_ONLY_REQUEST/);
  assert.match(denial1, /нет разрешённых инструментов/i);
  assert.doesNotMatch(denial1, /PowerShell/i);

  // Step 2: steering message instructs model to stop calling tools and explain conflict
  const step2 = await ctx.serial(
    'agent/pre-step',
    {agent, turn: 1, messages: []},
    async () => ({kind: 'enter', messages: []}),
  );
  assert.equal(step2.kind, 'enter');
  assert.equal(step2.messages.at(-1).source.form, 'read-only-conflict');
  assert.match(step2.messages.at(-1).content[0].text, /STOP CALLING BLOCKED TOOLS/i);

  // Denial #2: stubborn model calls run_code again
  const denial2 = guards[0]({agent, name: 'run_code', arguments: {code: '2+2'}});
  assert.match(denial2, /READ_ONLY_REQUEST/);

  // Step 3: circuit breaker rejects the step immediately instead of looping 38 times
  const step3 = await ctx.serial(
    'agent/pre-step',
    {agent, turn: 1, messages: []},
    async () => ({kind: 'enter', messages: []}),
  );
  assert.deepEqual(step3, {kind: 'reject'});

  // Explicit read-only constraint stays intact on the next neutral follow-up turn
  ctx.emit('session/event', session, {type: 'turn/end'});
  await systemPrompt.assemble({agent});
  const nextTurn = await ctx.serial(
    'agent/pre-step',
    {agent, turn: 2, messages: [userMsg('А теперь покажи структуру')]},
    async () => ({kind: 'enter', messages: [userMsg('А теперь покажи структуру')]}),
  );
  assert.equal(nextTurn.kind, 'enter');
  assert.equal(nextTurn.messages[0].source.form, 'read-only-conflict');
  assert.match(guards[0]({agent, name: 'run_code', arguments: {}}), /READ_ONLY_REQUEST/);
});

test('gmRequestPolicy owner-only RPC exposes status, reason, conflict and allows manual write override', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const guards = [];
  const session = {
    id: 's-rpc',
    snapshotEvents: () => [
      {type: 'turn/start', data: {turn: 1}},
      {type: 'user/message', data: userMsg('Только чтение, посмотри конфиг')},
    ],
  };
  const systemPrompt = {
    async assemble() {
      return {sections: [], contexts: [], variables: {}, tools: [{name: 'run_code'}]};
    },
  };
  ctx.provide('remoteAccess', {decide() { return {kind: 'allow'}; }});
  ctx.provide('tools', {guard(fn) { guards.push(fn); return () => {}; }});
  ctx.provide('sandboxPolicy', {resolve: () => ({mode: 'danger-full-access'})});
  ctx.provide('systemPrompt', systemPrompt);
  ctx.provide('sessions', {get: id => (id === 's-rpc' ? session : undefined)});
  await ctx.plugin(TypertRegistry);
  await ctx.plugin(TypertGatewayService, {});
  await ctx.plugin({name: 'ghostmetal-request-policy', inject: ['tools', 'sandboxPolicy'], apply: applyRequestPolicy});

  const owner = {id: 'owner', ctx, principal: {kind: 'owner'}, interactions: 'none', signal: new AbortController().signal};
  const outsider = {...owner, id: 'remote', principal: {kind: 'fixture-remote'}};

  // Non-owner must be rejected on all RPC methods
  for (const method of REQUEST_POLICY_REMOTE_METHODS) {
    const args = method === 'status'
      ? {args: {sessionId: 's-rpc'}}
      : {args: {sessionId: 's-rpc', readonly: false}};
    await assert.rejects(
      ctx.typertGateway.invoke({namespace: 'gmRequestPolicy', method, args, peer: outsider}),
      /OWNER_REQUIRED/,
    );
  }

  // Initial status reconstructed from session history
  const initial = await ctx.typertGateway.invoke({
    namespace: 'gmRequestPolicy',
    method: 'status',
    args: {args: {sessionId: 's-rpc'}},
    peer: owner,
  });
  assert.equal(initial.readonly, true);
  assert.equal(initial.mode, 'read-only');
  assert.equal(initial.matched, 'только чтение');
  assert.equal(initial.sourceTurn, 1);

  // Live PTC turn updates profileConflict and availableTools
  const agent = {session, ctx: {get: k => (k === 'shell' ? {sandboxMode: 'danger-full-access'} : undefined)}};
  await systemPrompt.assemble({agent});
  await ctx.serial(
    'agent/pre-step',
    {agent, turn: 1, messages: [userMsg('Только чтение, посмотри конфиг')]},
    async () => ({kind: 'enter', messages: [userMsg('Только чтение, посмотри конфиг')]}),
  );
  const conflictStatus = await ctx.typertGateway.invoke({
    namespace: 'gmRequestPolicy',
    method: 'status',
    args: {args: {sessionId: 's-rpc'}},
    peer: owner,
  });
  assert.equal(conflictStatus.profileConflict, true);
  assert.deepEqual(conflictStatus.availableTools, ['run_code']);
  assert.deepEqual(conflictStatus.allowedTools, []);

  // Clicking "Разрешить запись" switches mode to writable and survives neutral follow-up turns
  const cleared = await ctx.typertGateway.invoke({
    namespace: 'gmRequestPolicy',
    method: 'setMode',
    args: {args: {sessionId: 's-rpc', readonly: false}},
    peer: owner,
  });
  assert.equal(cleared.readonly, false);
  assert.equal(cleared.mode, 'writable');
  assert.equal(cleared.manualOverride, 'writable');
  assert.equal(guards[0]({agent, name: 'run_code', arguments: {}}), undefined);

  // Neutral follow-up must NOT resurrect old turn-1 read-only from session history
  await ctx.serial(
    'agent/pre-step',
    {agent, turn: 2, messages: [userMsg('Продолжи с этим файлом')]},
    async () => ({kind: 'enter', messages: [userMsg('Продолжи с этим файлом')]}),
  );
  assert.equal(guards[0]({agent, name: 'run_code', arguments: {}}), undefined);

  // A new explicit read-only directive re-enables read-only
  await ctx.serial(
    'agent/pre-step',
    {agent, turn: 3, messages: [userMsg('Теперь снова только чтение')]},
    async () => ({kind: 'enter', messages: [userMsg('Теперь снова только чтение')]}),
  );
  assert.match(guards[0]({agent, name: 'run_code', arguments: {}}), /READ_ONLY_REQUEST/);
});

test('request-policy client indicator displays status, reason, conflict and triggers setMode on button click', async () => {
  const pkg = JSON.parse(await fs.readFile(new URL('./package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.exports['./client'], './client.js');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'));

  let loaded;
  const registrations = [];
  const rpcCalls = [];
  const statusState = {
    sessionId: 'session-ptc',
    readonly: true,
    mode: 'read-only',
    reasonCode: 'explicit_readonly',
    matched: 'без правок',
    sourceTurn: 1,
    manualOverride: null,
    profileConflict: true,
    availableTools: ['run_code'],
    allowedTools: [],
    sandboxMode: 'danger-full-access',
    consecutiveDenials: 2,
    loopStopped: true,
    lastDeniedTool: 'run_code',
  };

  let stateIdx = 0;
  const states = [statusState, false, '', false];
  const React = {
    createElement: (type, props, ...children) => ({type, props: props ?? {}, children}),
    useState: init => [stateIdx < states.length ? states[stateIdx++] : init, () => {}],
    useRef: init => ({current: init}),
    useEffect: () => {},
    useCallback: fn => fn,
    useSyncExternalStore: (_sub, get) => get(),
  };

  const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    window: {__ModuleLoader__: {load: value => { loaded = value; }}},
    document: {documentElement: {lang: 'ru'}},
  });
  assert.ok(loaded?.factory);

  loaded.factory(() => React).apply({
    slots: {
      inject: (_name, fn) => fn(),
      register: (options, component) => registrations.push({options, component}),
    },
    connection: {
      rpc: {
        call: async (...args) => {
          rpcCalls.push(args);
          return {ok: true, value: {...statusState, readonly: false, mode: 'writable', manualOverride: 'writable', profileConflict: false, loopStopped: false}};
        },
      },
    },
  });

  const entry = registrations.find(r => r.options.name === 'conversation.input.dock');
  assert.ok(entry, 'PolicyBanner must register in conversation.input.dock');

  const tree = entry.component({sessionId: 'session-ptc', useSession: sel => sel({running: false, pendingSubmissions: []})});
  assert.ok(tree);
  assert.equal(tree.props['data-gm-request-policy'], 'true');
  assert.equal(tree.props['data-conflict'], 'true');

  const collectText = node => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    return collectText(node.children ?? []);
  };
  const findByProp = (node, key, val) => {
    if (!node || typeof node !== 'object') return null;
    if (node.props?.[key] === val) return node;
    for (const child of (node.children ?? []).flat()) {
      const hit = findByProp(child, key, val);
      if (hit) return hit;
    }
    return null;
  };

  const renderedText = collectText(tree);
  assert.match(renderedText, /Только чтение · конфликт профиля/);
  assert.match(renderedText, /без правок/);
  assert.match(renderedText, /run_code/);
  assert.match(renderedText, /Повторные заблокированные вызовы остановлены/);

  const allowBtn = findByProp(tree, 'data-gm-request-policy-action', 'allow-writes');
  assert.ok(allowBtn, 'Allow writes button must be rendered');
  assert.match(collectText(allowBtn), /Разрешить запись/);

  await allowBtn.props.onClick();
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0][1], 'gmRequestPolicy/setMode');
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls[0][2])), {
    args: {args: {sessionId: 'session-ptc', readonly: false}},
  });

  // Writable session without recent manual clear renders nothing
  stateIdx = 0;
  states[0] = {...statusState, readonly: false, mode: 'writable', profileConflict: false, loopStopped: false};
  const emptyTree = entry.component({sessionId: 'session-ptc', useSession: () => false});
  assert.equal(emptyTree, null);
});

test('resolveTurnPolicy preserves turn numbers when reconstructing from session history', () => {
  const session = {
    snapshotEvents: () => [
      {type: 'turn/start', data: {turn: 3}},
      {type: 'user/message', data: userMsg('Посмотри репозиторий без правок')},
    ],
  };
  const resolved = resolveTurnPolicy(session, [userMsg('Покажи второй файл')], null, 4);
  assert.equal(resolved.readonly, true);
  assert.equal(resolved.matched, 'без правок');
  assert.equal(resolved.sourceTurn, 3);
});
