window.__ModuleLoader__.load({id:'@ghostmetal/harness-laya',factory:require=>{
  const React=require('react'),h=React.createElement,langSubs=new Set();
  let langWatching=false;
  const readLang=()=>typeof document!=='undefined'&&/^ru\b/i.test(document.documentElement?.lang||'')?'ru':'en';
  const subLang=fn=>{
    if(!langWatching&&typeof MutationObserver==='function'&&typeof document!=='undefined'&&document.documentElement){
      langWatching=true;
      new MutationObserver(()=>{for(const f of langSubs)f();}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    }
    langSubs.add(fn);return()=>langSubs.delete(fn);
  };
  const useLang=()=>typeof React.useSyncExternalStore==='function'?React.useSyncExternalStore(subLang,readLang,readLang):readLang();
  const COPY={
    en:{
      errPathTooLong:'The path is too long for the Laya loader on Windows. Choose a shorter cache folder, for example C:\\AI.',
      errAbsCache:'Provide an absolute path for the cache folder.',
      errAbsPython:'Provide an absolute path to Python or leave the field blank.',
      errGeneric:'Laya operation failed. Main chat remains available.',
      checking:'Laya: checking settings…',
      title:'Laya · local routing assistant',
      actualPrefix:' · active: ',
      optionalDesc:'Optional module. Main chat works without it. Does not grant permissions or modify chat history or attachments.',
      installChoice:'Install now or later? Nothing downloads until you click "Install".',
      cacheLabel:'Cache folder (full path)',
      cacheAria:'Laya cache folder',
      pythonLabel:'Python (optional, full path)',
      pythonPlaceholder:'Auto-detect Python 3.12 / 3.14',
      deviceLabel:'Device ',
      auto:'Auto',
      autoStartLabel:'Auto-start Laya and keep loaded in memory',
      modelMeta:(mb,ver)=>'Model: '+mb+' MB, plus Python libraries. Pinned runtime: Laya '+ver+'. Requires a compatible Python; packages install into an isolated environment.',
      hwHint:'CPU builds run on processor; MPS is available on compatible Macs. CUDA/XPU appear only in qualified GPU builds. "Auto" selects only a verified available device.',
      mbUnit:' MB',
      btnRepair:'Verify / repair installation',
      btnInstall:'Install',
      btnSave:'Save settings',
      btnLater:'Later',
      btnCancel:'Cancel',
      btnStop:'Stop',
      btnStart:'Start',
      btnProbe:'Probe devices',
      idleHint:'The model starts on demand and unloads after 5 minutes of inactivity. On failure, standard routing is used.',
      firstRunAria:'Optional Laya installation',
      firstRunTitle:'Add local routing assistant Laya?',
      firstRunDesc:'This is optional. On the next step you can choose the folder and device. Core GM works without downloading the model.',
      btnContinue:'Continue to GM',
      phases:{uninstalled:'Not installed',preparing:'Preparing',downloading:'Downloading',installing:'Installing',verifying:'Verifying runtime bytes',installed:'Installed, stopped',starting:'Loading model',ready:'Ready',cancelled:'Cancelled',error:'Error'},
    },
    ru:{
      errPathTooLong:'Путь слишком длинный для загрузчика Laya в Windows. Выберите более короткую папку кэша, например C:\\AI.',
      errAbsCache:'Укажите полный путь к папке кэша.',
      errAbsPython:'Укажите полный путь к Python или оставьте поле пустым.',
      errGeneric:'Операция Laya не выполнена. Основной чат остаётся доступен.',
      checking:'Laya: проверка настроек…',
      title:'Laya · локальный помощник маршрутизации',
      actualPrefix:' · фактически: ',
      optionalDesc:'Необязательный модуль. Основной чат работает без него. Не выдаёт разрешений и не изменяет историю или вложения.',
      installChoice:'Установить сейчас или позже? До нажатия «Установить» ничего не скачивается.',
      cacheLabel:'Папка кэша (полный путь)',
      cacheAria:'Папка кэша Laya',
      pythonLabel:'Python (необязательно, полный путь)',
      pythonPlaceholder:'Автоматически найти Python 3.12 / 3.14',
      deviceLabel:'Устройство ',
      auto:'Авто',
      autoStartLabel:'Автозапуск Laya при старте и удержание в памяти',
      modelMeta:(mb,ver)=>'Модель: '+mb+' МБ, плюс Python-библиотеки. Runtime закреплён: Laya '+ver+'. Требуется совместимый Python; пакеты устанавливаются в отдельное окружение.',
      hwHint:'Сборка CPU работает на процессоре; MPS доступен на совместимых Mac. CUDA/XPU появятся только в квалифицированной GPU-сборке. «Авто» выбирает только реально доступное устройство.',
      mbUnit:' МБ',
      btnRepair:'Проверить / восстановить установку',
      btnInstall:'Установить',
      btnSave:'Сохранить настройки',
      btnLater:'Позже',
      btnCancel:'Отмена',
      btnStop:'Остановить',
      btnStart:'Запустить',
      btnProbe:'Проверить устройства',
      idleHint:'Модель запускается по кнопке и выгружается после 5 минут бездействия. При сбое используется обычная маршрутизация.',
      firstRunAria:'Необязательная установка Laya',
      firstRunTitle:'Добавить локальный помощник Laya?',
      firstRunDesc:'Это необязательно. В следующем шаге можно выбрать папку и устройство. Основной GM работает и без загрузки модели.',
      btnContinue:'Продолжить в GM',
      phases:{uninstalled:'Не установлен',preparing:'Подготовка',downloading:'Скачивание',installing:'Установка',verifying:'Проверка байтов runtime',installed:'Установлен, остановлен',starting:'Загрузка модели',ready:'Готов',cancelled:'Отменено',error:'Ошибка'},
    },
  };
  const control={font:'500 13px/20px var(--dsw-font-family)',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)',cursor:'pointer'};
  const field={...control,font:'400 13px/20px var(--ds-font-family-code)',display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)',cursor:'text'};
  const panel={font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'};
  const alert={padding:'10px 12px',borderRadius:'var(--dsw-radius-sm, 6px)',border:'1px solid var(--dsw-alias-state-error-primary)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)',fontSize:13};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args){
      const reply=await ctx.connection.rpc.call('/api','gmLayaSettings/'+method,{args:args===undefined?{}:{args}});
      if(!reply.ok){
        const t=COPY[readLang()];
        const messages={CACHE_PATH_TOO_LONG:t.errPathTooLong,ABSOLUTE_CACHE_PATH_REQUIRED:t.errAbsCache,ABSOLUTE_PYTHON_PATH_REQUIRED:t.errAbsPython};
        const code=Object.keys(messages).find(key=>reply.error?.message?.includes(key));
        throw Error(messages[code]||t.errGeneric);
      }
      return reply.value;
    }
    function Settings(){
      const t=COPY[useLang()];
      const [state,setState]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[cache,setCache]=React.useState(''),[python,setPython]=React.useState(''),[device,setDevice]=React.useState('auto'),[autoStart,setAutoStart]=React.useState(false);
      React.useEffect(()=>{let alive=true,timer;async function refresh(){try{const value=await call('status');if(alive)setState(value);}catch(e){if(alive)setError(e.message);}finally{if(alive)timer=setTimeout(refresh,1500);}}refresh();return()=>{alive=false;clearTimeout(timer);};},[]);
      React.useEffect(()=>{if(state){setCache(state.settings.cachePath);setPython(state.settings.python);setDevice(state.settings.device);setAutoStart(!!state.settings.autoStart);}},[state?.settings.cachePath,state?.settings.python,state?.settings.device,state?.settings.autoStart]);
      const active=['preparing','downloading','installing','verifying','starting'].includes(state?.phase),style=control;
      async function action(method,args){setBusy(true);setError('');try{setState(await call(method,args));}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function install(){setBusy(true);setError('');try{await call('configure',{cachePath:cache,python,device,deferred:false,autoStart});setState(await call('install'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function start(){setBusy(true);setError('');try{await call('configure',{cachePath:cache,python,device,deferred:false,autoStart});setState(await call('start'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      if(!state)return h('div',null,error||t.checking);
      return h('section',{'data-gm-laya-settings':true,style:panel},
        h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{fontFamily:'var(--ds-font-family-code)',fontSize:12,color:'var(--dsw-alias-label-secondary)'}},(t.phases[state.phase]??state.phase)+(state.actualDevice?t.actualPrefix+state.actualDevice:'')),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13}},t.optionalDesc),
        !state.installed&&!state.settings.deferred&&h('p',{role:'status',style:{fontSize:13}},t.installChoice),
        h('label',{style:{display:'block',fontSize:13,color:'var(--dsw-alias-label-secondary)'}},t.cacheLabel,h('input',{style:field,value:cache,disabled:busy||active,onChange:e=>setCache(e.target.value),'aria-label':t.cacheAria})),
        h('label',{style:{display:'block',marginTop:12,fontSize:13,color:'var(--dsw-alias-label-secondary)'}},t.pythonLabel,h('input',{style:field,value:python,disabled:busy||active,placeholder:t.pythonPlaceholder,onChange:e=>setPython(e.target.value)})),
        h('label',{style:{display:'block',marginTop:12,fontSize:13,color:'var(--dsw-alias-label-secondary)'}},t.deviceLabel,h('select',{style:{...field,cursor:'pointer'},value:device,disabled:busy||active,onChange:e=>setDevice(e.target.value)},h('option',{value:'auto'},t.auto),...state.devices.map(item=>h('option',{key:item.id,value:item.id},item.name)))),
        h('label',{style:{display:'flex',alignItems:'center',gap:8,marginTop:12,fontSize:13,color:'var(--dsw-alias-label-primary)',cursor:busy||active?'default':'pointer'}},
          h('input',{type:'checkbox',checked:autoStart,disabled:busy||active,onChange:e=>{const next=e.target.checked;setAutoStart(next);if(state.installed)action('configure',{cachePath:cache,python,device,deferred:false,autoStart:next});}}),
          t.autoStartLabel),
        h('p',{style:{fontSize:12,color:'var(--dsw-alias-label-secondary)'}},t.modelMeta((state.checkpoint.bytes/1e6).toFixed(1),state.layaVersion)),
        h('p',{style:{fontSize:12,color:'var(--dsw-alias-label-secondary)'}},t.hwHint),
        state.progress&&h('p',{role:'status',style:{fontFamily:'var(--ds-font-family-code)',fontSize:12}},(state.progress.bytes/1e6).toFixed(1)+' / '+(state.progress.total/1e6).toFixed(1)+t.mbUnit),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}},
          !active&&h('button',{style,disabled:busy,onClick:install},state.installed?t.btnRepair:t.btnInstall),
          !active&&h('button',{style,disabled:busy,onClick:()=>action('configure',{cachePath:cache,python,device,deferred:!state.installed,autoStart})},state.installed?t.btnSave:t.btnLater),
          active&&h('button',{style,disabled:busy,onClick:()=>action(state.phase==='starting'?'stop':'cancel')},t.btnCancel),
          state.installed&&!active&&h('button',{style,disabled:busy,onClick:()=>state.workerRunning?action('stop'):start()},state.workerRunning?t.btnStop:t.btnStart),
          state.installed&&!active&&h('button',{style,disabled:busy,onClick:()=>action('probe')},t.btnProbe)),
        h('p',{style:{fontSize:12,color:'var(--dsw-alias-label-tertiary)'}},t.idleHint),
        (error||state.errorMessage)&&h('p',{role:'alert',style:alert},error||state.errorMessage));
    }
    function FirstRun({complete}){
      const t=COPY[useLang()];
      const [state,setState]=React.useState(null),[expanded,setExpanded]=React.useState(false),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      React.useEffect(()=>{let alive=true;call('status').then(value=>{if(!alive)return;if(value.installed||value.settings.deferred)complete();else setState(value);}).catch(()=>{if(alive)complete();});return()=>{alive=false;};},[complete]);
      async function later(){setBusy(true);setError('');try{await call('configure',{deferred:true});complete();}catch(e){setError(e.message);}finally{setBusy(false);}}
      if(!state)return null;
      // Native onboarding contribution, deliberately non-modal: no focus trap,
      // root inert state, key interception or restriction on the main chat.
      return h('aside',{'data-gm-laya-first-run':true,'aria-label':t.firstRunAria,style:{position:'fixed',right:16,bottom:16,zIndex:30,width:expanded?'min(580px, calc(100vw - 32px))':'min(340px, calc(100vw - 32px))',maxHeight:'75vh',overflow:'auto',boxSizing:'border-box',padding:18,border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-panel)',background:'var(--dsw-alias-bg-layer-2)',color:'var(--dsw-alias-label-primary)',boxShadow:'none',font:'14px/1.5 var(--dsw-font-family)',overflowWrap:'anywhere'}},
        h('div',{'aria-hidden':true,style:{width:44,height:2,background:'var(--dsw-alias-brand-primary)',marginBottom:12}}),
        expanded?h(Settings):h(React.Fragment,null,h('strong',{style:{fontWeight:500,fontSize:15}},t.firstRunTitle),h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'6px 0 0'}},t.firstRunDesc)),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:14,position:'sticky',bottom:0,paddingTop:12,background:'var(--dsw-alias-bg-layer-2)'}},
          !expanded&&h('button',{style:control,disabled:busy,onClick:()=>setExpanded(true)},t.btnInstall),
          !expanded&&h('button',{style:control,disabled:busy,onClick:later},t.btnLater),
          expanded&&h('button',{style:control,disabled:busy,onClick:complete},t.btnContinue)),
        error&&h('p',{role:'alert',style:alert},error));
    }
    ctx.slots.inject('gm.settings.local-modules.item',()=>ctx.slots.register({name:'gm.settings.local-modules.item',id:'gm-laya',order:10},Settings));
    ctx.slots.inject('settings.onboarding',()=>ctx.slots.register({name:'settings.onboarding',id:'gm-laya-first-run',order:1000},FirstRun));
  }};
}});
