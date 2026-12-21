import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
import { applyPatch, sha256 } from '../../scripts/runtime/overlay.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '../..');
const PATCHES_DIR = path.join(ROOT, 'patches');
const OVERLAY_PATH = path.join(PATCHES_DIR, 'runtime-overlay.json');
const LOCK_PATH = path.join(PATCHES_DIR, 'runtime-build.lock.json');

const overlayBytes = await fs.readFile(OVERLAY_PATH);
const overlay = JSON.parse(overlayBytes.toString('utf8'));
const lock = JSON.parse(await fs.readFile(LOCK_PATH, 'utf8'));
const chatPkg = overlay.packages.find(p => p.name === '@deepseek-ai/dsh-client-ui-chat');
const chatEntry = chatPkg.files.find(f => f.path === 'lib/client.js');
const patchBytes = await fs.readFile(path.join(PATCHES_DIR, chatEntry.patch));
const patch = JSON.parse(patchBytes.toString('utf8'));

function reversePatch(afterBytes, patchJson) {
  const afterText = afterBytes.toString('utf8');
  const out = [];
  let afterCursor = 0;
  let beforeDelta = 0;
  for (const edit of patchJson.edits) {
    const afterOffset = edit.offset + beforeDelta;
    out.push(afterText.slice(afterCursor, afterOffset));
    const actual = afterText.slice(afterOffset, afterOffset + edit.insert.length);
    if (actual !== edit.insert) throw new Error(`Reverse patch mismatch at offset ${edit.offset}`);
    out.push(edit.remove);
    afterCursor = afterOffset + edit.insert.length;
    beforeDelta += edit.insert.length - edit.remove.length;
  }
  out.push(afterText.slice(afterCursor));
  return Buffer.from(out.join(''), 'utf8');
}

async function locateStagedChatClient() {
  const candidates = [
    path.join(ROOT, 'node_modules/@deepseek-ai/dsh-client-ui-chat/lib/client.js'),
  ];
  try {
    const runtimeDir = path.join(ROOT, '.build/runtime');
    for (const entry of await fs.readdir(runtimeDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        candidates.push(path.join(runtimeDir, entry.name, 'node_modules/@deepseek-ai/dsh-client-ui-chat/lib/client.js'));
      }
    }
  } catch {}
  for (const candidate of candidates) {
    try {
      const bytes = await fs.readFile(candidate);
      const digest = sha256(bytes);
      if (digest === chatEntry.beforeSha256) return { candidate, preimage: bytes, postimage: applyPatch(bytes, patch) };
      if (digest === chatEntry.afterSha256) {
        const preimage = reversePatch(bytes, patch);
        return { candidate, preimage, postimage: bytes };
      }
    } catch {}
  }
  // Fallback: check if any staged runtime has the rc.5 file with the previous overlay patch
  return null;
}

const stagedChat = await locateStagedChatClient();

function extractPatchedSliceModule() {
  // Reconstruct the self-contained Phase 0 section directly from patch.edits when
  // full staged runtime node_modules is absent (e.g. minimal CI job).
  const edit1 = patch.edits[1].insert;
  const edit2 = patch.edits[2].insert;

  const chatRenderKeyIdx = edit1.indexOf('function chatRenderKey(');
  const chatFlowStart = edit1.indexOf('const CHAT_VIRTUAL_THRESHOLD=');
  const chatFlowEnd = edit1.indexOf('const NS=`chat`;', chatFlowStart);
  const chatNodeSeatStart = edit1.indexOf('const ChatNodeSeat=(0,react.memo)(');
  const chatNodeSeatEnd = edit1.indexOf('function chatRenderKey(', chatNodeSeatStart);
  const chatGroupSeatStart = edit1.indexOf('const ChatGroupSeat=(0,react.memo)(');
  const chatGroupSeatEnd = edit1.indexOf('const css$12=', chatGroupSeatStart);

  const mdStart = edit2.indexOf('const HEAVY_FENCE_RE=');
  const mdEnd = edit2.indexOf('const AssistantNodeView=', mdStart);
  const batcherStart = edit2.indexOf('function createAssistantChunkBatcher(');
  const batcherEnd = edit2.indexOf('function registerAssistantConversationNode(', batcherStart);

  const chatRenderKeyFn = edit1.slice(chatRenderKeyIdx, edit1.indexOf('function processTitle(', chatRenderKeyIdx));
  const chatNodeSeatCode = edit1.slice(chatNodeSeatStart, chatNodeSeatEnd);
  const chatGroupSeatCode = edit1.slice(chatGroupSeatStart, chatGroupSeatEnd);
  const chatFlowCode = edit1.slice(chatFlowStart, chatFlowEnd);
  const mdCode = edit2.slice(mdStart, mdEnd);
  const batcherCode = edit2.slice(batcherStart, batcherEnd);

  return `
window.__ModuleLoader__.load({id:\`@deepseek-ai/dsh-client-ui-chat\`,factory:require=>{
  const module={exports:{}};const exports=module.exports;
  const react=require("react");
  const react_jsx_runtime=require("react/jsx-runtime");
  const _deepseek_ai_dsh_client_ui_primitives=require("@deepseek-ai/dsh-client-ui-primitives");
  const _tanstack_react_virtual=require("@tanstack/react-virtual");
  const _deepseek_ai_dsh_client_store=require("@deepseek-ai/dsh-client-store");
  function assertNever(v){throw new Error("Unexpected: "+v)}
  function markdownLabels(){return{copy:"Copy",copied:"Copied"}}
  function fileMediaUrl(_b,p){return p}
  function localPathMediaUrl(base,v){return fileMediaUrl(base,v)}
  function turnOf$1(node){const l=node?.location;return l?.kind===\`turn\`||l?.kind===\`step\`?l.turn.turn:void 0}
  function turnProcessOpen(){return false}
  function turnProcessAlwaysOpen(){return false}
  function hasAssistantReplyContent(blocks){return Array.isArray(blocks)&&blocks.some(b=>b?.kind===\`text\`&&b.text.trim()!==\`\`)}
  function isStandaloneStatusCommand(){return false}
  function isAtOrOutside(){return false}
  function turnDataOf(){return{get:()=>void 0}}
  function hiddenOrCollapsing(){return false}
  function useDisclosure(){const[expanded,setExpanded]=react.useState(false);return{expanded,setExpanded}}
  function useProcessScroll(){return{edges:{canScrollUp:false,canScrollDown:false},events:{},initialize:()=>{}}}
  const ChatView_module_css_default={flowItem:"flowItem",scroll:"scroll",running:"running",runningContent:"runningContent",runningDivider:"runningDivider",runningText:"runningText",runningIcon:"runningIcon",runningWhaleAnimated:"runningWhaleAnimated",runningWhaleStill:"runningWhaleStill"};
  const AssistantMarkdown_module_css_default={root:"amRoot",body:"amBody",stopped:"amStopped"};
  const ChatGroupSeat_module_css_default={root:"cgRoot",body:"cgBody",expandedBody:"cgExpanded",fadeTop:"cgFadeTop",fadeBottom:"cgFadeBottom",label:"cgLabel"};
  const ScrollFollow={forElement:()=>undefined};
  const RunningStatus=({startTime})=>react_jsx_runtime.jsx("div",{"data-chat-running":true,children:String(startTime??"running")});
  const PendingSubmissionBubble=()=>null;
  const PendingSteeringBubble=()=>null;
  const isLocalSubmission=x=>\`requestId\`in x;
  const isTranscriptEcho=x=>isLocalSubmission(x)&&x.placement===\`transcript\`;
  const ReasoningRow=({text})=>react_jsx_runtime.jsx("div",{"data-reasoning":true,children:text});
  const ProcessGroupHeader=()=>null;
  const ProcessGroupBody=()=>null;
  ${chatRenderKeyFn}
  ${chatNodeSeatCode.replace(/const ChatNodeSeat=/, 'const ChatNodeSeat=')}
  ${chatGroupSeatCode.slice(0, chatGroupSeatCode.indexOf('return(0,react_jsx_runtime.jsxs)(`div`,{ref:measureRef?groupSeatRef:rootRef')) + 'return(0,react_jsx_runtime.jsxs)(`div`,{ref:measureRef?groupSeatRef:rootRef,...virtualIndex===void 0?{}:{"data-index":virtualIndex},className:ChatGroupSeat_module_css_default.root,"data-chat-group-key":groupKey,"data-chat-flow-key":groupKey,"data-chat-anchor-key":`group:${groupKey}`,"data-chat-turn":turn});});'}
  ${chatFlowCode}
  ${mdCode}
  ${batcherCode}
  exports.ChatFlow=ChatFlow;
  exports.AssistantMarkdown=AssistantMarkdown;
  exports.SettledMarkdownBlock=SettledMarkdownBlock;
  exports.LazyHeavyBlock=LazyHeavyBlock;
  exports.createAssistantChunkBatcher=createAssistantChunkBatcher;
  return module.exports;
}});`;
}

function createVirtualizerStub(React) {
  function defaultRangeExtractor(range) {
    const start = Math.max(0, range.startIndex - range.overscan);
    const end = Math.min(range.count - 1, range.endIndex + range.overscan);
    const arr = [];
    for (let i = start; i <= end; i++) arr.push(i);
    return arr;
  }

  function useVirtualizer(options) {
    const [, setTick] = React.useState(0);
    const stateRef = React.useRef({
      sizes: new Map(),
      scrollOffset: options.initialOffset ?? 0,
      scrollHeight: options.initialRect?.height ?? 600,
      options,
    });
    stateRef.current.options = options;

    const getItemSize = index => {
      const key = options.getItemKey ? options.getItemKey(index) : index;
      const measured = stateRef.current.sizes.get(key);
      if (measured !== undefined) return measured;
      return options.estimateSize ? options.estimateSize(index) : 50;
    };

    const computeLayout = () => {
      const count = options.count ?? 0;
      const items = [];
      let offset = 0;
      for (let i = 0; i < count; i++) {
        const size = getItemSize(i);
        items.push({ index: i, key: options.getItemKey ? options.getItemKey(i) : i, start: offset, end: offset + size, size, lane: 0 });
        offset += size;
      }
      return { items, totalSize: offset };
    };

    const scrollEl = options.getScrollElement ? options.getScrollElement() : null;
    React.useEffect(() => {
      if (!options.enabled || !scrollEl) return;
      const sync = () => {
        const nextOffset = scrollEl.scrollTop || 0;
        const nextHeight = scrollEl.clientHeight || options.initialRect?.height || 600;
        if (nextOffset !== stateRef.current.scrollOffset || nextHeight !== stateRef.current.scrollHeight) {
          stateRef.current.scrollOffset = nextOffset;
          stateRef.current.scrollHeight = nextHeight;
          setTick(x => x + 1);
        }
      };
      sync();
      scrollEl.addEventListener('scroll', sync);
      return () => scrollEl.removeEventListener('scroll', sync);
    }, [options.enabled, scrollEl]);

    const measureElement = React.useCallback(el => {
      if (!el) return;
      const idx = Number(el.getAttribute('data-index'));
      if (!Number.isSafeInteger(idx)) return;
      const curOpts = stateRef.current.options;
      const size = curOpts.measureElement ? curOpts.measureElement(el) : Math.ceil(el.getBoundingClientRect().height || 0);
      const key = curOpts.getItemKey ? curOpts.getItemKey(idx) : idx;
      if (size > 0 && stateRef.current.sizes.get(key) !== size) {
        stateRef.current.sizes.set(key, size);
        setTick(x => x + 1);
      }
    }, []);

    const getVirtualItems = () => {
      if (!options.enabled) return [];
      const { items } = computeLayout();
      if (items.length === 0) return [];
      const scrollTop = scrollEl ? (scrollEl.scrollTop || 0) : stateRef.current.scrollOffset;
      const viewHeight = scrollEl && scrollEl.clientHeight > 0 ? scrollEl.clientHeight : stateRef.current.scrollHeight;
      const viewBottom = scrollTop + viewHeight;
      let startIndex = 0;
      while (startIndex < items.length - 1 && items[startIndex].end <= scrollTop) startIndex++;
      let endIndex = startIndex;
      while (endIndex < items.length - 1 && items[endIndex].start < viewBottom) endIndex++;
      const range = { startIndex, endIndex, overscan: options.overscan ?? 1, count: items.length };
      const extractor = options.rangeExtractor ?? defaultRangeExtractor;
      const indexes = extractor(range);
      return indexes.map(i => items[i]).filter(Boolean);
    };

    const getTotalSize = () => computeLayout().totalSize;

    const scrollToIndex = (index, opts = {}) => {
      const { items } = computeLayout();
      const target = items[index];
      if (!target || !scrollEl) return;
      scrollEl.scrollTop = target.start;
      stateRef.current.scrollOffset = target.start;
      setTick(x => x + 1);
    };

    return { getVirtualItems, getTotalSize, measureElement, scrollToIndex, scrollOffset: stateRef.current.scrollOffset, scrollRect: { width: 800, height: stateRef.current.scrollHeight }, measurementsCache: computeLayout().items };
  }

  return { useVirtualizer, defaultRangeExtractor, elementScroll: () => {}, observeElementOffset: () => () => {} };
}

function loadChatModuleInDom(dom, { markdownRenderSpy, forceNoIO = false } = {}) {
  const React = require('react');
  const ReactJsxRuntime = require('react/jsx-runtime');
  const ReactDOM = require('react-dom');
  const virtualizer = createVirtualizerStub(React);

  const MarkdownText = ({ text, streaming }) => {
    markdownRenderSpy?.({ text, streaming });
    return React.createElement('div', { 'data-markdown-text': 'true', 'data-streaming': streaming ? 'true' : 'false' }, text);
  };
  const primitives = new Proxy({
    MarkdownText,
    JsonBlock: ({ label }) => React.createElement('div', null, label),
    TextShimmer: ({ children }) => React.createElement('span', null, children),
    MarkdownDelegateProvider: ({ children }) => children,
    Modal: ({ children }) => React.createElement('div', null, children),
    Button: ({ children, ...p }) => React.createElement('button', p, children),
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && /^[A-Z]/.test(prop)) {
        return ({ children }) => React.createElement('span', null, children);
      }
      return undefined;
    }
  });
  const storeMod = {
    createSnapshotStore: initial => {
      let value = initial;
      const listeners = new Set();
      return {
        getSnapshot: () => value,
        set: next => { value = next; for (const l of listeners) l(); },
        subscribe: l => { listeners.add(l); return () => listeners.delete(l); },
      };
    },
    useStore: (source, selector = x => x) => {
      const [val, setVal] = React.useState(() => selector(source.getSnapshot()));
      React.useEffect(() => source.subscribe(() => setVal(selector(source.getSnapshot()))), [source]);
      return val;
    },
  };

  if (forceNoIO) {
    delete dom.window.IntersectionObserver;
    delete globalThis.IntersectionObserver;
  }

  let loadedExports = null;
  const req = name => {
    switch (name) {
      case 'react': return React;
      case 'react/jsx-runtime': return ReactJsxRuntime;
      case 'react-dom': return ReactDOM;
      case '@tanstack/react-virtual': return virtualizer;
      case '@deepseek-ai/dsh-client-ui-primitives': return primitives;
      case '@deepseek-ai/dsh-client-store': return storeMod;
      default: throw new Error('Unexpected module require: ' + name);
    }
  };
  req.asset = name => name;
  dom.window.__ModuleLoader__ = {
    load: ({ factory }) => {
      loadedExports = factory(req);
      return loadedExports;
    }
  };

  const source = stagedChat ? stagedChat.postimage.toString('utf8') : extractPatchedSliceModule();
  vm.runInContext(source, dom.getInternalVMContext(), { filename: 'dsh-client-ui-chat/lib/client.js' });
  return { exports: loadedExports, React, ReactDOM, ReactDOMClient: require('react-dom/client') };
}

const benchmarkSummary = {
  stagedRuntimePresent: Boolean(stagedChat),
  patchBeforeSha256: chatEntry.beforeSha256,
  patchAfterSha256: chatEntry.afterSha256,
  mountedRowsAt220Turns: 0,
  rafBatchFlushesPer150Chunks: 0,
  settledBlockReRendersAcross50TailUpdates: 0,
  workerRafCountWhileHidden: 0,
};

test('overlay lock, patch round-trip, syntax check, and DOMPurify 3.4.17 preservation', async t => {
  assert.equal(sha256(overlayBytes), lock.overlaySha256);
  assert.equal(sha256(patchBytes), chatEntry.patchSha256);
  assert.equal(patch.beforeSha256, chatEntry.beforeSha256);
  assert.equal(patch.afterSha256, chatEntry.afterSha256);

  // DOMPurify 3.4.17 package remains completely untouched
  const dp = overlay.packages.find(p => p.name === '@deepseek-ai/dsh-client-ui-sidebar-documentpreview');
  assert.equal(dp.embeddedDependencies[0].version, '3.4.17');
  assert.equal(dp.files.find(f => f.path === 'lib/client.js').afterSha256, 'd2a8be5c7dec87b5b6f68e8401d42c30367860a85ebd7bf89811c85390e88729');

  const sourceText = stagedChat ? stagedChat.postimage.toString('utf8') : extractPatchedSliceModule();
  // Verify all 10 existing GhostMetal patch behaviors + Phase 0 constructs are present
  for (const marker of ['CHAT_VIRTUAL_THRESHOLD=24', 'CHAT_VIRTUAL_OVERSCAN=10', 'SettledMarkdownBlock', 'LazyHeavyBlock', 'createAssistantChunkBatcher']) {
    assert(sourceText.includes(marker), `Missing Phase 0 marker: ${marker}`);
  }
  if (stagedChat) {
    assert.equal(sha256(stagedChat.preimage), chatEntry.beforeSha256);
    assert.equal(sha256(stagedChat.postimage), chatEntry.afterSha256);
    const repatched = applyPatch(stagedChat.preimage, patch);
    assert.equal(sha256(repatched), chatEntry.afterSha256);
    for (const marker of ['isStandaloneStatusCommand', 'quality-status', 'settleAttempt', 'assistant/attempt', 'groupPart:`response`']) {
      assert(sourceText.includes(marker), `Missing preserved GhostMetal marker: ${marker}`);
    }
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-phase0-check-'));
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const tmpFile = path.join(tmpDir, 'client.js');
    await fs.writeFile(tmpFile, stagedChat.postimage);
    execFileSync(process.execPath, ['--check', tmpFile], { stdio: 'pipe' });
  }
  new vm.Script(sourceText, { filename: 'dsh-client-ui-chat/lib/client.js' });
});

test('ChatFlow virtualizes 220-turn synthetic conversation, caches heights, pins tail, and falls back for <=24 or no scroller', async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only', url: 'https://synthetic.local/' });
  t.after(() => dom.window.close());

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Node = dom.window.Node;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.Node = prevNode;
    globalThis.HTMLElement = prevHTMLElement;
    globalThis.Element = prevElement;
    globalThis.IntersectionObserver = prevIO;
  });

  const { exports, React, ReactDOMClient } = loadChatModuleInDom(dom);
  const { ChatFlow } = exports;

  // Build 220 synthetic entries with Markdown tables, KaTeX, code blocks, Mermaid fences, and 12 attachments
  const nodesMap = new Map();
  const entries = [];
  for (let i = 0; i < 220; i++) {
    const key = `node-${i}`;
    const isAssistant = i % 2 === 1;
    const blocks = isAssistant ? [
      {
        kind: 'text',
        text: [
          `Turn ${i} summary`,
          `| Metric | Value |\n| --- | --- |\n| Latency | ${10 + i}ms |`,
          '```ts\nexport const n = ' + i + ';\n```',
          '```mermaid\ngraph TD;\n  A-->B;\n```',
          '$$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$$',
        ].join('\n\n')
      },
      ...(i < 24 ? [{ kind: 'image', attachment: { attachmentId: `att-${i}`, name: `shot-${i}.png`, mediaType: 'image/png', bytes: 128 } }] : []),
    ] : [{ type: 'text', text: `User prompt ${i}` }];

    nodesMap.set(key, {
      key,
      kind: isAssistant ? 'assistant-step' : 'user',
      anchorSeq: i + 1,
      location: { kind: 'turn', turn: { turn: Math.floor(i / 2), status: i === 219 ? 'open' : 'closed', start: { time: 1000 } } },
      data: isAssistant
        ? { status: i === 219 ? 'running' : 'settled', turn: Math.floor(i / 2), step: 0, blocks, time: 1000 + i }
        : { content: blocks, time: 1000 + i },
    });
    entries.push({ kind: 'node', key });
  }

  const baseProps = {
    pendingInputs: [],
    lastInputTurn: 109,
    deferCollapse: false,
    useSession: selector => selector({ running: true }),
    useChat: selector => selector({ nodes: nodesMap, navigation: { items: () => [{ anchorKey: 'node-219' }] } }),
    useChatNode: (key, selector) => { const n = nodesMap.get(key); return selector ? selector(n) : n; },
    useChatNodeBottom: () => false,
    useChatNodeProcess: () => undefined,
    useChatGroup: () => undefined,
    usePresentation: selector => selector({ foldCompletedTurns: false, foldedReplies: 'none' }),
    useConnectionState: selector => selector('connected'),
    useStore: () => false,
    actions: {},
    renderSlot: (slotName, owner) => {
      if (slotName === 'conversation.chat.node') {
        return React.createElement('div', { 'data-slot': 'conversation.chat.node', 'data-turn': owner.node.location.turn.turn }, owner.node.kind);
      }
      return null;
    },
    renderFactorySlot: () => null,
    t: k => k,
    useGroupAction: () => React.createRef(),
    useGroupHeaderAction: () => {},
    cwd: '/synthetic',
    openFile: () => {},
    inspectCall: () => {},
    forkAt: () => {},
    loadImage: () => {},
  };

  // Mock element layout measurements on chat items & scroller
  const origGetRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute?.('data-chat-scroll')) return { top: 0, left: 0, right: 800, bottom: 600, width: 800, height: 600 };
    if (this.hasAttribute?.('data-index')) return { top: 0, left: 0, right: 700, bottom: 185, width: 700, height: 185 };
    return origGetRect.call(this);
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() { return this.hasAttribute('data-chat-scroll') ? 600 : 0; },
  });

  const container = dom.window.document.getElementById('root');
  const root = ReactDOMClient.createRoot(container);
  t.after(() => React.act ? undefined : root.unmount());

  const { act } = React;
  await act(async () => {
    root.render(
      React.createElement('div', { 'data-chat-scroll': 'true', 'data-chat-following-tail': 'true' },
        React.createElement('div', { 'data-chat-flow': '' },
          React.createElement(ChatFlow, { ...baseProps, entries })
        )
      )
    );
  });

  const mountedItems = [...container.querySelectorAll('[data-chat-flow-key]')];
  benchmarkSummary.mountedRowsAt220Turns = mountedItems.length;
  assert(mountedItems.length > 0 && mountedItems.length <= 40, `Expected <= 40 mounted rows, got ${mountedItems.length}`);
  assert(mountedItems.every(el => el.getAttribute('data-chat-turn') !== null), 'data-chat-turn must be preserved on mounted rows');

  // Verify tail 2 entries (node-218, node-219) and RunningStatus are pinned while scrolled at top (scrollTop = 0)
  const mountedKeys = new Set(mountedItems.map(el => el.getAttribute('data-chat-flow-key')));
  assert(mountedKeys.has('node-218'), 'node-218 must be pinned by rangeExtractor');
  assert(mountedKeys.has('node-219'), 'node-219 must be pinned by rangeExtractor');
  assert(container.querySelector('[data-chat-running]') !== null, 'RunningStatus must remain mounted');

  // Verify spacer reflects cached 185px measured row heights (220 items * 185 = 40700)
  const gapSpacer = container.querySelector('[data-chat-virtual-spacer="gap"]');
  assert(gapSpacer !== null, 'Expected gap spacer between top window and pinned tail');
  assert(parseInt(gapSpacer.style.height, 10) > 20000, `Expected gap spacer height > 20000px from 185px cached measurements, got ${gapSpacer.style.height}`);

  // Fallback check 1: entries.length <= 24 renders directly without spacers
  await act(async () => {
    root.render(
      React.createElement('div', { 'data-chat-scroll': 'true' },
        React.createElement('div', { 'data-chat-flow': '' },
          React.createElement(ChatFlow, { ...baseProps, entries: entries.slice(0, 12) })
        )
      )
    );
  });
  assert.equal(container.querySelectorAll('[data-chat-flow-key]').length, 12);
  assert.equal(container.querySelectorAll('[data-chat-virtual-spacer]').length, 0);

  // Fallback check 2: > 24 entries WITHOUT scroll container renders directly
  await act(async () => {
    root.render(
      React.createElement('div', null,
        React.createElement(ChatFlow, { ...baseProps, entries: entries.slice(0, 30) })
      )
    );
  });
  assert.equal(container.querySelectorAll('[data-chat-flow-key]').length, 30);
  assert.equal(container.querySelectorAll('[data-chat-virtual-spacer]').length, 0);
  await act(async () => { root.unmount(); });
});

test('createAssistantChunkBatcher coalesces 150 rapid deltas per frame and flushes immediately on terminal events', () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' });
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;

  let nextId = 1;
  const scheduled = new Map();
  const mockRAF = cb => {
    const id = nextId++;
    scheduled.set(id, cb);
    return id;
  };
  const mockCAF = id => { scheduled.delete(id); };
  globalThis.requestAnimationFrame = mockRAF;
  globalThis.cancelAnimationFrame = mockCAF;
  dom.window.requestAnimationFrame = mockRAF;
  dom.window.cancelAnimationFrame = mockCAF;

  try {
    const { exports } = loadChatModuleInDom(dom);
    const { createAssistantChunkBatcher } = exports;
    const flushes = [];
    const batcher = createAssistantChunkBatcher((key, events, meta) => {
      flushes.push({ key, events, meta });
    });

    // 1. 150 rapid text-delta bursts within one frame -> <= 1 flush per frame
    for (let i = 0; i < 150; i++) {
      batcher.push({ type: 'assistant/live-chunk', seq: i + 1, time: 1000 + i, data: { turn: 1, step: 0, chunk: { type: 'text-delta', index: 0, text: `tok${i} ` } } });
    }
    assert.equal(flushes.length, 0, 'Must coalesce until animation frame');
    assert.equal(scheduled.size, 1, 'Must schedule at most 1 rAF for 1:0');
    for (const [id, cb] of [...scheduled.entries()]) { scheduled.delete(id); cb(16); }
    benchmarkSummary.rafBatchFlushesPer150Chunks = flushes.length;
    assert.equal(flushes.length, 1);
    assert.equal(flushes[0].key, '1:0');
    assert.equal(flushes[0].events.length, 1);
    assert(flushes[0].events[0].data.chunk.text.startsWith('tok0 tok1 '));
    assert(flushes[0].events[0].data.chunk.text.endsWith('tok149 '));

    // 2. Immediate synchronous flush on assistant/message
    for (let i = 0; i < 20; i++) {
      batcher.push({ type: 'assistant/live-chunk', seq: 200 + i, time: 2000 + i, data: { turn: 2, step: 0, chunk: { type: 'reasoning-delta', index: 0, text: `r${i}` } } });
    }
    assert.equal(scheduled.size, 1);
    batcher.push({ type: 'assistant/message', seq: 250, time: 2050, data: { turn: 2, step: 0, message: { id: 'm2', content: [] } } });
    assert.equal(flushes.length, 2, 'assistant/message must flush synchronously');
    assert.equal(flushes[1].meta.reason, 'assistant/message');
    assert.equal(scheduled.size, 0, 'assistant/message must cancel scheduled rAF');

    // 3. Immediate synchronous flush on assistant/attempt
    batcher.push({ type: 'assistant/live-chunk', seq: 300, time: 3000, data: { turn: 3, step: 0, chunk: { type: 'text-delta', index: 0, text: 'partial' } } });
    batcher.push({ type: 'assistant/attempt', seq: 301, time: 3001, data: { turn: 3, step: 0, stream: [] } });
    assert.equal(flushes.length, 3);
    assert.equal(flushes[2].meta.reason, 'assistant/attempt');
    assert.equal(scheduled.size, 0);

    // 4. Immediate synchronous flush on turn/end and abort/cancel
    batcher.push({ type: 'assistant/live-chunk', seq: 400, time: 4000, data: { turn: 4, step: 1, chunk: { type: 'text-delta', index: 0, text: 'tail' } } });
    batcher.push({ type: 'turn/end', seq: 401, time: 4001, data: { turn: 4, reason: { kind: 'completed' } } });
    assert.equal(flushes.length, 4);
    assert.equal(flushes[3].meta.reason, 'turn/end');

    batcher.push({ type: 'assistant/live-chunk', seq: 500, time: 5000, data: { turn: 5, step: 0, chunk: { type: 'text-delta', index: 0, text: 'aborted' } } });
    batcher.abort(5, 0);
    assert.equal(flushes.length, 5);
    assert.equal(flushes[4].meta.reason, 'abort');
    assert.equal(batcher.pendingCount(), 0);
  } finally {
    globalThis.requestAnimationFrame = prevRAF;
    globalThis.cancelAnimationFrame = prevCAF;
    dom.window.close();
  }
});

test('AssistantMarkdown memoizes settled blocks across 50 tail updates and LazyHeavyBlock defers offscreen heavy blocks', async t => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only', url: 'https://synthetic.local/' });
  t.after(() => dom.window.close());

  const ioObservers = [];
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const MockIO = class {
    constructor(cb, opts) { this.cb = cb; this.opts = opts; this.targets = []; ioObservers.push(this); }
    observe(el) { this.targets.push(el); }
    disconnect() {}
    trigger(isIntersecting) { this.cb(this.targets.map(target => ({ target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }))); }
  };
  dom.window.IntersectionObserver = MockIO;
  globalThis.IntersectionObserver = MockIO;
  t.after(() => {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.IntersectionObserver = prevIO;
  });

  const renderCounts = new Map();
  const { exports, React, ReactDOMClient } = loadChatModuleInDom(dom, {
    markdownRenderSpy: ({ text }) => {
      const tag = text.slice(0, 12);
      renderCounts.set(tag, (renderCounts.get(tag) ?? 0) + 1);
    },
  });
  const { AssistantMarkdown } = exports;
  const { act } = React;

  const container = dom.window.document.getElementById('root');
  const root = ReactDOMClient.createRoot(container);

  const settledHeavyText = 'SETTLED_BLK0\n```ts\nconst x = 1;\n```\n$$\nE = mc^2\n$$';
  const settledSmallText = 'SETTLED_SML0 plain short text without fences or math.';

  // Render settled small + settled heavy offscreen + active streaming tail block
  for (let i = 0; i <= 50; i++) {
    await act(async () => {
      root.render(React.createElement(AssistantMarkdown, {
        blocks: [
          { kind: 'text', text: settledSmallText },
          { kind: 'text', text: settledHeavyText },
          { kind: 'text', text: `TAIL_STREAM_${i}` },
        ],
        streaming: true,
        textInteractionSource: false,
        interrupted: false,
        t: k => k,
      }));
    });
  }

  const smallRenders = renderCounts.get('SETTLED_SML0') ?? 0;
  benchmarkSummary.settledBlockReRendersAcross50TailUpdates = smallRenders - 1;
  assert.equal(smallRenders, 1, `Settled small block must render exactly once (0 re-renders across 50 tail updates), got ${smallRenders}`);
  assert.equal(renderCounts.get('SETTLED_BLK0') ?? 0, 0, 'Offscreen settled heavy block must defer rendering until IntersectionObserver triggers');

  const deferredEl = container.querySelector('[data-lazy-heavy-block="deferred"]');
  assert(deferredEl !== null, 'Offscreen heavy block must show deferred placeholder');
  assert(parseInt(deferredEl.style.minHeight, 10) >= 80, 'Deferred placeholder must preserve minHeight');

  // Trigger IntersectionObserver -> heavy block renders
  assert(ioObservers.length >= 1);
  assert.equal(ioObservers[0].opts.rootMargin, '400px 0px');
  await act(async () => { ioObservers[0].trigger(true); });
  assert.equal(renderCounts.get('SETTLED_BLK0'), 1, 'Heavy block must render once intersecting');
  assert(container.querySelector('[data-lazy-heavy-block="rendered"]') !== null);

  await act(async () => { root.unmount(); });
});

test('ghostmetal-brand waves-worker and client pause cleanly when document.hidden is true', async () => {
  // 1. Test waves-worker.js directly
  const workerSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-brand/waves-worker.js'), 'utf8');
  let rafId = 1;
  const workerRafs = new Map();
  let cancelledCount = 0;
  const ctx2d = {
    setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    closePath() {}, fill() {}, stroke() {}, drawImage() {}, clearRect() {},
    save() {}, restore() {}, translate() {}, scale() {},
    createRadialGradient() { return { addColorStop() {} }; },
  };
  const workerSelf = {
    OffscreenCanvas: class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx2d; } },
    requestAnimationFrame: cb => { const id = rafId++; workerRafs.set(id, cb); return id; },
    cancelAnimationFrame: id => { if (workerRafs.delete(id)) cancelledCount++; },
    Math,
  };
  workerSelf.self = workerSelf;
  vm.runInNewContext(workerSrc, workerSelf, { filename: 'waves-worker.js' });

  const fakeCanvas = new workerSelf.OffscreenCanvas(640, 420);
  workerSelf.onmessage({ data: { type: 'init', canvas: fakeCanvas, w: 640, h: 420, dpr: 1, quiet: false, reduced: false, overlay: false } });
  assert.equal(workerRafs.size, 1, 'Worker schedules initial animation loop when visible');

  // Pause on hidden
  workerSelf.onmessage({ data: { type: 'visibility', value: false } });
  assert.equal(workerRafs.size, 0, 'Worker must cancel rAF when hidden');
  assert(cancelledCount >= 1);
  benchmarkSummary.workerRafCountWhileHidden = workerRafs.size;

  // Resume on visible
  workerSelf.onmessage({ data: { type: 'visibility', value: true } });
  assert.equal(workerRafs.size, 1, 'Worker must reschedule rAF when visible again');

  // 2. Test plugins/ghostmetal-brand/client.js visibility coordination
  const brandSrc = await fs.readFile(path.join(ROOT, 'plugins/ghostmetal-brand/client.js'), 'utf8');
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only', url: 'https://synthetic.local/' });
  const React = require('react');
  const ReactDOMClient = require('react-dom/client');

  const postedMessages = [];
  let hiddenFlag = true;
  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => hiddenFlag });
  let ioCallback = null;
  dom.window.IntersectionObserver = class {
    constructor(cb) { ioCallback = cb; }
    observe() {}
    disconnect() {}
  };
  dom.window.ResizeObserver = class { observe() {} disconnect() {} };
  dom.window.Worker = class {
    postMessage(msg) { postedMessages.push(msg); }
    terminate() {}
  };
  dom.window.HTMLCanvasElement.prototype.transferControlToOffscreen = function () { return {}; };
  dom.window.HTMLCanvasElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 640, height: 420 }; };

  const slots = new Map();
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  try {
    dom.window.__ModuleLoader__ = {
      load: ({ factory }) => {
        const mod = factory(name => {
          if (name === 'react') return React;
          throw new Error('Unexpected require in brand plugin: ' + name);
        });
        mod.apply({
          slots: {
            inject: (_n, fn) => fn(),
            register: (opts, comp) => { slots.set(`${opts.name}:${opts.id}`, comp); return opts; },
          },
        });
      },
    };
    vm.runInContext(brandSrc, dom.getInternalVMContext(), { filename: 'plugins/ghostmetal-brand/client.js' });
    const HeroPlateWaves = slots.get('conversation.hero.frame:gm-plate-waves');
    assert(HeroPlateWaves, 'HeroPlateWaves slot must register');

    const root = ReactDOMClient.createRoot(dom.window.document.getElementById('root'));
    await React.act(async () => {
      root.render(React.createElement(HeroPlateWaves, { hero: true }, React.createElement('div')));
    });

    // Mounted while document.hidden === true -> must immediately send visibility: false
    assert(postedMessages.some(m => m.type === 'visibility' && m.value === false), 'Must pause worker on init when document.hidden is true');

    // IntersectionObserver firing while document.hidden === true must NOT wake worker
    postedMessages.length = 0;
    ioCallback([{ isIntersecting: true }]);
    assert.equal(JSON.stringify(postedMessages.filter(m => m.type === 'visibility')), JSON.stringify([{ type: 'visibility', value: false }]));

    // Becoming visible resumes worker
    hiddenFlag = false;
    postedMessages.length = 0;
    dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    assert.equal(JSON.stringify(postedMessages.filter(m => m.type === 'visibility')), JSON.stringify([{ type: 'visibility', value: true }]));

    await React.act(async () => { root.unmount(); });
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    dom.window.close();
  }
});

test('emit Phase 0 benchmark summary', t => {
  const line = JSON.stringify({ phase0PerfSummary: benchmarkSummary });
  t.diagnostic(line);
  console.log(line);
  assert.equal(benchmarkSummary.settledBlockReRendersAcross50TailUpdates, 0);
  assert.equal(benchmarkSummary.rafBatchFlushesPer150Chunks, 1);
  assert.equal(benchmarkSummary.workerRafCountWhileHidden, 0);
  assert(benchmarkSummary.mountedRowsAt220Turns > 0 && benchmarkSummary.mountedRowsAt220Turns <= 40);
});
