// Real React DOM regression. RPCs and chat metadata are synthetic; optional
// nativeRoot loads the assembled UiSession module's real root-source adapter.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import React, {act} from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as cordis from '@deepseek-ai/cordis';

export async function verifySidebarClient(nativeRoot) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {url: 'http://localhost/'});
  const previous = Object.fromEntries(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, {window: {value: dom.window, configurable: true}, document: {value: dom.window.document, configurable: true}, navigator: {value: dom.window.navigator, configurable: true}, IS_REACT_ACT_ENVIRONMENT: {value: true, configurable: true}});
  const {createRoot} = await import('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  let nativeContext, source, component, module, snapshot = {ids: [], byId: {}, phase: 'ready'}, listeners = new Set();
  const store = {getSnapshot: () => snapshot, subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn);}};
  const pending = [], calls = [], timers = new Map(); let timerId = 0;
  const loader = text => {
    let loaded;
    vm.runInNewContext(text, {window: {...dom.window, MutationObserver: dom.window.MutationObserver, __ModuleLoader__: {load(value) {loaded = value;}}}, setInterval(fn) {timers.set(++timerId, fn); return timerId;}, clearInterval(id) {timers.delete(id);}, console});
    return loaded;
  };
  try {
    if (nativeRoot) {
      const native = loader(await fs.readFile(path.join(nativeRoot, 'node_modules/@deepseek-ai/dsh-client-ui-session/lib/client.js'), 'utf8')).factory(name => {
        if (name === '@deepseek-ai/cordis') return cordis;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === '@deepseek-ai/dsh-client-store') return {notifySubscribers: rows => {for (const row of rows) row();}};
        if (name === '@deepseek-ai/dsh-client-ui-slots') return {standardHookPropName: key => 'use' + key[0].toUpperCase() + key.slice(1)};
        throw Error('Unexpected native dependency: ' + name);
      });
      nativeContext = new cordis.Context();
      nativeContext.provide('sessions', {list: store, binding: () => undefined, retainInfo: id => ({subscribe: store.subscribe, getSnapshot: () => ({retainedBy: snapshot.byId[id]?.retainedBy ?? {}})})});
      nativeContext.provide('slots', {provideRoot(value) {source = value.hooks.sessions;}, installScope() {}, bindStoreScope() {}});
      nativeContext.provide('remote', {$on: () => () => {}});
      nativeContext.provide('remoteAccess', {source: () => undefined});
      await nativeContext.plugin(native);
      assert.equal(source, store, 'native UiSession must expose its actual catalog as the root sessions source');
    } else source = store;
    module = loader(await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')).factory(name => {assert.equal(name, 'react'); return React;});
    assert(module.inject.includes('uiSession'));
    module.apply({slots: {inject(name, install) {assert.equal(name, 'sidebar.footer.action'); install();}, register(options, body) {component = body;}}, connection: {rpc: {call(endpoint, method, request) {
      assert.equal(endpoint, '/api'); const deferred = Promise.withResolvers();
      const call = {method: method.split('/')[1], args: request.args.args, deferred}; calls.push(call); pending.push(call); return deferred.promise;
    }}}});
    const useSessions = selector => selector(React.useSyncExternalStore(source.subscribe, source.getSnapshot));
    const select = async id => act(async () => {
      snapshot = {ids: ['a', 'b'], byId: Object.fromEntries(['a', 'b'].map(key => [key, {id: key, cwd: '/not-authoritative/' + key, retainedBy: {mainView: key === id ? 1 : 0}, running: false}])), phase: 'ready'};
      for (const fn of [...listeners]) fn();
    });
    const click = async label => act(async () => {
      const button = [...dom.window.document.querySelectorAll('button')].find(row => row.textContent === label);
      assert(button, 'Missing button ' + label); assert.equal(button.disabled, false, label + ' unexpectedly disabled'); button.click();
    });
    const text = () => dom.window.document.body.textContent;
    const take = (method, id) => {
      const index = pending.findIndex(row => row.method === method && (id === undefined || row.args?.sessionId === id));
      assert(index >= 0, 'Missing call ' + method + ' / ' + id); return pending.splice(index, 1)[0];
    };
    const answer = async (call, value) => act(async () => call.deferred.resolve({ok: true, value}));
    const status = id => ({phase: 'ready', projectLabel: 'workspace-' + id, library: {documents: id === 'a' ? 2 : 3, watching: false, status: 'index_required', semantic: {mode: 'not_loaded'}}, memory: {records: 0}, jobs: []});
    await select('a'); await act(async () => root.render(React.createElement(component, {useSessions})));
    await click('Working memory'); await answer(take('workspaceStatus', 'a'), status('a'));
    assert(text().includes('workspace-a')); assert(text().includes('Manual refresh'));
    assert(!text().includes('Loading local model'));
    await click('Rebuild index'); const index = take('workspaceIndex', 'a'); assert.deepEqual(JSON.parse(JSON.stringify(index.args)), {sessionId: 'a'});
    await answer(index, {id: 'index-a'}); await answer(take('workspaceStatus', 'a'), status('a'));
    await click('Documents');
    await act(async () => {
      const input = dom.window.document.querySelector('input');
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'shared marker');
      input.dispatchEvent(new dom.window.Event('input', {bubbles: true}));
    });
    await act(async () => dom.window.document.querySelector('form').dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true})));
    const oldSearch = take('workspaceSearch', 'a'); assert.equal(oldSearch.args.query, 'shared marker'); assert.equal(oldSearch.args.cwd, undefined);
    await select('b'); const bStatus = take('workspaceStatus', 'b'); assert(!text().includes('workspace-a')); assert.equal(dom.window.document.querySelector('input'), null);
    await answer(bStatus, status('b')); assert(text().includes('workspace-b'));
    await select('a'); const newAStatus = take('workspaceStatus', 'a');
    await answer(oldSearch, {results: [{text: 'obsolete-search-a'}]}); assert(!text().includes('obsolete-search-a'));
    await answer(newAStatus, status('a')); assert(text().includes('workspace-a'));
    await act(async () => {for (const tick of timers.values()) tick();}); const oldPoll = take('workspaceStatus', 'a');
    await click('Documents'); await answer(oldPoll, {...status('a'), results: [{text: 'obsolete-poll'}]}); assert(!text().includes('obsolete-poll'));
    await click('Status'); const closedPoll = take('workspaceStatus', 'a');
    // Verify live Russian language switch via <html lang="ru">
    await act(async () => { dom.window.document.documentElement.lang = 'ru'; await new Promise(r => setImmediate(r)); });
    assert(text().includes('Рабочая память'));
    await click('Закрыть');
    await act(async () => { dom.window.document.documentElement.lang = 'en'; await new Promise(r => setImmediate(r)); });
    assert.equal(timers.size, 0); await answer(closedPoll, status('a')); assert.equal(dom.window.document.querySelector('[role="dialog"]'), null);
    await select(undefined); const before = calls.length; await click('Working memory');
    assert.equal(calls.length, before); assert(text().includes('Select a chat in a project workspace first'));
    assert(!calls.some(call => ['search', 'refresh', 'status'].includes(call.method)), 'sidebar must not fall back to legacy unscoped library RPCs');
    return {status: 'SIDEBAR_DOM_PASSED', nativeUiSessionAdapter: Boolean(nativeRoot), react: React.version, mainViewSelection: true, scopedIndexAndSearch: true, lateSearchAndPollIgnored: true, noSelectionRefused: true, paidCalls: 0};
  } finally {
    await act(async () => root.unmount()); await nativeContext?.fiber.dispose(); dom.window.close();
    for (const [key, descriptor] of Object.entries(previous)) {if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];}
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) verifySidebarClient(process.argv[2]).then(result => console.log(JSON.stringify(result))).catch(error => {console.error(error.stack); process.exitCode = 1;});
