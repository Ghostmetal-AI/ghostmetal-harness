import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

// Actual component/React/native CSS and Chromium; only RPC and composer state
// are synthetic. No provider, credentials, real chat or input submission.
const root=path.resolve(import.meta.dirname,'../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function arg(name,fallback){const i=process.argv.indexOf(name);const value=i<0?fallback:process.argv[i+1];if(!value||value.startsWith('--')||!path.isAbsolute(value))throw Error('ABSOLUTE_ARGUMENT_REQUIRED: '+name);return value;}
function renderer({composite}){
  const h=React.createElement,slots=new Map(),calls=[],errors=[],insertions=[];
  const suggestion='Проверь сохранение результата и объясни ограничения. '+('ДлинноеСинтетическоеСлово'.repeat(7));
  window.addEventListener('error',e=>errors.push(e.message));window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  const ctx={effect:fn=>fn(),slots:{inject:(_name,fn)=>{const r=fn();if(r?.next)for(const _ of r){}return r;},register:(o,c)=>slots.set(o.id??o.name,c)},connection:{rpc:{call:async(endpoint,method,args)=>{
    calls.push(method);if(endpoint==='/api'&&composite&&method==='gmImageSettings/status')return{ok:true,value:{defaultModel:'auto',effectiveModel:'auto',persistent:true}};
    if(endpoint!=='/api'||!['gmNextPrompt/suggest','gmNextPrompt/cancel'].includes(method))throw Error('UNEXPECTED_RPC');
    return{ok:true,value:method.endsWith('suggest')?{status:'ready',text:suggestion}:{status:'cancelled'}};
  }}}};
  window.__ModuleLoader__={load:({factory})=>factory(name=>{if(name==='react')return React;throw Error('UNEXPECTED_DEPENDENCY');}).apply(ctx)};
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  async function until(fn,label){for(let i=0;i<180;i++){await frame();if(fn())return;}throw Error('NOT_SETTLED: '+label);}
  const get=selector=>{const el=document.querySelector(selector);if(!el)throw Error('MISSING_ELEMENT: '+selector);return el;};
  const toggle=()=>get('[aria-pressed]'),hint=()=>get('[data-gm-next-prompt]');
  let updateInput,updateTurn;
  function Harness(){
    const [input,setInput]=React.useState({draft:'',draftRev:0,phase:'plain',attachmentIds:[],queue:[]}),[turn,setTurn]=React.useState(1);
    updateInput=setInput;updateTurn=setTurn;
    const Toggle=slots.get('gm-next-prompt-toggle'),Suggestion=slots.get('gm-next-prompt'),Images=slots.get('gm-image-model');
    const inputActions={captureInsertion:()=>({draftRev:input.draftRev}),insertText:(text,span)=>{
      if(span.draftRev!==input.draftRev||input.draft!=='')return false;
      insertions.push(text);setInput({...input,draft:text,draftRev:input.draftRev+1});return true;
    }};
    const stat=(label,id)=>h('div',{className:'anchor','data-native-stat':id},h('button',{className:'pill',type:'button'},h('span',{className:'label'},label)));
    return h(React.Fragment,null,h(Suggestion,{sessionId:'synthetic',useSession:fn=>fn({running:false,openState:'open',pendingSubmissions:[]}),useProjection:()=>({ready:true,turn,seq:turn}),useInput:fn=>fn(input),inputActions}),
      h('div',{id:'editor',contentEditable:true,suppressContentEditableWarning:true,role:'textbox','aria-label':'Synthetic editor'},input.draft),h('div',{className:'dock','data-composer-dock':true},
        composite&&stat('Ходов 43 · шагов 543 · 125 ток/с','turns'),composite&&stat('208M ток · Попадание в кэш 82%','tokens'),composite&&h(Images,{sessionId:'synthetic',useSession:fn=>fn({running:false})}),h(Toggle),composite&&h('button',{className:'trigger',type:'button','data-native-context':true},'◔ 66%')));
  }
  window.nextFixture={calls,errors,insertions,
    async mount(){ReactDOM.createRoot(get('#composer')).render(h(Harness));await until(()=>document.querySelector('[data-gm-next-prompt]'),'initial suggestion');},
    async theme(dark){document.body.toggleAttribute('data-ds-dark-theme',dark);await frame();},
    async newTurn(){updateInput(value=>({...value,draft:'',draftRev:value.draftRev+1}));updateTurn(value=>value+1);await until(()=>document.querySelector('[data-gm-next-prompt]'),'next turn');},
    async closed(){await until(()=>!document.querySelector('[data-gm-next-prompt]'),'hint dismissed');},
    async inspect(){
      await frame();const checks=[],bounds={},viewport={width:innerWidth,height:innerHeight};
      for(const [name,el]of [['toggle',toggle()],['hint',hint()],['accept',get('[data-gm-next-prompt] button')],['dismiss',get('[aria-label="Dismiss suggestion"]')]]){
        const r=el.getBoundingClientRect();bounds[name]={left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
        checks.push({name:name+'.withinViewport',pass:r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1});
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);checks.push({name:name+'.hitTarget',pass:hit===el||el.contains(hit)});
        checks.push({name:name+'.noHorizontalOverflow',pass:el.scrollWidth<=el.clientWidth+1});
      }
      for(const [name,el,property,token]of [['toggle.color',toggle(),'color','--dsw-alias-label-tertiary'],['hint.background',hint(),'backgroundColor','--dsw-alias-bg-base'],['hint.color',hint(),'color','--dsw-alias-label-secondary']]){
        if(!getComputedStyle(document.body).getPropertyValue(token).trim())throw Error('MISSING_NATIVE_THEME_TOKEN');
        const probe=document.createElement('span');probe.style[property]='var('+token+')';document.body.append(probe);const expected=getComputedStyle(probe)[property],actual=getComputedStyle(el)[property];probe.remove();checks.push({name,actual,expected,pass:actual===expected});
      }
      if(composite){
        const dock=get('[data-composer-dock]'),dr=dock.getBoundingClientRect();
        checks.push({name:'composite.dockNoOverflow',pass:dock.scrollWidth<=dock.clientWidth+1});
        for(const el of dock.querySelectorAll('button')){const r=el.getBoundingClientRect();checks.push({name:'composite.controlWithinDock',pass:r.left>=dr.left-1&&r.right<=dr.right+1&&r.top>=dr.top-1&&r.bottom<=dr.bottom+1});}
      }
      return{checks,bounds,viewport,dark:document.body.hasAttribute('data-ds-dark-theme')};
    },
    target(selector){const r=get(selector).getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2};},
    async accepted(){await until(()=>get('#editor').textContent===suggestion&&!document.querySelector('[data-gm-next-prompt]'),'inserted not submitted');},
    async disabled(){await until(()=>toggle().getAttribute('aria-pressed')==='false'&&!document.querySelector('[data-gm-next-prompt]'),'disabled');},
  };
}
async function main(config){
  const{app,BrowserWindow,session}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
  app.setPath('userData',path.join(config.output,'electron-profile'));app.disableHardwareAcceleration();
  const result={status:'FAILED',scope:'Actual next-prompt client/native styles; synthetic RPC/composer; no real chat or model request',network:[],consoleErrors:[],phases:[]};let win,timer;
  try{
    timer=setTimeout(()=>{result.error='NEXT_PROMPT_RENDER_TIMEOUT';console.error('NEXT_PROMPT_RENDER_TIMEOUT');require('node:fs').writeFileSync(path.join(config.output,'result.json'),JSON.stringify(result,null,2)+'\n');app.exit(1);},90000);await app.whenReady();
    session.defaultSession.webRequest.onBeforeRequest((d,done)=>{const local=/^(file:|data:|devtools:)/.test(d.url);if(!local)result.network.push(d.url);done({cancel:!local});});
    win=new BrowserWindow({show:false,width:1280,height:960,webPreferences:{offscreen:true,backgroundThrottling:false,sandbox:true,nodeIntegration:false,contextIsolation:true}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('console-message',e=>{if(['warning','error'].includes(e.level))result.consoleErrors.push(e.message);});
    const execute=code=>win.webContents.executeJavaScript(code),click=async selector=>{const p=await execute('nextFixture.target('+JSON.stringify(selector)+')'),x=Math.round(p.x),y=Math.round(p.y);win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x,y});win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x,y});};
    await win.loadFile(config.html);await execute('nextFixture.mount()');
    for(const[size,w,h]of(config.composite?[['wide',1280,960],['sidebar-content',712,800],['narrow-content',512,640]]:[['wide',1280,960],['compact',800,800],['small',480,640]]))for(const dark of[false,true,false]){
      win.setContentSize(w,h);await execute('nextFixture.theme('+!dark+')');await execute('nextFixture.theme('+dark+')');
      const record=await execute('nextFixture.inspect()');record.size=size;record.phase=result.phases.length;
      for(const c of record.checks)assert(c.pass,size+': '+c.name);
      const img=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{win.webContents.removeListener('paint',paint);reject(Error('PAINT_TIMEOUT'));},5000),paint=(_e,_r,image)=>{clearTimeout(timer);win.webContents.removeListener('paint',paint);resolve(image);};win.webContents.on('paint',paint);win.webContents.invalidate();});
      const bytes=img.toPNG();record.screenshot='next-prompt-'+record.phase+'.png';record.screenshotSha256=createHash('sha256').update(bytes).digest('hex');await fs.writeFile(path.join(config.output,record.screenshot),bytes);result.phases.push(record);
    }
    await click('[data-gm-next-prompt] button');await execute('nextFixture.accepted()');
    await execute('nextFixture.newTurn()');await click('[aria-label="Dismiss suggestion"]');await execute('nextFixture.closed()');
    await execute('nextFixture.newTurn()');await click('[aria-pressed]');await execute('nextFixture.disabled()');
    result.calls=await execute('nextFixture.calls');result.browserErrors=await execute('nextFixture.errors');result.insertions=await execute('nextFixture.insertions.length');
    assert.equal(result.insertions,1);assert(result.calls.every(x=>['gmNextPrompt/suggest','gmNextPrompt/cancel',...(config.composite?['gmImageSettings/status']:[])].includes(x)));assert.deepEqual(result.network,[]);assert.deepEqual(result.consoleErrors,[]);assert.deepEqual(result.browserErrors,[]);
    result.interactions={acceptInsertsWithoutSubmitting:true,dismiss:true,toggleDisables:true};result.status='OFFLINE_NATIVE_NEXT_PROMPT_RENDER_PASSED';
  }catch(error){result.error=error.stack;}finally{result.electron=process.versions.electron;await fs.writeFile(path.join(config.output,'result.json'),JSON.stringify(result,null,2)+'\n');clearTimeout(timer);if(win)win.destroy();app.exit(result.status==='OFFLINE_NATIVE_NEXT_PROMPT_RENDER_PASSED'?0:1);}
}
const source=arg('--source'),electron=arg('--electron'),output=arg('--output'),pluginRoot=arg('--plugin-root',root),styleRoot=arg('--style-root',path.join(source,'packages/client/ui-theme/src/styles'));
const composite=process.argv.includes('--composite-dock');
if(!/^electron(?:\.exe)?$/i.test(path.basename(electron)))throw Error('STANDALONE_ELECTRON_CARRIER_REQUIRED');
await fs.mkdir(output,{recursive:false});const fromSource=createRequire(path.join(source,'packages/client/ui-primitives/package.json'));
const assets=[...['base.css','corner-shape.css','design-platform.css','focus.css','onboarding.css','scrollbar.css','gradient-shadow-text.css','shiki.css'].map(n=>({kind:'style',file:path.join(styleRoot,n)})),{kind:'style',file:path.join(source,'packages/client/ui-conversation/src/client/skeleton/InputBar.module.css')},...['react','react-dom'].map(n=>({kind:'script',file:path.join(path.dirname(fromSource.resolve(n+'/package.json')),'umd/'+n+'.development.js')})),{kind:'client',file:path.join(pluginRoot,'plugins/ghostmetal-next-prompt/client.js')}],provenance=[];
if(composite)assets.push({kind:'style',file:path.join(source,'packages/client/ui-chat/src/client/chat/StatsPills.module.css')},{kind:'style',file:path.join(source,'packages/client/ui-conversation/src/client/skeleton/ContextMeter.module.css')},...['images','brand'].map(n=>({kind:'client',file:path.join(pluginRoot,'plugins/ghostmetal-'+n+'/client.js')})));
for(const[i,a]of assets.entries()){const bytes=await fs.readFile(a.file);a.copy='asset-'+i+path.extname(a.file);await fs.writeFile(path.join(output,a.copy),bytes,{flag:'wx'});provenance.push({file:a.file,sha256:sha(bytes)});}
await fs.writeFile(path.join(output,'provenance.json'),JSON.stringify({source,electron,pluginRoot,styleRoot,composite,assets:provenance},null,2)+'\n');await fs.writeFile(path.join(output,'renderer.js'),'('+renderer.toString()+')('+JSON.stringify({composite})+');');
const html=path.join(output,'index.html');await fs.writeFile(html,'<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'">'+assets.filter(a=>a.kind==='style').map(a=>'<link rel="stylesheet" href="'+a.copy+'">').join('')+'<style>body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.5 var(--dsw-font-family)}#composer{position:fixed;bottom:16px;left:16px;right:16px}#editor{height:64px;overflow:auto;padding:12px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);margin-bottom:8px}</style></head><body><div id="composer"></div>'+assets.filter(a=>a.kind==='script').map(a=>'<script src="'+a.copy+'"></script>').join('')+'<script src="renderer.js"></script>'+assets.filter(a=>a.kind==='client').map(a=>'<script src="'+a.copy+'"></script>').join('')+'</body></html>');
const filename=path.join(output,'main.cjs');await fs.writeFile(filename,'('+main.toString()+')('+JSON.stringify({output,html,composite})+');');const env={...process.env,NODE_OPTIONS:''};for(const key of Object.keys(env))if(/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ELECTRON_RUN_AS_NODE/.test(key.toUpperCase()))delete env[key];
const child=spawn(electron,[filename],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});let logs='';for(const stream of[child.stdout,child.stderr])stream.on('data',b=>{if(logs.length<1048576)logs+=b;});const timer=setTimeout(()=>child.kill(),105000),exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);}).finally(()=>clearTimeout(timer));await fs.writeFile(path.join(output,'electron.log'),logs);let rawResult;try{rawResult=await fs.readFile(path.join(output,'result.json'),'utf8');}catch(err){throw Error('NEXT_PROMPT_NO_RESULT (exitCode='+exitCode+'): '+(logs.trim().slice(-2000)||err.message));}const result=JSON.parse(rawResult);console.log(JSON.stringify({status:result.status,exitCode,checks:result.phases.reduce((n,p)=>n+p.checks.length,0),phases:result.phases.length,error:result.error,receipt:path.join(output,'result.json')}));process.exitCode=exitCode===0&&result.status==='OFFLINE_NATIVE_NEXT_PROMPT_RENDER_PASSED'?0:1;
