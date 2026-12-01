import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

// Actual plugin clients + native CSS + Electron. RPC is deliberately synthetic;
// no installed profile, model, credential store, download or service is used.
const repo=path.resolve(import.meta.dirname,'../..'),sha=b=>createHash('sha256').update(b).digest('hex');
const option=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
function renderer(){
  const h=React.createElement,components=new Map(),calls=[];
  let root,current='laya',stateKind='default';
  const laya=()=>({phase:stateKind==='installed'?'installed':'uninstalled',installed:stateKind==='installed',workerRunning:false,actualDevice:null,settings:{cachePath:'/synthetic/local-model-cache/long-directory-for-layout-check',python:'',device:'auto',deferred:false},devices:[{id:'cpu',name:'CPU · процессор'}],checkpoint:{bytes:678000000},layaVersion:'0.4.30',errorMessage:'Синтетическая ошибка для проверки оформления.'});
  const terraphim=()=>({phase:'installed',installed:true,active:false,supported:true,enabled:true,version:'1.21.14',bytes:12000000,settings:{cachePath:'/synthetic/terraphim-cache/long-directory-for-layout-check'},error:'PROCESS_FAILED'});
  const connectors=()=>({error:null,presets:[{id:'deepseek',name:'DeepSeek',keyRequired:true,description:'Синтетический шаблон подключения.'},{id:'custom-http',name:'Другой HTTPS MCP',description:'Синтетический HTTPS-шаблон.'},{id:'custom-stdio',name:'Локальная команда',description:'Синтетический локальный шаблон.'}],connections:[{id:'synthetic',label:'Локальный сервер · проверка длинного названия',preset:'custom-stdio',enabled:false,status:'disconnected',command:'/synthetic/very-long-directory/tools/example-server'}]});
  const ctx={slots:{inject:(_name,fn)=>fn(),register:(options,component)=>components.set(options.id,component)},connection:{rpc:{call:async(endpoint,method)=>{
    calls.push({endpoint,method});if(endpoint!=='/api')throw Error('UNEXPECTED_ENDPOINT');
    if(method==='gmLayaSettings/status')return{ok:true,value:laya()};
    if(method==='gmTerraphimSettings/status')return{ok:true,value:terraphim()};
    if(method==='gmConnectors/status')return{ok:true,value:connectors()};
    throw Error('MUTATING_OR_UNEXPECTED_RPC: '+method);
  }}}};
  window.__ModuleLoader__={load:({factory})=>factory(name=>{if(name==='react')return React;throw Error('UNEXPECTED_DEPENDENCY');}).apply(ctx)};
  const wait=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const find=(selector,scope=document)=>{const el=scope.querySelector(selector);if(!el)throw Error('MISSING_ELEMENT: '+selector);return el;};
  const button=(text,scope=document)=>{const el=[...scope.querySelectorAll('button')].find(x=>x.textContent===text);if(!el)throw Error('MISSING_BUTTON: '+text);return el;};
  const token=(name,prop)=>{if(!getComputedStyle(document.body).getPropertyValue(name).trim())throw Error('MISSING_TOKEN: '+name);const el=document.createElement('span');el.style[prop]='var('+name+')';document.body.appendChild(el);const value=getComputedStyle(el)[prop];el.remove();return value;};
  window.fixture={calls,
    async mount(kind){
      if(root)root.unmount();current=kind;stateKind=kind==='laya-installed'?'installed':'default';
      const id=kind.startsWith('onboarding')?'gm-laya-first-run':kind.startsWith('laya')?'gm-laya':kind==='terraphim'?'gm-terraphim':'gm-connectors';
      const Component=components.get(id);if(!Component)throw Error('REAL_COMPONENT_NOT_REGISTERED: '+id);
      root=ReactDOM.createRoot(find('#root'));root.render(h(Component,{complete(){}}));
      for(let i=0;i<100;i++){await wait();if(document.querySelector('button'))break;}
      find('button');
      if(kind==='connectors'){
        button('Add connector').click();await wait();
        const select=find('select');select.value='custom-stdio';select.dispatchEvent(new Event('change',{bubbles:true}));await wait();
        if(find('form').querySelectorAll('input').length!==5)throw Error('CUSTOM_FORM_NOT_RENDERED');
      }
      if(kind==='onboarding-expanded'){button('Install').click();for(let i=0;i<100;i++){await wait();if(document.querySelector('[data-gm-laya-settings]'))break;}find('[data-gm-laya-settings]');}
      await wait();
    },
    async inspect(dark){
      document.body.toggleAttribute('data-ds-dark-theme',dark);await wait();
      const panel=find(current.startsWith('onboarding')?'[data-gm-laya-first-run]':current.startsWith('laya')?'[data-gm-laya-settings]':current==='terraphim'?'[data-gm-terraphim-settings]':'[data-gm-connectors]');
      const checks=[],add=(name,pass,details={})=>checks.push({name,pass,...details});
      const equal=(name,el,prop,tok)=>{const actual=getComputedStyle(el)[prop],expected=token(tok,prop);add(name,actual===expected,{actual,expected,token:tok});};
      equal('panel.text',panel,'color','--dsw-alias-label-primary');
      if(current.startsWith('onboarding')){equal('panel.background',panel,'backgroundColor','--dsw-alias-bg-layer-2');equal('panel.border',panel,'borderTopColor','--dsw-alias-border-l3');equal('panel.radius',panel,'borderTopLeftRadius','--dsw-radius-panel');}
      add('viewport.no-horizontal-overflow',document.documentElement.scrollWidth<=innerWidth+1,{scrollWidth:document.documentElement.scrollWidth,width:innerWidth});
      const bounds=panel.getBoundingClientRect();add('panel.in-viewport',bounds.left>=-1&&bounds.right<=innerWidth+1,{left:bounds.left,right:bounds.right,width:innerWidth});
      add('panel.no-horizontal-overflow',panel.scrollWidth<=panel.clientWidth+1,{scrollWidth:panel.scrollWidth,clientWidth:panel.clientWidth});
      if(current==='onboarding-expanded'){const r=button('Continue to GM',panel).getBoundingClientRect();add('onboarding.continue-visible',r.top>=bounds.top&&r.bottom<=Math.min(bounds.bottom,innerHeight)+1,{top:r.top,bottom:r.bottom,panelBottom:bounds.bottom});}
      let count=0;
      for(const el of panel.querySelectorAll('button,input:not([type=checkbox]),select')){
        const name=el.tagName.toLowerCase()+'-'+count++,rect=el.getBoundingClientRect();
        add(name+'.inside-panel',rect.left>=bounds.left-1&&rect.right<=bounds.right+1,{left:rect.left,right:rect.right});
        add(name+'.min-height',rect.height>=35.5,{height:rect.height});
        equal(name+'.text',el,'color','--dsw-alias-label-primary');equal(name+'.radius',el,'borderTopLeftRadius','--dsw-radius-sm');
        equal(name+'.background',el,'backgroundColor',el.tagName==='BUTTON'?'--dsw-alias-button-elevated-fill':'--dsw-alias-bg-layer-1');
        equal(name+'.border',el,'borderTopColor',el.tagName==='BUTTON'?'--dsw-alias-border-l3':'--dsw-alias-border-l4');
        if(el.tagName!=='BUTTON')add(name+'.label-alignment',Math.abs(rect.left-el.parentElement.getBoundingClientRect().left)<=1);
      }
      const buttons=[...panel.querySelectorAll('button')];
      for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++){
        if(buttons[i].parentElement!==buttons[j].parentElement)continue;
        const a=buttons[i].getBoundingClientRect(),b=buttons[j].getBoundingClientRect();
        if(Math.abs(a.top-b.top)<=1)add('button-row-height-'+i+'-'+j,Math.abs(a.height-b.height)<=1,{leftHeight:a.height,rightHeight:b.height});
      }
      for(const [i,error] of [...panel.querySelectorAll('[role=alert]')].entries()){equal('alert-'+i+'.text',error,'color','--dsw-alias-state-error-primary');equal('alert-'+i+'.background',error,'backgroundColor','--dsw-alias-interactive-bg-hover-danger');}
      const samples=[{name:'page',x:innerWidth-5,y:5,expected:getComputedStyle(document.body).backgroundColor}];
      const first=panel.querySelector('input:not([type=checkbox]),button');if(first){const r=first.getBoundingClientRect();if(r.top>=0&&r.bottom<innerHeight)samples.push({name:'control',x:r.right-6,y:r.top+r.height/2,expected:getComputedStyle(first).backgroundColor});}
      return{kind:current,dark,width:innerWidth,checks,samples};
    },
    async raster(dataURL,samples){const img=new Image();img.src=dataURL;await img.decode();const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(img,0,0);return samples.map(s=>{const expected=/^rgb\((\d+), (\d+), (\d+)\)$/.exec(s.expected)?.slice(1).map(Number);if(!expected)throw Error('OPAQUE_SAMPLE_REQUIRED');const x=Math.round(s.x*canvas.width/innerWidth),y=Math.round(s.y*canvas.height/innerHeight),actual=[...context.getImageData(x,y,1,1).data];return{name:s.name,actual,expected,pass:actual[3]===255&&expected.every((v,i)=>Math.abs(v-actual[i])<=2)};});}
  };
}
async function main(config){
  const {app,BrowserWindow,session}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
  app.setPath('userData',path.join(config.output,'electron-profile'));app.disableHardwareAcceleration();
  const result={status:'FAILED',phases:[],networkRequests:0,rendererErrors:[],syntheticRpc:true};let win,timer;
  try{
    timer=setTimeout(()=>{result.error='SETTINGS_RENDER_TIMEOUT';console.error('SETTINGS_RENDER_TIMEOUT');require('node:fs').writeFileSync(path.join(config.output,'result.json'),JSON.stringify(result,null,2));app.exit(1);},90000);await app.whenReady();
    session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{const allowed=/^(file:|data:|devtools:)/.test(details.url);if(!allowed)result.networkRequests++;callback({cancel:!allowed});});
    win=new BrowserWindow({show:false,width:960,height:1100,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:true}});win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('console-message',event=>{if(['warning','error'].includes(event.level))result.rendererErrors.push(event.message);});
    await win.loadFile(config.html);
    for(const width of [960,480]){
      win.setContentSize(width,1100);
      for(const kind of ['laya','laya-installed','terraphim','connectors','onboarding','onboarding-expanded']){
        await win.webContents.executeJavaScript('fixture.mount('+JSON.stringify(kind)+')');
        for(const dark of [false,true]){
          const record=await win.webContents.executeJavaScript('fixture.inspect('+dark+')');record.screenshot=kind+'-'+width+'-'+(dark?'dark':'light')+'.png';
          if(record.checks.some(x=>!x.pass)){result.phases.push(record);throw Error('SETTINGS_CHECK_FAILED: '+kind+'/'+width+'/'+dark+' '+record.checks.filter(x=>!x.pass).map(x=>x.name).join(','));}
          const painted=await new Promise((resolve,reject)=>{
            let busy=false,done=false;const clean=()=>{done=true;clearTimeout(deadline);win.webContents.removeListener('paint',paint);};
            const deadline=setTimeout(()=>{clean();reject(Error('SETTINGS_PAINT_TIMEOUT'));},5000);
            const paint=async(_event,_dirty,image)=>{if(done||busy)return;busy=true;try{const checks=await win.webContents.executeJavaScript('fixture.raster('+JSON.stringify(image.toDataURL())+','+JSON.stringify(record.samples)+')');if(done)return;if(checks.every(x=>x.pass)){clean();resolve({image,checks});}else{busy=false;win.webContents.invalidate();}}catch(e){clean();reject(e);}};
            win.webContents.on('paint',paint);win.webContents.invalidate();
          });
          const png=painted.image.toPNG();record.rasterChecks=painted.checks;record.screenshotSha256=createHash('sha256').update(png).digest('hex');await fs.writeFile(path.join(config.output,record.screenshot),png);result.phases.push(record);
        }
      }
    }
    result.calls=await win.webContents.executeJavaScript('fixture.calls');
    if(result.networkRequests||result.rendererErrors.length)throw Error('SETTINGS_NETWORK_OR_RENDERER_ERROR');
    for(let i=0;i<result.phases.length;i+=2)if(result.phases[i].screenshotSha256===result.phases[i+1].screenshotSha256)throw Error('THEME_PAINT_UNCHANGED');
    result.status='OFFLINE_MODULE_SETTINGS_RENDER_PASSED';
  }catch(error){result.error=error.stack;}
  finally{result.electron=process.versions.electron;await fs.writeFile(path.join(config.output,'result.json'),JSON.stringify(result,null,2));clearTimeout(timer);win?.destroy();app.exit(result.status==='OFFLINE_MODULE_SETTINGS_RENDER_PASSED'?0:1);}
}
const source=option('--source'),electron=option('--electron'),output=option('--output'),styleRoot=option('--style-root'),pluginRoot=option('--plugin-root')??repo;
if(![source,electron,output,styleRoot,pluginRoot].every(x=>x&&path.isAbsolute(x)))throw Error('Absolute --source --electron --output --style-root and optional --plugin-root required');
await fs.mkdir(output,{recursive:false});
const requireSource=createRequire(path.join(source,'packages/client/ui-primitives/package.json'));
const assets=[...['base.css','corner-shape.css','design-platform.css','focus.css','onboarding.css','scrollbar.css','gradient-shadow-text.css','shiki.css'].map(name=>({kind:'style',file:path.join(styleRoot,name)})),...['react','react-dom'].map(name=>({kind:'script',file:path.join(path.dirname(requireSource.resolve(name+'/package.json')),'umd/'+name+'.development.js')}))];
const provenance=[];
for(const [i,asset] of assets.entries()){const bytes=await fs.readFile(asset.file);asset.copy='asset-'+i+path.extname(asset.file);provenance.push({file:asset.file,sha256:sha(bytes)});await fs.writeFile(path.join(output,asset.copy),bytes);}
for(const name of ['laya','assurance','connectors']){const file=path.join(pluginRoot,'plugins/ghostmetal-'+name+'/client.js'),bytes=await fs.readFile(file);provenance.push({file,sha256:sha(bytes)});await fs.writeFile(path.join(output,name+'.js'),bytes);}
await fs.writeFile(path.join(output,'provenance.json'),JSON.stringify({scope:'Real clients and native CSS; synthetic RPC; no live profile',source,styleRoot,pluginRoot,assets:provenance},null,2));
await fs.writeFile(path.join(output,'renderer.js'),'('+renderer.toString()+')();');
const html=path.join(output,'index.html');
await fs.writeFile(html,'<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; connect-src \'none\'">'+assets.filter(x=>x.kind==='style').map(x=>'<link rel="stylesheet" href="'+x.copy+'">').join('')+'<style>body{margin:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.5 var(--dsw-font-family)}#root{box-sizing:border-box;width:100%;max-width:628px;margin:0 auto;padding:24px}</style><div id="root"></div>'+assets.filter(x=>x.kind==='script').map(x=>'<script src="'+x.copy+'"></script>').join('')+'<script src="renderer.js"></script>'+['laya','assurance','connectors'].map(x=>'<script src="'+x+'.js"></script>').join(''));
const mainFile=path.join(output,'main.cjs');await fs.writeFile(mainFile,'('+main.toString()+')('+JSON.stringify({output,html})+');');
const env={...process.env,NODE_OPTIONS:''};for(const key of Object.keys(env))if(/API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ELECTRON_RUN_AS_NODE/.test(key.toUpperCase()))delete env[key];
const child=spawn(electron,[mainFile],{windowsHide:true,env,stdio:['ignore','pipe','pipe']});let logs='';for(const stream of [child.stdout,child.stderr])stream.on('data',b=>logs+=b);
const exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});await fs.writeFile(path.join(output,'electron.log'),logs);
let rawResult;try{rawResult=await fs.readFile(path.join(output,'result.json'),'utf8');}catch(err){throw Error('MODULE_SETTINGS_NO_RESULT (exitCode='+exitCode+'): '+(logs.trim().slice(-2000)||err.message));}const result=JSON.parse(rawResult);console.log(JSON.stringify({status:result.status,exitCode,phases:result.phases.length,checks:result.phases.reduce((n,p)=>n+p.checks.length,0),error:result.error}));process.exitCode=exitCode===0&&result.status==='OFFLINE_MODULE_SETTINGS_RENDER_PASSED'?0:1;
