window.__ModuleLoader__.load({id:'@ghostmetal/assurance-core',factory:require=>{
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
      errUnavailable:'Terraphim settings are unavailable. Primary search continues to work.',
      reading:'Terraphim: reading status…',
      title:'Terraphim · secondary local search',
      intro:'Primary search works without this component. Download starts only when clicked. Chat history and attachments are never imported or modified.',
      folderLabel:'Component folder (full path)',
      folderAria:'Terraphim folder',
      enableCheckbox:' Enable secondary search after installation',
      downloadMeta:mb=>'Download: '+mb+' MB. Version is pinned; there are no automatic updates.',
      unsupportedMeta:'This architecture is not supported by the component yet.',
      mbUnit:' MB',
      btnVerify:'Verify installation',
      btnInstall:'Download and install',
      btnSave:'Save',
      btnCancel:'Cancel download',
      licenseSummary:'License and provenance',
      licenseBody:'MIT. License file is absent in the pinned tag; notice from a later upstream revision is used. Details and hashes: third_party/terraphim/provenance.json.',
      phases:{uninstalled:'Not installed',unsupported:'No verified build for this platform',preparing:'Preparing',downloading:'Downloading',verifying:'Verifying search runtime',installed:'Installed',cancelled:'Installation cancelled',error:'Installation error'},
      errors:{PYTHON_UNAVAILABLE:'Python was not found in the app bundle.',PROCESS_FAILED:'Could not verify local search. Primary search remains available.',NATIVE_QUALIFICATION_FAILED:'Search verification failed; component was not activated.',INSTALL_CANCELLED:'Installation cancelled.',CACHE_BUSY:'Folder is busy with another installation.',ABSOLUTE_CACHE_PATH_REQUIRED:'Provide an absolute folder path.',DOWNLOAD_IDLE_TIMEOUT:'Download stalled. Retry installation; downloaded bytes are preserved.'},
    },
    ru:{
      errUnavailable:'Настройка Terraphim недоступна. Основной поиск продолжает работать.',
      reading:'Terraphim: чтение состояния…',
      title:'Terraphim · дополнительный локальный поиск',
      intro:'Основной поиск работает без этого компонента. Скачивание начинается только по кнопке. История чатов и вложения не импортируются и не изменяются.',
      folderLabel:'Папка компонента (полный путь)',
      folderAria:'Папка Terraphim',
      enableCheckbox:' Разрешить дополнительный поиск после установки',
      downloadMeta:mb=>'Загрузка: '+mb+' МБ. Версия закреплена; автоматического обновления нет.',
      unsupportedMeta:'Эта архитектура пока не поддерживается компонентом.',
      mbUnit:' МБ',
      btnVerify:'Проверить установку',
      btnInstall:'Скачать и установить',
      btnSave:'Сохранить',
      btnCancel:'Отменить загрузку',
      licenseSummary:'Лицензия и происхождение',
      licenseBody:'MIT. Файл лицензии в закреплённом теге отсутствует; используется уведомление из более позднего upstream. Подробности и хеши: third_party/terraphim/provenance.json.',
      phases:{uninstalled:'Не установлен',unsupported:'Нет проверенной сборки для этой платформы',preparing:'Подготовка',downloading:'Скачивание',verifying:'Проверка реального поиска',installed:'Установлен',cancelled:'Установка отменена',error:'Ошибка установки'},
      errors:{PYTHON_UNAVAILABLE:'Python не найден в сборке приложения.',PROCESS_FAILED:'Не удалось проверить локальный поиск. Основной поиск остаётся доступен.',NATIVE_QUALIFICATION_FAILED:'Проверка поиска не прошла; компонент не активирован.',INSTALL_CANCELLED:'Установка отменена.',CACHE_BUSY:'Папка занята другой установкой.',ABSOLUTE_CACHE_PATH_REQUIRED:'Укажите полный путь к папке.',DOWNLOAD_IDLE_TIMEOUT:'Загрузка остановилась. Повторите установку; скачанная часть сохранена.'},
    },
  };
  const control={font:'500 13px/20px var(--dsw-font-family)',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)',cursor:'pointer'};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args){const reply=await ctx.connection.rpc.call('/api','gmTerraphimSettings/'+method,{args:args===undefined?{}:{args}});if(!reply.ok)throw Error(reply.error?.message??COPY[readLang()].errUnavailable);return reply.value;}
    function Settings(){
      const t=COPY[useLang()];
      const [state,setState]=React.useState(null),[cache,setCache]=React.useState(''),[enabled,setEnabled]=React.useState(true),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
      const alive=React.useRef(true),revision=React.useRef(0),inAction=React.useRef(false);
      React.useEffect(()=>{alive.current=true;let timer;
        async function refresh(){try{if(!inAction.current){const id=revision.current,value=await call('status');if(alive.current&&id===revision.current)setState(value);}}catch(e){if(alive.current)setError(e.message);}finally{if(alive.current)timer=setTimeout(refresh,1500);}}
        refresh();return()=>{alive.current=false;revision.current++;clearTimeout(timer);};},[]);
      React.useEffect(()=>{if(state){setCache(state.settings.cachePath);setEnabled(state.enabled);}},[state?.settings.cachePath,state?.enabled]);
      async function action(method){const id=++revision.current;inAction.current=true;setBusy(true);setError('');
        try{if(method!=='cancel')await call('configure',{cachePath:cache,enabled});const value=await call(method==='save'?'status':method);if(alive.current&&id===revision.current)setState(value);}
        catch(e){if(alive.current&&id===revision.current)setError(e.message);}finally{if(alive.current&&id===revision.current){setBusy(false);inAction.current=false;}}}
      if(!state)return h('p',null,error||t.reading);
      const style=control;
      return h('section',{'data-gm-terraphim-settings':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'}},
        h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{fontFamily:'var(--ds-font-family-code)',fontSize:12,color:'var(--dsw-alias-label-secondary)'}},(t.phases[state.phase]??state.phase)+(state.version?' · '+state.version:'')),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13}},t.intro),
        h('label',{style:{display:'block',fontSize:13,color:'var(--dsw-alias-label-secondary)'}},t.folderLabel,h('input',{'aria-label':t.folderAria,style:{...style,font:'400 13px/20px var(--ds-font-family-code)',display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)',cursor:'text'},value:cache,disabled:busy||state.active,onChange:e=>setCache(e.target.value)})),
        h('label',{style:{display:'flex',gap:8,alignItems:'flex-start',marginTop:12,fontSize:13}},h('input',{type:'checkbox',style:{marginTop:4,flexShrink:0,accentColor:'var(--dsw-alias-button-primary-fill)'},checked:enabled,disabled:busy||state.active,onChange:e=>setEnabled(e.target.checked)}),t.enableCheckbox),
        h('p',{style:{fontSize:12,color:'var(--dsw-alias-label-secondary)'}},state.supported?t.downloadMeta((state.bytes/1e6).toFixed(1)):t.unsupportedMeta),
        state.progress&&h('p',{role:'status',style:{fontFamily:'var(--ds-font-family-code)',fontSize:12}},(state.progress.bytes/1e6).toFixed(1)+' / '+(state.progress.total/1e6).toFixed(1)+t.mbUnit),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}},
          !state.active&&state.supported&&h('button',{style,disabled:busy,onClick:()=>action('install')},state.installed?t.btnVerify:t.btnInstall),
          !state.active&&h('button',{style,disabled:busy,onClick:()=>action('save')},t.btnSave),
          state.active&&h('button',{style,disabled:busy,onClick:()=>action('cancel')},t.btnCancel)),
        h('details',{style:{marginTop:10}},h('summary',{style:{cursor:'pointer',fontSize:13,color:'var(--dsw-alias-label-secondary)'}},t.licenseSummary),h('p',{style:{fontSize:12,color:'var(--dsw-alias-label-tertiary)'}},t.licenseBody)),
        (error||state.error)&&h('p',{role:'alert',style:{padding:'10px 12px',borderRadius:'var(--dsw-radius-sm, 6px)',border:'1px solid var(--dsw-alias-state-error-primary)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)',fontSize:13}},t.errors[error||state.error]??(error||state.error)));
    }
    ctx.slots.inject('gm.settings.local-modules.item',()=>ctx.slots.register({name:'gm.settings.local-modules.item',id:'gm-terraphim',order:20},Settings));
  }};
}});
