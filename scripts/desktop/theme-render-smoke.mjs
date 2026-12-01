import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';

// Offline visual regression of the real plugin clients, not an account/login
// integration test. Native theme sources and Electron must be supplied explicitly.
const repo = path.resolve(import.meta.dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function option(name) { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; }

function renderer() {
  const h = React.createElement, registered = new Map(), calls = [];
  const state = {hasKey: false, account: null, stale: true, error: 'BAD_RESPONSE'};
  const fake = async (endpoint, method, args) => {
    calls.push({endpoint, method});
    if (endpoint !== '/api') throw Error('Unexpected RPC endpoint');
    if (['gmAccount/status', 'gmAccount/refresh'].includes(method)) return {ok: true, value: state};
    if (method === 'gmWorkbench/workspaceStatus') return {ok: true, value: {phase: 'ready', projectLabel: 'Synthetic fixture', library: {documents: 0, watching: false}, memory: {records: 0}, jobs: []}};
    if (method === 'gmWorkbench/workspaceSearch') return {ok: true, value: {results: [{id: 'synthetic', title: 'Synthetic source', text: 'Offline render fixture. No user data.', url: 'https://example.invalid/not-opened', hash: '0'.repeat(64)}]}};
    throw Error('Unexpected RPC method: ' + method);
  };
  const ctx = {connection: {rpc: {call: fake}}, slots: {
    inject: (_name, fn) => fn(), register: (options, component) => registered.set(options.name, component),
  }};
  window.__ModuleLoader__ = {load: ({factory}) => factory(name => {
    if (name === 'react') return React;
    throw Error('Unexpected client dependency: ' + name);
  }).apply(ctx)};
  const wait = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const find = (selector, context = document) => { const el = context.querySelector(selector); if (!el) throw Error('Missing element: ' + selector); return el; };
  const textButton = (text, context = document) => { const el = [...context.querySelectorAll('button')].find(el => el.textContent === text); if (!el) throw Error('Missing button: ' + text); return el; };
  const token = (name, property) => {
    const el = document.createElement('span'); el.style[property] = 'var(' + name + ')'; document.body.appendChild(el);
    const value = getComputedStyle(el)[property]; el.remove(); return value;
  };
  function check(name, el, property, expectedToken) {
    if (!getComputedStyle(document.body).getPropertyValue(expectedToken).trim()) throw Error('Missing theme token: ' + expectedToken);
    const actual = getComputedStyle(el)[property], expected = token(expectedToken, property);
    return {name, property, token: expectedToken, actual, expected, pass: actual === expected};
  }
  window.fixture = {
    async mount() {
      const Account = registered.get('settings.launcher'), Workbench = registered.get('sidebar.footer.action');
      if (!Account || !Workbench) throw Error('Real client did not register its component');
      const useSessions = selector => selector({byId: {synthetic: {id: 'synthetic', retainedBy: {mainView: 1}}}});
      ReactDOM.createRoot(find('#footer')).render(h(React.Fragment, null, h(Account, {wide: true, openSettings() {throw Error('No settings navigation in fixture');}}), h(Workbench, {useSessions})));
      for (let n = 0; n < 120; n++) { await wait(); if (document.querySelector('[aria-label="GhostMetal Account"][role="dialog"] [role="alert"]')) return; }
      throw Error('Account component did not settle');
    },
    async workbench() {
      find('[aria-label="Close account"]').click(); await wait();
      find('[title="Memory, documents, and checks"]').click(); await wait();
      const dialog = find('[aria-label="Working memory"][role="dialog"]');
      textButton('Documents', dialog).click(); await wait();
      textButton('Search', dialog).click();
      for (let n = 0; n < 120; n++) { await wait(); if (dialog.querySelector('article')) return; }
      throw Error('Workbench component did not settle');
    },
    async inspect(kind, dark) {
      document.body.toggleAttribute('data-ds-dark-theme', dark); await wait();
      const checks = [], c = (name, el, prop, tok) => checks.push(check(name, el, prop, tok));
      const footer = find('[title="GhostMetal Account"]');
      c('footer.background', footer, 'backgroundColor', '--dsw-alias-button-elevated-fill');
      c('footer.text', footer, 'color', '--dsw-alias-label-primary');
      c('workbench-launcher.text', find('[title="Memory, documents, and checks"]'), 'color', '--dsw-alias-label-primary');
      if (kind === 'account') {
        const modal = find('[aria-label="GhostMetal Account"][role="dialog"]');
        c('modal.background', modal, 'backgroundColor', '--dsw-alias-bg-layer-2');
        c('modal.text', modal, 'color', '--dsw-alias-label-primary');
        c('mask.background', modal.parentElement, 'backgroundColor', '--dsw-alias-bg-mask-1');
        c('input.background', find('input', modal), 'backgroundColor', '--dsw-alias-bg-layer-1');
        c('input.text', find('input', modal), 'color', '--dsw-alias-label-primary');
        c('input.border', find('input', modal), 'borderTopColor', '--dsw-alias-border-l4');
        c('primary.background', find('button[type="submit"]', modal), 'backgroundColor', '--dsw-alias-button-primary-fill');
        c('primary.text', find('button[type="submit"]', modal), 'color', '--dsw-alias-label-primary-foreground');
        c('error.text', find('[role="alert"]', modal), 'color', '--dsw-alias-state-error-primary');
        c('error.background', find('[role="alert"]', modal), 'backgroundColor', '--dsw-alias-interactive-bg-hover-danger');
        c('secondary.text', modal.lastElementChild, 'color', '--dsw-alias-label-secondary');
      } else {
        const backdrop = find('[aria-label="Working memory"][role="dialog"]'), modal = find('section', backdrop);
        c('modal.background', modal, 'backgroundColor', '--dsw-alias-bg-layer-2');
        c('modal.text', modal, 'color', '--dsw-alias-label-primary');
        c('mask.background', backdrop, 'backgroundColor', '--dsw-alias-bg-mask-1');
        c('input.background', find('input', modal), 'backgroundColor', '--dsw-alias-bg-layer-1');
        c('input.text', find('input', modal), 'color', '--dsw-alias-label-primary');
        c('primary.background', find('nav button[aria-pressed="true"]', modal), 'backgroundColor', '--dsw-alias-button-primary-fill');
        c('primary.text', find('nav button[aria-pressed="true"]', modal), 'color', '--dsw-alias-label-primary-foreground');
        c('card.background', find('article', modal), 'backgroundColor', '--dsw-alias-bg-layer-1');
        c('link.text', find('article a', modal), 'color', '--dsw-alias-link');
        c('secondary.text', find('article small', modal), 'color', '--dsw-alias-label-secondary');
      }
      const modal = kind === 'account' ? find('[aria-label="GhostMetal Account"][role="dialog"]') : find('[aria-label="Working memory"][role="dialog"] > section');
      const box = el => { const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}; };
      const within = (r, outer) => r.width>0&&r.height>0&&r.left>=outer.left-1&&r.top>=outer.top-1&&r.right<=outer.right+1&&r.bottom<=outer.bottom+1;
      const viewport={left:0,top:0,right:innerWidth,bottom:innerHeight},bounds={modal:box(modal),input:box(find('input',modal)),footer:box(footer)};
      const close = kind==='account' ? find('[aria-label="Close account"]',modal) : textButton('Close',modal);
      bounds.close=box(close);
      checks.push({name:'modal.withinViewport',pass:within(bounds.modal,viewport)});
      checks.push({name:'footer.withinViewport',pass:within(bounds.footer,viewport)});
      checks.push({name:'input.withinModal',pass:within(bounds.input,bounds.modal)});
      checks.push({name:'close.withinModal',pass:within(bounds.close,bounds.modal)});
      checks.push({name:'modal.noHorizontalOverflow',pass:modal.scrollWidth<=modal.clientWidth+1});
      const hit=document.elementFromPoint((bounds.close.left+bounds.close.right)/2,(bounds.close.top+bounds.close.bottom)/2);
      checks.push({name:'close.hitTarget',pass:hit===close||close.contains(hit)});
      if(kind==='workbench'){
        const form=find('form',modal),submit=find('button[type="submit"]',form);
        bounds.submit=box(submit);
        checks.push({name:'submit.withinModal',pass:within(bounds.submit,bounds.modal)});
        checks.push({name:'searchForm.noHorizontalOverflow',pass:form.scrollWidth<=form.clientWidth+1});
      }
      const rasterSamples = [['modal.background', modal], ['input.background', find('input', modal)]].map(([name, el]) => {
        const rect = el.getBoundingClientRect();
        return {name, x: rect.right - 14, y: rect.top + rect.height / 2, expected: getComputedStyle(el).backgroundColor};
      });
      if(bounds.modal.right+5<innerWidth)rasterSamples.push({name:'modal.paintedRightBoundary',x:bounds.modal.right+5,y:(bounds.modal.top+bounds.modal.bottom)/2,expected:getComputedStyle(modal).backgroundColor,comparison:'different'});
      return {kind, dark, checks, rasterSamples,bounds,viewport:{width:innerWidth,height:innerHeight}};
    }, calls,
    async raster(dataURL, samples) {
      const img = new Image(); img.src = dataURL; await img.decode();
      const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
      const context = canvas.getContext('2d', {willReadFrequently: true}); context.drawImage(img, 0, 0);
      return samples.map(sample => {
        const expected = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(sample.expected)?.slice(1).map(Number);
        if (!expected) throw Error('Raster sample must have an opaque RGB background');
        const x = Math.round(sample.x * canvas.width / innerWidth), y = Math.round(sample.y * canvas.height / innerHeight);
        const actual = [...context.getImageData(x, y, 1, 1).data];
        const same=expected.every((v, i) => Math.abs(v - actual[i]) <= 2);
        return {name: sample.name, x, y, expected, actual, comparison:sample.comparison??'equal',pass: actual[3] === 255 && (sample.comparison==='different'?!same:same)};
      });
    },
  };
}

async function electronMain(config) {
  const {app, BrowserWindow, session} = require('electron');
  const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict'), {createHash} = require('node:crypto');
  app.setPath('userData', path.join(config.output, 'electron-profile'));
  app.disableHardwareAcceleration();
  let win, timeout, result = {status: 'FAILED', networkRequests: [], rendererErrors: [], phases: [], realAccountActions: false};
  try {
    timeout = setTimeout(() => {
      result.error = 'THEME_RENDER_TIMEOUT';
      console.error('THEME_RENDER_TIMEOUT');
      require('node:fs').writeFileSync(path.join(config.output, 'result.json'), JSON.stringify(result, null, 2));
      app.exit(1);
    }, 90000);
    await app.whenReady();
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const local = /^(file:|data:|devtools:)/.test(details.url);
      if (!local) result.networkRequests.push(details.url);
      callback({cancel: !local});
    });
    win = new BrowserWindow({show: false, width: 1280, height: 960, webPreferences: {nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, offscreen: true}});
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.on('console-message', event => { if (['warning', 'error'].includes(event.level)) result.rendererErrors.push(event.message); });
    await win.loadFile(config.html);
    await win.webContents.executeJavaScript('window.fixture.mount()');
    for (const kind of ['account', 'workbench']) {
      if (kind === 'workbench') await win.webContents.executeJavaScript('window.fixture.workbench()');
      for (const [size,width,height] of [['wide',1280,960],['compact',800,800],['small',480,640]]) for (const [phase, dark] of [['light-1', false], ['dark', true], ['light-2', false]]) {
        win.setContentSize(width,height);
        // Hidden offscreen Chromium may reuse the previous-size surface until
        // styles invalidate it. Use only the actual native theme transition;
        // the following phase still verifies the requested theme and geometry.
        if(phase==='light-1')await win.webContents.executeJavaScript('window.fixture.inspect('+JSON.stringify(kind)+',true)');
        const record = await win.webContents.executeJavaScript('window.fixture.inspect(' + JSON.stringify(kind) + ',' + dark + ')');
        record.phase = phase;record.size=size;
        record.screenshot = kind + '-' + size + '-' + phase + '.png';
        // A hidden regular BrowserWindow can return an old compositor frame from
        // capturePage despite current DOM styles. Offscreen invalidate requests a
        // new full paint; take that event's image and prove its key pixels match.
        const painted = await new Promise((resolve, reject) => {
          let checking = false, frames = 0, settled = false,lastMatchingFrame;
          const clean = () => { settled = true; clearTimeout(timer); win.webContents.removeListener('paint', onPaint); };
          const timer = setTimeout(() => { clean(); reject(Error('THEME_PAINT_TIMEOUT')); }, 5000);
          const onPaint = async (_event, _dirtyRect, image) => {
            if (checking || settled) return;
            checking = true; frames++;
            try {
              const checks = await win.webContents.executeJavaScript('window.fixture.raster(' + JSON.stringify(image.toDataURL()) + ',' + JSON.stringify(record.rasterSamples) + ')');
              if (settled) return;
              const frameHash=createHash('sha256').update(image.toPNG()).digest('hex');
              // Resize can expose a transitional compositor frame with correct
              // colors but old layout. Require two identical full painted frames.
              if (checks.every(check => check.pass)&&frameHash===lastMatchingFrame) { clean(); resolve({image, checks, frames}); }
              else {lastMatchingFrame=checks.every(check=>check.pass)?frameHash:undefined;checking = false;await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');win.webContents.invalidate(); }
            } catch (error) { clean(); reject(error); }
          };
          win.webContents.on('paint', onPaint); win.webContents.invalidate();
        });
        record.rasterChecks = painted.checks; record.paintFramesObserved = painted.frames;
        const png = painted.image.toPNG(); record.screenshotSha256 = createHash('sha256').update(png).digest('hex');
        await fs.writeFile(path.join(config.output, record.screenshot), png);
        result.phases.push(record);
      }
    }
    result.rpcCalls = await win.webContents.executeJavaScript('window.fixture.calls');
    assert.equal(result.networkRequests.length, 0, 'No outbound requests permitted');
    assert.equal(result.rendererErrors.length, 0, 'Renderer reported errors');
    for (const phase of result.phases) for (const check of phase.checks) assert.ok(check.pass, `${phase.kind}/${phase.phase}/${check.name}: ${check.actual} != ${check.expected}`);
    for (const phase of result.phases) for (const check of phase.rasterChecks) assert.ok(check.pass, `${phase.kind}/${phase.phase} stale or incorrect painted ${check.name}: ${check.actual} != ${check.expected}`);
    for (const kind of ['account', 'workbench']) for(const size of ['wide','compact','small']) {
      const phases = result.phases.filter(x => x.kind === kind&&x.size===size);
      assert.deepEqual(phases[0].checks, phases[2].checks, 'Return to light must restore all values');
      assert.notEqual(phases[0].checks.find(x => x.name === 'modal.background').actual, phases[1].checks.find(x => x.name === 'modal.background').actual, 'Dark phase must change real modal background');
      assert.notEqual(phases[0].screenshotSha256, phases[1].screenshotSha256, 'Light and dark painted screenshots must differ');
      assert.notEqual(phases[1].screenshotSha256, phases[2].screenshotSha256, 'Returning to light must replace the painted dark frame');
    }
    result.status = 'OFFLINE_NATIVE_THEME_RENDER_PASSED';
  } catch (error) { result.error = error.stack; }
  finally {
    result.electron = process.versions.electron; result.chromium = process.versions.chrome;
    await fs.writeFile(path.join(config.output, 'result.json'), JSON.stringify(result, null, 2));
    clearTimeout(timeout); if (win) win.destroy(); app.exit(result.status === 'OFFLINE_NATIVE_THEME_RENDER_PASSED' ? 0 : 1);
  }
}

const source = option('--source'), electron = option('--electron'), output = option('--output');
const pluginRoot = process.argv.includes('--plugin-root') ? option('--plugin-root') : repo;
if (![source, electron, output].every(x => x && path.isAbsolute(x))) throw Error('Required absolute --source <native checkout> --electron <executable> --output <new directory>');
if (!pluginRoot || !path.isAbsolute(pluginRoot)) throw Error('Expected an absolute --plugin-root');
const styleRoot = process.argv.includes('--style-root') ? option('--style-root') : path.join(source, 'packages/client/ui-theme/src/styles');
if (!styleRoot || !path.isAbsolute(styleRoot)) throw Error('Expected an absolute --style-root');
await fs.mkdir(output, {recursive: false});
const requireSource = createRequire(path.join(source, 'packages/client/ui-primitives/package.json'));
const assets = [
  ...['base.css', 'corner-shape.css', 'design-platform.css', 'focus.css', 'onboarding.css', 'scrollbar.css', 'gradient-shadow-text.css', 'shiki.css'].map(name => ({kind: 'style', file: path.join(styleRoot, name)})),
  {kind: 'script', file: path.join(path.dirname(requireSource.resolve('react/package.json')), 'umd/react.development.js')},
  {kind: 'script', file: path.join(path.dirname(requireSource.resolve('react-dom/package.json')), 'umd/react-dom.development.js')},
];
const provenance = [];
for (const [i, asset] of assets.entries()) {
  const bytes = await fs.readFile(asset.file); provenance.push({name: path.basename(asset.file), kind: asset.kind, inputPath: asset.file, sha256: sha(bytes)});
  asset.copy = `asset-${i}${path.extname(asset.file)}`; await fs.writeFile(path.join(output, asset.copy), bytes, {flag: 'wx'});
}
for (const name of ['account', 'workbench']) {
  const relative = `plugins/ghostmetal-${name}/client.js`, bytes = await fs.readFile(path.join(pluginRoot, relative));
  provenance.push({name: relative, sha256: sha(bytes)}); await fs.writeFile(path.join(output, `${name}.js`), bytes, {flag: 'wx'});
}
await fs.writeFile(path.join(output, 'provenance.json'), JSON.stringify({nativeSource: source, pluginRoot, styleRoot, assets: provenance, scope: 'Actual clients and native CSS; mocked RPC, no authentication or live profile'}, null, 2));
await fs.writeFile(path.join(output, 'renderer.js'), `(${renderer.toString()})();`);
const html = path.join(output, 'index.html');
await fs.writeFile(html, '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'"><title>Offline GM theme fixture</title>' + assets.filter(x => x.kind === 'style').map(x => `<link rel="stylesheet" href="${x.copy}">`).join('') + '<style>body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.5 var(--dsw-font-family)}#fixture-label{padding:24px}#footer{position:fixed;bottom:0;left:0;width:280px;padding:10px;box-sizing:border-box;background:var(--dsw-alias-bg-module-platform)}</style></head><body><div id="fixture-label">Offline UI fixture · synthetic data · no network</div><div id="footer"></div>' + assets.filter(x => x.kind === 'script').map(x => `<script src="${x.copy}"></script>`).join('') + '<script src="renderer.js"></script><script src="account.js"></script><script src="workbench.js"></script></body></html>');
const main = path.join(output, 'main.cjs');
await fs.writeFile(main, `(${electronMain.toString()})(${JSON.stringify({output, html})});`);
const environment = {...process.env, NODE_OPTIONS: ''};
for (const key of Object.keys(environment)) if (/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ELECTRON_RUN_AS_NODE/.test(key.toUpperCase())) delete environment[key];
const child = spawn(electron, [main], {windowsHide: true, env: environment, stdio: ['ignore', 'pipe', 'pipe']});
let logs = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { logs += bytes; });
const exitCode = await new Promise((resolve, reject) => {child.on('error', reject); child.on('close', resolve);});
await fs.writeFile(path.join(output, 'electron.log'), logs);
let rawResult;
try { rawResult = await fs.readFile(path.join(output, 'result.json'), 'utf8'); }
catch (err) { throw Error(`THEME_RENDER_NO_RESULT (exitCode=${exitCode}): ${logs.trim().slice(-2000) || err.message}`); }
const result = JSON.parse(rawResult);
console.log(JSON.stringify({status: result.status, exitCode, checks: result.phases.reduce((n, phase) => n + phase.checks.length, 0), screenshots: result.phases.map(x => pathToFileURL(path.join(output, x.screenshot)).href), error: result.error}));
process.exitCode = exitCode === 0 && result.status === 'OFFLINE_NATIVE_THEME_RENDER_PASSED' ? 0 : 1;
