import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { apply } from './index.js';

test('ghostmetal-brand client registers canonical Obsidian Matte plate mark, outlined wordmark, 3D monolith, and PlateWaves without DOM', async () => {
  const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
  for (const retired of ['#8fd3ff', '#5fe3e8', '#0a0e12', '#171a1b', '#1b1e20', '#252a2c']) {
    assert.ok(!source.toLowerCase().includes(retired), `Retired color ${retired} must not appear`);
  }
  let loaded;
  const registrations = new Map();
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useRef: v => ({ current: v }),
    useEffect: () => {},
  };
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load: value => { loaded = value; } } } });
  assert.ok(loaded?.factory);
  const plugin = loaded.factory(dep => { assert.equal(dep, 'react'); return React; });
  const finish = v => { if (v?.next) for (const _ of v) {} return v; };
  plugin.apply({
    slots: {
      inject: (_name, fn) => finish(fn()),
      register: (opts, comp) => { registrations.set(opts.name, comp); return () => {}; },
    },
  });
  assert.ok(registrations.has('sidebar.brand.mark'));
  assert.ok(registrations.has('sidebar.brand.name'));
  assert.ok(registrations.has('conversation.hero.brand.mark'));
  assert.ok(registrations.has('conversation.hero.frame'));

  const markTree = registrations.get('sidebar.brand.mark')({ size: 24 });
  assert.equal(markTree.type, 'svg');
  assert.equal(markTree.props.viewBox, '0 0 40 40');
  assert.equal(markTree.children[0].props.d, 'M0 0H40V40H0Z M12 10H21V30H12Z');

  const nameTree = registrations.get('sidebar.brand.name')();
  assert.equal(nameTree.type, 'svg');
  assert.equal(nameTree.props.viewBox, '0 -714 9183 740');

  const heroTree = registrations.get('conversation.hero.brand.mark')({ size: 34 });
  assert.equal(heroTree.type, 'span');
  assert.ok(heroTree.props.className.includes('gm-brand-hero-mark'));
  assert.ok(heroTree.props.className.includes('gm-hero-mark-box'));
  assert.equal(heroTree.children[0].type, 'svg');
  assert.equal(heroTree.children[0].props.viewBox, '0 0 40 40');

  const frameTree = registrations.get('conversation.hero.frame')({ hero: true, children: 'body' });
  assert.equal(frameTree.props.className, 'gm-hero-waves-layer');
  assert.equal(frameTree.children[0].props['data-gm-plate-waves'], 'true');
  assert.equal(frameTree.children[0].props.className, 'gm-hero-waves-wrap');

  const quietFrame = registrations.get('conversation.hero.frame')({ hero: false, children: 'body' });
  assert.equal(quietFrame.children[0].props.className, 'gm-hero-waves-wrap is-quiet');
});

test('ghostmetal-brand client enforces EN (default) and RU only, scrubs DeepSeek/DSH strings, and replaces legacy >_ icons', async () => {
  const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
  let loaded;
  const disposers = [];
  const mounted = [];

  const makeSvg = (viewBox, hasBlue, hasSmallPath) => {
    const attrs = new Map([['viewBox', viewBox]]);
    return {
      innerHTML: '',
      getAttribute: k => attrs.get(k),
      setAttribute: (k, v) => attrs.set(k, v),
      querySelector: sel => {
        if (hasBlue && sel.includes('#679EFE')) return { tag: 'path' };
        if (hasSmallPath && sel.includes('M3 4L7 8L3 12')) return { tag: 'path' };
        return null;
      },
    };
  };
  const bigTerminalSvg = makeSvg('0 0 36 36', true, false);
  const smallTerminalSvg = makeSvg('0 0 16 16', false, true);
  const unrelatedSvg = makeSvg('0 0 36 36', false, false);

  const fakeDocument = {
    title: 'DeepSeek Harness 0.2',
    documentElement: {},
    head: { appendChild: el => mounted.push(el) },
    getElementById: () => null,
    createElement: tag => ({ tag, id: '', dataset: {}, textContent: '', remove() { const i = mounted.indexOf(this); if (i >= 0) mounted.splice(i, 1); } }),
    querySelectorAll: sel => {
      if (sel.includes('0 0 36 36')) return [bigTerminalSvg, unrelatedSvg];
      if (sel.includes('0 0 16 16')) return [smallTerminalSvg];
      return [];
    },
  };

  // Mock LocaleRuntime matching @deepseek-ai/dsh-client-locale shape
  const locale = {
    catalog: new Map([
      ['zh', { id: 'zh', label: '中文', fallback: 'en' }],
      ['en', { id: 'en', label: 'English' }],
      ['ja', { id: 'ja', label: '日本語', fallback: 'en' }],
      ['ru', { id: 'ru', label: 'Русский', fallback: 'en' }],
    ]),
    dicts: new Map([
      ['common', new Map([['en', { 'brand.localBuild': 'DSH Local Build' }], ['ru', { 'brand.localBuild': 'Локальная сборка DSH' }]])],
      ['conversation', new Map([['en', { 'hero.headline': 'Into the Unknown' }], ['ru', { 'hero.headline': 'В неизвестность' }]])],
      ['chat', new Map([['en', { 'chat.deepDiving': 'Deep diving', 'chat.deepDivingFor': 'Deep diving for {duration} ···' }], ['ru', { 'chat.deepDiving': 'Deep diving', 'chat.deepDivingFor': 'Deep diving for {duration} ···' }]])],
      ['settings.models', new Map([['en', { welcomeTitle: 'Preview Notice', welcomeBody: 'DeepSeek Harness 0.2', deepSeekAccount: 'DeepSeek Account' }]])],
    ]),
    provisional: 'ru',
    preference: undefined,
    snapshot: { active: 'ru', locales: [], revision: 0 },
    getSnapshot() { return this.snapshot; },
    resolveActive() { return this.preference ?? this.provisional; },
    publishCatalog() {
      const active = this.resolveActive();
      this.snapshot = { active, locales: [...this.catalog.values()], revision: this.snapshot.revision + 1 };
    },
    publish(active, _changed, locales) {
      this.snapshot = { active, locales: locales ?? [...this.catalog.values()], revision: this.snapshot.revision + 1 };
    },
    addLanguage(input) { this.catalog.set(input.id, input); return () => {}; },
    register(ns, dicts) {
      const m = new Map();
      for (const [k, v] of Object.entries(dicts)) m.set(k, v);
      this.dicts.set(ns, m);
      return () => {};
    },
  };

  const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) };
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load: value => { loaded = value; } } },
    document: fakeDocument,
  });
  const plugin = loaded.factory(() => React);
  const finish = v => { if (v?.next) for (const _ of v) {} return v; };
  plugin.apply({
    effect: fn => { const d = fn(); if (d) disposers.push(d); },
    inject: (_deps, fn) => fn({ locale, effect: fn2 => { const d = fn2(); if (d) disposers.push(d); } }),
    slots: { inject: (_name, fn) => finish(fn()), register: () => () => {} },
  });

  // Stylesheet verified
  assert.equal(mounted.length, 1);
  assert.equal(mounted[0].id, 'gm-brand-theme');
  assert.ok(mounted[0].textContent.includes('--dsw-alias-bg-base: #111111;'));
  assert.ok(mounted[0].textContent.includes('--dsw-alias-button-primary-fill: #29ADEF;'));
  assert.ok(mounted[0].textContent.includes('--dsw-alias-state-error-primary: #FF5A1F;'));
  assert.ok(mounted[0].textContent.includes('--dsw-radius-sm: 6px;'));
  assert.ok(mounted[0].textContent.includes('--dsw-menu-backdrop-filter: none;'));

  // Strictly EN (default) and RU only
  assert.deepEqual([...locale.catalog.keys()], ['en', 'ru']);
  assert.equal(locale.getSnapshot().active, 'en', 'Default active locale must be English even when OS provisional is ru');
  locale.addLanguage({ id: 'fr', label: 'Français', fallback: 'en' });
  assert.deepEqual([...locale.catalog.keys()], ['en', 'ru'], 'Non-EN/RU languages must be blocked');

  // DeepSeek / DSH strings & whale puns scrubbed in existing and late-registered dicts
  assert.equal(locale.dicts.get('common').get('en')['brand.localBuild'], 'GhostMetal');
  assert.equal(locale.dicts.get('conversation').get('en')['hero.headline'], 'Private AI on our own hardware.');
  assert.equal(locale.dicts.get('conversation').get('ru')['hero.headline'], 'Приватный ИИ на нашем железе.');
  assert.equal(locale.dicts.get('chat').get('en')['chat.deepDiving'], 'Thinking');
  assert.equal(locale.dicts.get('chat').get('en')['chat.deepDivingFor'], 'Thinking for {duration}...');
  assert.equal(locale.dicts.get('chat').get('ru')['chat.deepDiving'], 'Думаю');
  assert.equal(locale.dicts.get('chat').get('ru')['chat.deepDivingFor'], 'Думаю {duration}...');
  assert.ok(!locale.dicts.get('settings.models').get('en').welcomeBody.includes('DeepSeek'));
  assert.ok(mounted[0].textContent.includes('_runningWhaleStill'));
  assert.ok(mounted[0].textContent.includes('--dsh-windows-content-radius: 0px'));
  locale.register('browser', { en: { err: 'Cannot open the DSH app itself. Keep $DSH_HOME.' } });
  assert.equal(locale.dicts.get('browser').get('en').err, 'Cannot open the GhostMetal app itself. Keep $DSH_HOME.');

  // DOM title & legacy >_ terminal icons replaced
  assert.equal(fakeDocument.title, 'GhostMetal Harness');
  assert.equal(bigTerminalSvg.getAttribute('data-gm-terminal-icon'), 'true');
  assert.equal(bigTerminalSvg.getAttribute('viewBox'), '0 0 24 24');
  assert.ok(bigTerminalSvg.innerHTML.includes('<rect'));
  assert.equal(smallTerminalSvg.getAttribute('data-gm-terminal-icon'), 'true');
  assert.equal(smallTerminalSvg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(unrelatedSvg.getAttribute('data-gm-terminal-icon'), undefined);

  for (const d of disposers) d();
  assert.equal(mounted.length, 0, 'Disposing effects must remove injected stylesheet');
});

test('ghostmetal-brand host plugin serves bundled woff2 fonts, favicons, and rejects traversal', async () => {
  const injections = [];
  const routes = new Map();
  const ctx = {
    on: (event, cb) => { if (event === 'webserver/index-inject') cb(injections); },
    inject: (deps, fn) => {
      assert.deepEqual(deps, ['webServer']);
      fn({
        webServer: { register: r => { routes.set(r.path, r); return () => {}; } },
        effect: () => {},
      });
    },
  };
  apply(ctx);
  assert.ok(injections.some(x => x.kind === 'style' && x.text.includes('/gm-brand/fonts/Archivo-latin.woff2')));
  assert.ok(injections.some(x => x.kind === 'style' && x.text.includes('/gm-brand/fonts/IBMPlexMono-cyrillic-400.woff2')));
  assert.ok(injections.some(x => x.kind === 'script' && x.text.includes('GhostMetal')));

  const fontRoute = routes.get('/gm-brand/fonts');
  assert.ok(fontRoute);
  const ok = await fontRoute.resource(new Request('http://127.0.0.1/gm-brand/fonts/Archivo-latin.woff2'));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'font/woff2');
  assert.ok((await ok.arrayBuffer()).byteLength > 10000);

  const traversal = await fontRoute.resource(new Request('http://127.0.0.1/gm-brand/fonts/../index.js'));
  assert.equal(traversal.status, 404);
  const missing = await fontRoute.resource(new Request('http://127.0.0.1/gm-brand/fonts/unknown.woff2'));
  assert.equal(missing.status, 404);

  for (const favPath of ['/favicon.svg', '/favicon-dark.svg', '/gm-brand/favicon.svg']) {
    const favRoute = routes.get(favPath);
    assert.ok(favRoute, `Missing favicon route ${favPath}`);
    const res = await favRoute.resource(new Request('http://127.0.0.1' + favPath));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    const svg = await res.text();
    assert.ok(svg.includes('M0 0H40V40H0Z M12 10H21V30H12Z'));
  }

  const workerRoute = routes.get('/gm-brand/waves-worker.js');
  assert.ok(workerRoute, 'Missing OffscreenCanvas waves worker route');
  const wRes = await workerRoute.resource(new Request('http://127.0.0.1/gm-brand/waves-worker.js'));
  assert.equal(wRes.status, 200);
  assert.ok(wRes.headers.get('content-type').includes('javascript'));
  assert.ok((await wRes.text()).includes('OffscreenCanvas'));
});

test('ghostmetal-brand selection auto-scrolls smoothly near upper border and sticky composer lower border', async () => {
  const source = await fs.readFile(new URL('./client.js', import.meta.url), 'utf8');
  let loaded;
  const listeners = new Map();
  const addListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  const removeListener = (type, fn) => listeners.get(type)?.delete(fn);
  const emit = (type, event) => { for (const fn of [...(listeners.get(type) ?? [])]) fn(event); };

  const composerEl = {
    nodeType: 1,
    getBoundingClientRect: () => ({ top: 620, bottom: 780, left: 0, right: 900, width: 900, height: 160 }),
    contains: node => node === composerEl || node === composerChild,
    closest: sel => (sel.includes('[data-composer-seat]') ? composerEl : null),
  };
  const composerChild = { nodeType: 1, parentElement: composerEl, closest: sel => composerEl.closest(sel) };
  const textNodeTop = { nodeType: 3, parentElement: null };
  const textNodeBottom = { nodeType: 3, parentElement: null };
  const flowEl = {
    nodeType: 1,
    getBoundingClientRect: () => ({ top: 80, bottom: 2000, left: 100, right: 800, width: 700, height: 1920 }),
    closest: () => null,
  };
  const scroller = {
    nodeType: 1,
    isConnected: true,
    scrollHeight: 2000,
    clientHeight: 700,
    scrollTop: 300,
    parentElement: null,
    hasAttribute: attr => attr === 'data-conversation-scroll',
    getBoundingClientRect: () => ({ top: 80, bottom: 780, left: 0, right: 900, width: 900, height: 700 }),
    querySelector: sel => (sel === '[data-composer-seat]' ? composerEl : sel === '[data-chat-flow]' ? flowEl : null),
    contains: node => node === scroller || node === transcriptNode || node === textNodeTop || node === textNodeBottom || node === composerEl || node === composerChild,
    closest: () => null,
  };
  const transcriptNode = {
    nodeType: 1,
    parentElement: scroller,
    closest: () => null,
  };
  textNodeTop.parentElement = transcriptNode;
  textNodeBottom.parentElement = transcriptNode;

  const extended = [];
  const selection = {
    rangeCount: 1,
    isCollapsed: false,
    anchorNode: textNodeTop,
    extend(node, offset) { extended.push({ node, offset }); },
  };

  let rafSeq = 0;
  const rafQueue = new Map();
  const fakeWindow = {
    innerHeight: 800,
    innerWidth: 900,
    __ModuleLoader__: { load: value => { loaded = value; } },
    addEventListener: addListener,
    removeEventListener: removeListener,
    getComputedStyle: el => ({ overflowY: el === scroller ? 'auto' : 'visible', userSelect: 'text' }),
  };
  const fakeDocument = {
    title: 'GhostMetal',
    hidden: false,
    documentElement: {},
    body: {},
    head: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({ id: '', dataset: {}, textContent: '', remove() {} }),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => selection,
    caretPositionFromPoint: (_x, y) => (y < 200 ? { offsetNode: textNodeTop, offset: 2 } : { offsetNode: textNodeBottom, offset: 11 }),
  };

  const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }) };
  vm.runInNewContext(source, {
    window: fakeWindow,
    document: fakeDocument,
    requestAnimationFrame: cb => { const id = ++rafSeq; rafQueue.set(id, cb); return id; },
    cancelAnimationFrame: id => { rafQueue.delete(id); },
  });
  const disposers = [];
  const plugin = loaded.factory(() => React);
  const finish = v => { if (v?.next) for (const _ of v) {} return v; };
  plugin.apply({
    effect: fn => { const d = fn(); if (d) disposers.push(d); },
    slots: { inject: (_name, fn) => finish(fn()), register: () => () => {} },
  });

  const runFrame = ts => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb(ts);
  };

  // 1. Drag downward into the lower edge zone above sticky composer (composer top = 620, zone starts at 564)
  emit('mousedown', { button: 0, clientX: 400, clientY: 300, target: transcriptNode });
  emit('mousemove', { buttons: 1, clientX: 400, clientY: 610, target: transcriptNode });
  assert.equal(rafQueue.size, 1, 'dragging near sticky composer top edge should schedule auto-scroll');
  runFrame(100);
  runFrame(116);
  assert.ok(scroller.scrollTop > 300, `expected scrollTop to increase, got ${scroller.scrollTop}`);
  assert.equal(extended.at(-1)?.node, textNodeBottom);

  // 2. Drag upward near upper border (scroller top = 80, zone ends at 136)
  const afterDown = scroller.scrollTop;
  emit('mousemove', { buttons: 1, clientX: 400, clientY: 70, target: transcriptNode });
  runFrame(132);
  runFrame(148);
  assert.ok(scroller.scrollTop < afterDown, `expected scrollTop to decrease, got ${scroller.scrollTop}`);
  assert.equal(extended.at(-1)?.node, textNodeTop);

  // 3. Releasing mouse stops scrolling cleanly
  emit('mouseup', {});
  assert.equal(rafQueue.size, 0, 'mouseup must cancel pending auto-scroll frame');

  // 4. Starting drag inside composer seat must never hijack transcript scroll
  const pinned = scroller.scrollTop;
  emit('mousedown', { button: 0, clientX: 400, clientY: 650, target: composerChild });
  emit('mousemove', { buttons: 1, clientX: 400, clientY: 70, target: composerChild });
  assert.equal(rafQueue.size, 0);
  assert.equal(scroller.scrollTop, pinned);

  for (const d of disposers) d();
});
