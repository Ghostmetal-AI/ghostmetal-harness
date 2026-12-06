import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

// Offline native layout test. Only the settings service is synthetic: the
// component, React runtime, stylesheet inputs and Chromium layout are real.
const root=path.resolve(import.meta.dirname,'../..');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function argument(name,{required=false,fallback}={}){
  const i=process.argv.indexOf(name);if(i<0){if(required)throw Error('MISSING_ARGUMENT: '+name);return fallback;}
  const value=process.argv[i+1];if(!value||value.startsWith('--')||!path.isAbsolute(value))throw Error('ABSOLUTE_ARGUMENT_REQUIRED: '+name);return value;
}

function renderer(){
  const h=React.createElement,slots=new Map(),calls=[],browserErrors=[],held=[];
  let holdCatalog=false,holdSet=false;
  window.addEventListener('error',event=>browserErrors.push({type:'error',message:event.message}));
  window.addEventListener('unhandledrejection',event=>browserErrors.push({type:'unhandledrejection',message:String(event.reason)}));
  let model='auto';
  const models=[
    {id:'qwen-image-fixture',availability:'available',capabilities:{image_generation:true,image_editing:true}},
    {id:'moss-fixture',availability:'available',capabilities:{image_generation:true,image_editing:false}},
    {id:'unavailable-fixture',availability:'unavailable',capabilities:{image_generation:true,image_editing:true}},
  ];
  const status=()=>({defaultModel:model,effectiveModel:model,sessionModel:null,persistent:true});
  const ctx={slots:{inject:(_name,fn)=>fn(),register:(options,component)=>slots.set(options.name,component)},connection:{rpc:{call:async(endpoint,method,payload)=>{
    if(endpoint!=='/api'||!['gmImageSettings/status','gmImageSettings/catalog','gmImageSettings/set'].includes(method))throw Error('UNEXPECTED_RPC');
    const args=payload?.args?.args??{};
    if(args.sessionId!==undefined)throw Error('DEFAULT_PICKER_MUST_USE_PROFILE_SCOPE');
    calls.push({method,...method==='gmImageSettings/set'?{model:args.model}:{}});
    if(method==='gmImageSettings/catalog'){
      if(holdCatalog){holdCatalog=false;return new Promise(resolve=>held.push({kind:'catalog',resolve:()=>resolve({ok:false})}));}
      return{ok:true,value:{models}};
    }
    if(method==='gmImageSettings/set'){
      if(!['auto','qwen-image-fixture','moss-fixture'].includes(args.model))throw Error('INVALID_FIXTURE_SELECTION');
      model=args.model;
      // The real preference store serializes writes. Delay only this response,
      // preserving arrival order instead of inventing an out-of-order server.
      if(holdSet){holdSet=false;const value=status();return new Promise(resolve=>held.push({kind:'set',resolve:()=>resolve({ok:true,value})}));}
    }
    return {ok:true,value:status()};
  }}}};
  window.__ModuleLoader__={load:({factory})=>factory(name=>{if(name==='react')return React;throw Error('UNEXPECTED_CLIENT_IMPORT: '+name);}).apply(ctx)};
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  async function until(check,label){for(let n=0;n<150;n++){await frame();if(check())return;}throw Error('UI_DID_NOT_SETTLE: '+label);}
  function find(selector,context=document){const el=context.querySelector(selector);if(!el)throw Error('MISSING_ELEMENT: '+selector);return el;}
  const host=kind=>find('#'+kind);
  const picker=kind=>find('[data-gm-image-picker]',host(kind));
  const button=kind=>find('button[aria-label="Select image model"]',host(kind));
  const popup=kind=>find('[data-gm-image-menu="true"]',host(kind));
  const optionsOf=kind=>[...popup(kind).querySelectorAll('[role="menuitemradio"][data-gm-image-option]')];
  const optionOf=(kind,value)=>{const el=popup(kind).querySelector('[role="menuitemradio"][data-gm-image-option='+JSON.stringify(value)+']');if(!el)throw Error('MISSING_OPTION: '+value);return el;};
  function rect(el){const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,top:r.top,left:r.left,right:r.right,bottom:r.bottom};}
  function inViewport(r){return r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;}
  function hit(el){const r=rect(el),target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return target===el||el.contains(target);}
  function themeCheck(name,el,property,token){
    if(!getComputedStyle(document.body).getPropertyValue(token).trim())throw Error('MISSING_NATIVE_THEME_TOKEN: '+token);
    const probe=document.createElement('span');probe.style[property]='var('+token+')';document.body.append(probe);
    const expected=getComputedStyle(probe)[property],actual=getComputedStyle(el)[property];probe.remove();return{name,token,actual,expected,pass:actual===expected};
  }
  window.pickerFixture={calls,browserErrors,
    hold(kind){if(kind==='catalog')holdCatalog=true;else if(kind==='set')holdSet=true;else throw Error('INVALID_HOLD');},
    async held(kind){await until(()=>held.some(item=>item.kind===kind),'held '+kind);},
    async release(kind){const index=held.findIndex(item=>item.kind===kind);if(index<0)throw Error('NO_HELD_RPC');held.splice(index,1)[0].resolve();await frame();},
    async settle(){await frame();await frame();},
    async startChoice(kind,value){const el=optionOf(kind,value);if(el.disabled)throw Error('OPTION_DISABLED');el.click();await frame();},
    async selection(value){await until(()=>model===value&&['dock','settings'].every(k=>button(k).textContent.includes(value==='auto'?'Auto':value)),'settled preference');},
    alerts(){return [...document.querySelectorAll('[role="alert"]')].map(el=>el.textContent);},
    async mount(){
      const Dock=slots.get('conversation.composer.dock'),Settings=slots.get('settings.models.footer');
      if(!Dock||!Settings)throw Error('NATIVE_SLOTS_NOT_REGISTERED');
      const useSession=selector=>selector({running:false});
      ReactDOM.createRoot(host('dock')).render(h(Dock,{sessionId:'synthetic-session',useSession}));
      ReactDOM.createRoot(host('settings')).render(h(Settings));
      await until(()=>button('dock').textContent.includes('Auto')&&button('settings').textContent.includes('Auto'),'initial status');
    },
    target(kind,name){const el=name==='launcher'?button(kind):optionOf(kind,name),r=rect(el);if(!inViewport(r)||!hit(el))throw Error('CLICK_TARGET_NOT_VISIBLE: '+kind+'.'+name);return {x:r.left+r.width/2,y:r.top+r.height/2};},
    async opened(kind){await until(()=>host(kind).querySelectorAll('[data-gm-image-option]').length===4,kind+' catalog');},
    async closed(kind){await until(()=>!host(kind).querySelector('[data-gm-image-menu]')&&button(kind).getAttribute('aria-expanded')==='false',kind+' close');},
    async theme(dark){document.body.toggleAttribute('data-ds-dark-theme',dark);await frame();},
    async choose(kind,value){
      const el=optionOf(kind,value);if(el.disabled)throw Error('OPTION_UNAVAILABLE');
      const before=calls.length;el.click();
      await until(()=>!host(kind).querySelector('[data-gm-image-menu]')&&['dock','settings'].every(k=>button(k).textContent.includes(value==='auto'?'Auto':value)),kind+' '+value);
      if(!calls.slice(before).some(c=>c.method==='gmImageSettings/set'&&c.model===value))throw Error('SELECTION_NOT_PERSISTED');
    },
    async inspect(kind){
      await frame();const pop=popup(kind),autoOpt=optionOf(kind,'auto');
      const elements={launcher:button(kind),popup:pop,firstOption:autoOpt};
      const bounds=Object.fromEntries(Object.entries(elements).map(([name,el])=>[name,rect(el)])),checks=[];
      for(const [name]of Object.entries(elements))checks.push({name:kind+'.'+name+'.withinViewport',pass:inViewport(bounds[name])});
      checks.push({name:kind+'.noNestedSelect',pass:!pop.querySelector('select')});
      checks.push({name:kind+'.firstOption.hitTarget',pass:hit(autoOpt)});
      checks.push({name:kind+'.noHorizontalOverflow',pass:pop.scrollWidth<=pop.clientWidth+1});
      checks.push({name:kind+'.placement',pass:kind==='dock'?bounds.popup.bottom<=bounds.launcher.top+1:bounds.popup.top>=bounds.launcher.bottom-1});
      checks.push({name:kind+'.anchored',pass:bounds.popup.left<=bounds.launcher.right&&bounds.popup.right>=bounds.launcher.left});
      checks.push({name:kind+'.profileScope',pass:picker(kind).dataset.gmImagePicker==='default'});
      const options=optionsOf(kind).map(o=>({value:o.dataset.gmImageOption,disabled:o.disabled,checked:o.getAttribute('aria-checked')==='true',label:o.textContent}));
      checks.push({name:kind+'.autoOption',pass:options.some(o=>o.value==='auto'&&!o.disabled)});
      checks.push({name:kind+'.manualOptions',pass:options.filter(o=>['qwen-image-fixture','moss-fixture'].includes(o.value)&&!o.disabled).length===2});
      checks.push({name:kind+'.unavailableOption',pass:options.some(o=>o.value==='unavailable-fixture'&&o.disabled)});
      checks.push(themeCheck(kind+'.launcherColor',elements.launcher,'color','--dsw-alias-label-tertiary'));
      checks.push(themeCheck(kind+'.menuBackground',elements.popup,'backgroundColor','--dsw-specific-menu'));
      const active=options.find(o=>o.checked)?.value??'';
      return {kind,dark:document.body.hasAttribute('data-ds-dark-theme'),viewport:{width:innerWidth,height:innerHeight},bounds,checks,options,selection:active};
    }
  };
}

async function electronMain(config){
  const {app,BrowserWindow,session}=require('electron');
  const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
  app.setPath('userData',path.join(config.output,'electron-profile'));app.disableHardwareAcceleration();
  let win,timer;const result={status:'FAILED',scope:'Real plugin client and Chromium layout; synthetic settings RPC; no provider request or user profile',networkRequests:[],rendererErrors:[],phases:[],interactions:[]};
  try{
    timer=setTimeout(()=>{result.error='IMAGE_PICKER_TIMEOUT';console.error('IMAGE_PICKER_TIMEOUT');require('node:fs').writeFileSync(path.join(config.output,'result.json'),JSON.stringify(result,null,2)+'\n');app.exit(1);},90000);
    await app.whenReady();
    session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{const local=/^(file:|data:|devtools:)/.test(details.url);if(!local)result.networkRequests.push(details.url);callback({cancel:!local});});
    win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,offscreen:true,backgroundThrottling:false}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('console-message',event=>{if(['warning','error'].includes(event.level))result.rendererErrors.push(event.message);});
    const execute=code=>win.webContents.executeJavaScript(code);
    const click=async(kind,name)=>{
      const p=await execute('pickerFixture.target('+JSON.stringify(kind)+','+JSON.stringify(name)+')');
      const x=Math.round(p.x),y=Math.round(p.y);win.webContents.sendInputEvent({type:'mouseMove',x,y});win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x,y});win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x,y});
    };
    const snapshot=async(kind,phase)=>{
      const record=await execute('pickerFixture.inspect('+JSON.stringify(kind)+')');record.phase=phase;
      const image=await new Promise((resolve,reject)=>{const t=setTimeout(()=>{win.webContents.removeListener('paint',paint);reject(Error('IMAGE_PICKER_PAINT_TIMEOUT'));},5000);const paint=(_event,_dirty,img)=>{clearTimeout(t);win.webContents.removeListener('paint',paint);resolve(img);};win.webContents.on('paint',paint);win.webContents.invalidate();});
      record.screenshot=phase+'-'+kind+'.png';const png=image.toPNG();record.screenshotSha256=createHash('sha256').update(png).digest('hex');await fs.writeFile(path.join(config.output,record.screenshot),png);result.phases.push(record);
      for(const check of record.checks)assert(check.pass,'IMAGE_PICKER_LAYOUT: '+check.name);
    };
    await win.loadFile(config.html);await execute('pickerFixture.mount()');
    for(const [size,width,height]of [['wide',1280,900],['compact',800,600],['small',480,420]])for(const dark of [false,true]){
      win.setContentSize(width,height);
      await execute('pickerFixture.theme('+dark+')');const label=size+(dark?'-dark':'-light');
      for(const kind of ['dock','settings']){
        await click(kind,'launcher');await execute('pickerFixture.opened('+JSON.stringify(kind)+')');await snapshot(kind,label+'-auto');
        await click(kind,'moss-fixture');await execute('pickerFixture.closed('+JSON.stringify(kind)+')');await execute('pickerFixture.selection("moss-fixture")');
        await click(kind,'launcher');await execute('pickerFixture.opened('+JSON.stringify(kind)+')');await snapshot(kind,label+'-manual');
        await click(kind,'auto');await execute('pickerFixture.closed('+JSON.stringify(kind)+')');await execute('pickerFixture.selection("auto")');
      }
    }
    // Keep a real top-layer popover open across viewport and theme changes.
    win.setContentSize(1280,900);await execute('pickerFixture.theme(false)');
    await click('dock','launcher');await execute('pickerFixture.opened("dock")');await snapshot('dock','live-open-wide-light');
    win.setContentSize(480,420);await snapshot('dock','live-resize-small-light');result.interactions.push({name:'resizeWhileOpen',pass:true});
    await execute('pickerFixture.theme(true)');await snapshot('dock','live-theme-small-dark');result.interactions.push({name:'themeSwitchWhileOpen',pass:true});
    win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:10,y:10});win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:10,y:10});
    await execute('pickerFixture.closed("dock")');result.interactions.push({name:'outsideClickDismisses',pass:true});
    await click('dock','launcher');await execute('pickerFixture.opened("dock")');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await execute('pickerFixture.closed("dock")');result.interactions.push({name:'escapeDismisses',pass:true});
    // Exercise real pointer ordering: browser light-dismiss precedes React click.
    for(const kind of ['dock','settings'])for(let i=0;i<3;i++){
      await click(kind,'launcher');await execute('pickerFixture.opened('+JSON.stringify(kind)+')');
      await click(kind,'launcher');await execute('pickerFixture.closed('+JSON.stringify(kind)+')');
    }
    result.interactions.push({name:'sameLauncherToggle',pass:true,repeats:6});
    // A catalog response from a closed view must not affect a reopened view.
    await execute('pickerFixture.hold("catalog")');await click('dock','launcher');await execute('pickerFixture.held("catalog")');
    await click('dock','launcher');await execute('pickerFixture.closed("dock")');
    await click('dock','launcher');await execute('pickerFixture.opened("dock")');await execute('pickerFixture.release("catalog")');
    assert.deepEqual(await execute('pickerFixture.alerts()'),[]);
    for(const [i,width,height]of [[0,1280,900],[1,480,420],[2,800,600],[3,480,420],[4,1024,768],[5,480,420]]){
      win.setContentSize(width,height);await execute('pickerFixture.settle()');await snapshot('dock','stress-resize-'+i);
    }
    result.interactions.push({name:'lateCatalogErrorIgnoredAndResizeStable',pass:true,resizes:6});
    // Two mounted profile selectors share the real store. Late response A must
    // not replace later persisted choice B in either selector after refresh.
    await execute('pickerFixture.hold("set")');await execute('pickerFixture.startChoice("dock","moss-fixture")');await execute('pickerFixture.held("set")');
    await click('settings','launcher');await execute('pickerFixture.opened("settings")');
    await execute('pickerFixture.choose("settings","qwen-image-fixture")');
    await execute('pickerFixture.release("set")');await execute('pickerFixture.selection("qwen-image-fixture")');
    await click('settings','launcher');await execute('pickerFixture.opened("settings")');
    assert.equal(await execute('document.querySelector("#settings [data-gm-image-option=\\"qwen-image-fixture\\"]").getAttribute("aria-checked")'),'true');
    await execute('pickerFixture.choose("settings","auto")');await execute('pickerFixture.closed("settings")');
    result.interactions.push({name:'lateSetResponsePreservesNewerPreference',pass:true});
    result.rpcCalls=await execute('pickerFixture.calls');
    assert.equal(result.rpcCalls.filter(c=>c.method==='gmImageSettings/set').length,27);
    result.browserErrors=await execute('pickerFixture.browserErrors');assert.deepEqual(result.browserErrors,[]);
    assert.equal(result.networkRequests.length,0);assert.equal(result.rendererErrors.length,0);
    result.status='OFFLINE_NATIVE_IMAGE_PICKER_PASSED';
  }catch(error){result.error=error.stack;}
  finally{
    result.electron=process.versions.electron;result.chromium=process.versions.chrome;
    if(win)try{result.rpcCalls=await win.webContents.executeJavaScript('pickerFixture.calls');result.browserErrors=await win.webContents.executeJavaScript('pickerFixture.browserErrors');}catch{}
    await fs.writeFile(path.join(config.output,'result.json'),JSON.stringify(result,null,2)+'\n');clearTimeout(timer);if(win)win.destroy();app.exit(result.status==='OFFLINE_NATIVE_IMAGE_PICKER_PASSED'?0:1);
  }
}

const source=argument('--source',{required:true}),electron=argument('--electron',{required:true}),output=argument('--output',{required:true});
if(!/^electron(?:\.exe)?$/i.test(path.basename(electron)))throw Error('STANDALONE_ELECTRON_CARRIER_REQUIRED');
const pluginRoot=argument('--plugin-root',{fallback:root}),styleRoot=argument('--style-root',{fallback:path.join(source,'packages/client/ui-theme/src/styles')});
await fs.mkdir(output,{recursive:false});
const resolveSource=createRequire(path.join(source,'packages/client/ui-primitives/package.json'));
const assets=[...['base.css','corner-shape.css','design-platform.css','focus.css','onboarding.css','scrollbar.css','gradient-shadow-text.css','shiki.css'].map(name=>({kind:'style',file:path.join(styleRoot,name)})),
  {kind:'style',file:path.join(source,'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css')},
  {kind:'script',file:path.join(path.dirname(resolveSource.resolve('react/package.json')),'umd/react.development.js')},
  {kind:'script',file:path.join(path.dirname(resolveSource.resolve('react-dom/package.json')),'umd/react-dom.development.js')}];
const provenance=[];
for(const [i,asset]of assets.entries()){
  const bytes=await fs.readFile(asset.file);provenance.push({name:path.basename(asset.file),kind:asset.kind,sha256:hash(bytes)});
  asset.copy='asset-'+i+path.extname(asset.file);await fs.writeFile(path.join(output,asset.copy),bytes,{flag:'wx'});
}
const clientBytes=await fs.readFile(path.join(pluginRoot,'plugins/ghostmetal-images/client.js'));
provenance.push({name:'plugins/ghostmetal-images/client.js',kind:'client',sha256:hash(clientBytes)});
await fs.writeFile(path.join(output,'client.js'),clientBytes,{flag:'wx'});
await fs.writeFile(path.join(output,'provenance.json'),JSON.stringify({nativeSource:source,pluginRoot,styleRoot,assets:provenance,scope:'Real plugin client and native CSS; synthetic settings RPC; no network or user profile'},null,2)+'\n');
await fs.writeFile(path.join(output,'renderer.js'),'('+renderer.toString()+')();');
const html=path.join(output,'index.html');
await fs.writeFile(html,'<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'"><title>Offline GM image picker fixture</title>'+assets.filter(x=>x.kind==='style').map(x=>'<link rel="stylesheet" href="'+x.copy+'">').join('')+'<style>body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.5 var(--dsw-font-family)}#settings-pane{margin:16px;padding:12px;height:140px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2)}#composer{position:fixed;left:16px;right:16px;bottom:8px;padding:8px;overflow:hidden;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-specific-input-major)}#dock{display:flex;align-items:center;justify-content:center;gap:12px}</style></head><body><div id="settings-pane"><div id="settings"></div></div><div id="composer"><div id="dock"></div></div>'+assets.filter(x=>x.kind==='script').map(x=>'<script src="'+x.copy+'"></script>').join('')+'<script src="renderer.js"></script><script src="client.js"></script></body></html>');
const main=path.join(output,'main.cjs');
await fs.writeFile(main,'('+electronMain.toString()+')('+JSON.stringify({output,html})+');');
const environment={...process.env,NODE_OPTIONS:''};
for(const key of Object.keys(environment))if(/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ELECTRON_RUN_AS_NODE/.test(key.toUpperCase()))delete environment[key];
const child=spawn(electron,[main],{windowsHide:true,env:environment,stdio:['ignore','pipe','pipe']});
let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',bytes=>{logs+=bytes;});
const exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
await fs.writeFile(path.join(output,'electron.log'),logs);
let rawResult;try{rawResult=await fs.readFile(path.join(output,'result.json'),'utf8');}catch(err){throw Error('IMAGE_PICKER_NO_RESULT (exitCode='+exitCode+'): '+(logs.trim().slice(-2000)||err.message));}
const result=JSON.parse(rawResult);
console.log(JSON.stringify({status:result.status,exitCode,checks:result.phases.reduce((n,phase)=>n+phase.checks.length,0),phases:result.phases.length,receipt:path.join(output,'result.json'),error:result.error}));
process.exitCode=exitCode===0&&result.status==='OFFLINE_NATIVE_IMAGE_PICKER_PASSED'?0:1;
