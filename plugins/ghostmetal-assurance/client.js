window.__ModuleLoader__.load({id:'@ghostmetal/assurance-core',factory:require=>{
  const React=require('react'),h=React.createElement;
  const control={font:'inherit',lineHeight:'20px',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 11px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)'};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args){const reply=await ctx.connection.rpc.call('/api','gmTerraphimSettings/'+method,{args:args===undefined?{}:{args}});if(!reply.ok)throw Error(reply.error?.message??'Настройка Terraphim недоступна. Основной поиск продолжает работать.');return reply.value;}
    function Settings(){
      const [state,setState]=React.useState(null),[cache,setCache]=React.useState(''),[enabled,setEnabled]=React.useState(true),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
      const alive=React.useRef(true),revision=React.useRef(0),inAction=React.useRef(false);
      React.useEffect(()=>{alive.current=true;let timer;
        async function refresh(){try{if(!inAction.current){const id=revision.current,value=await call('status');if(alive.current&&id===revision.current)setState(value);}}catch(e){if(alive.current)setError(e.message);}finally{if(alive.current)timer=setTimeout(refresh,1500);}}
        refresh();return()=>{alive.current=false;revision.current++;clearTimeout(timer);};},[]);
      React.useEffect(()=>{if(state){setCache(state.settings.cachePath);setEnabled(state.enabled);}},[state?.settings.cachePath,state?.enabled]);
      async function action(method){const id=++revision.current;inAction.current=true;setBusy(true);setError('');
        try{if(method!=='cancel')await call('configure',{cachePath:cache,enabled});const value=await call(method==='save'?'status':method);if(alive.current&&id===revision.current)setState(value);}
        catch(e){if(alive.current&&id===revision.current)setError(e.message);}finally{if(alive.current&&id===revision.current){setBusy(false);inAction.current=false;}}}
      if(!state)return h('p',null,error||'Terraphim: чтение состояния…');
      const style=control;
      const phases={uninstalled:'Не установлен',unsupported:'Нет проверенной сборки для этой платформы',preparing:'Подготовка',downloading:'Скачивание',verifying:'Проверка реального поиска',installed:'Установлен',cancelled:'Установка отменена',error:'Ошибка установки'};
      const errors={PYTHON_UNAVAILABLE:'Python не найден в сборке приложения.',PROCESS_FAILED:'Не удалось проверить локальный поиск. Основной поиск остаётся доступен.',NATIVE_QUALIFICATION_FAILED:'Проверка поиска не прошла; компонент не активирован.',INSTALL_CANCELLED:'Установка отменена.',CACHE_BUSY:'Папка занята другой установкой.',ABSOLUTE_CACHE_PATH_REQUIRED:'Укажите полный путь к папке.',DOWNLOAD_IDLE_TIMEOUT:'Загрузка остановилась. Повторите установку; скачанная часть сохранена.'};
      return h('section',{'data-gm-terraphim-settings':true,style:{font:'inherit',lineHeight:1.5,padding:'12px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'}},
        h('strong',null,'Terraphim · дополнительный локальный поиск'),
        h('p',null,(phases[state.phase]??state.phase)+(state.version?' · '+state.version:'')),
        h('p',null,'Основной поиск работает без этого компонента. Скачивание начинается только по кнопке. История чатов и вложения не импортируются и не изменяются.'),
        h('label',{style:{display:'block'}},'Папка компонента (полный путь)',h('input',{'aria-label':'Папка Terraphim',style:{...style,display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)'},value:cache,disabled:busy||state.active,onChange:e=>setCache(e.target.value)})),
        h('label',{style:{display:'flex',gap:8,alignItems:'flex-start',marginTop:12}},h('input',{type:'checkbox',style:{marginTop:4,flexShrink:0,accentColor:'var(--dsw-alias-button-primary-fill)'},checked:enabled,disabled:busy||state.active,onChange:e=>setEnabled(e.target.checked)}),' Разрешить дополнительный поиск после установки'),
        h('p',null,state.supported?'Загрузка: '+(state.bytes/1e6).toFixed(1)+' МБ. Версия закреплена; автоматического обновления нет.':'Эта архитектура пока не поддерживается компонентом.'),
        state.progress&&h('p',{role:'status'},(state.progress.bytes/1e6).toFixed(1)+' / '+(state.progress.total/1e6).toFixed(1)+' МБ'),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
          !state.active&&state.supported&&h('button',{style,disabled:busy,onClick:()=>action('install')},state.installed?'Проверить установку':'Скачать и установить'),
          !state.active&&h('button',{style,disabled:busy,onClick:()=>action('save')},'Сохранить'),
          state.active&&h('button',{style,disabled:busy,onClick:()=>action('cancel')},'Отменить загрузку')),
        h('details',null,h('summary',null,'Лицензия и происхождение'),h('p',null,'MIT. Файл лицензии в закреплённом теге отсутствует; используется уведомление из более позднего upstream. Подробности и хеши: third_party/terraphim/provenance.json.')),
        (error||state.error)&&h('p',{role:'alert',style:{padding:10,borderRadius:'var(--dsw-radius-md)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)'}},errors[error||state.error]??(error||state.error)));
    }
    ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'gm-terraphim',order:56},Settings));
  }};
}});
