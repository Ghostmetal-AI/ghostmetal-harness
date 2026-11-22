window.__ModuleLoader__.load({id:'@ghostmetal/harness-laya',factory:require=>{
  const React=require('react'),h=React.createElement;
  const control={font:'inherit',lineHeight:'20px',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 11px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)'};
  const field={...control,display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)'};
  const panel={font:'inherit',lineHeight:1.5,padding:'12px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'};
  const alert={padding:10,borderRadius:'var(--dsw-radius-md)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)'};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args){const reply=await ctx.connection.rpc.call('/api','gmLayaSettings/'+method,{args:args===undefined?{}:{args}});if(!reply.ok){const messages={CACHE_PATH_TOO_LONG:'Путь слишком длинный для загрузчика Laya в Windows. Выберите более короткую папку кэша, например C:\\AI.',ABSOLUTE_CACHE_PATH_REQUIRED:'Укажите полный путь к папке кэша.',ABSOLUTE_PYTHON_PATH_REQUIRED:'Укажите полный путь к Python или оставьте поле пустым.'};const code=Object.keys(messages).find(key=>reply.error?.message?.includes(key));throw Error(messages[code]||'Операция Laya не выполнена. Основной чат остаётся доступен.');}return reply.value;}
    function Settings(){
      const [state,setState]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),[cache,setCache]=React.useState(''),[python,setPython]=React.useState(''),[device,setDevice]=React.useState('auto');
      React.useEffect(()=>{let alive=true,timer;async function refresh(){try{const value=await call('status');if(alive)setState(value);}catch(e){if(alive)setError(e.message);}finally{if(alive)timer=setTimeout(refresh,1500);}}refresh();return()=>{alive=false;clearTimeout(timer);};},[]);
      React.useEffect(()=>{if(state){setCache(state.settings.cachePath);setPython(state.settings.python);setDevice(state.settings.device);}},[state?.settings.cachePath,state?.settings.python,state?.settings.device]);
      const phases={uninstalled:'Не установлен',preparing:'Подготовка',downloading:'Скачивание',installing:'Установка',verifying:'Проверка байтов runtime',installed:'Установлен, остановлен',starting:'Загрузка модели',ready:'Готов',cancelled:'Отменено',error:'Ошибка'};
      const active=['preparing','downloading','installing','verifying','starting'].includes(state?.phase),style=control;
      async function action(method,args){setBusy(true);setError('');try{setState(await call(method,args));}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function install(){setBusy(true);setError('');try{await call('configure',{cachePath:cache,python,device,deferred:false});setState(await call('install'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function start(){setBusy(true);setError('');try{await call('configure',{cachePath:cache,python,device,deferred:false});setState(await call('start'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      if(!state)return h('div',null,error||'Laya: проверка настроек…');
      return h('section',{'data-gm-laya-settings':true,style:panel},
        h('strong',null,'Laya · локальный помощник маршрутизации'),
        h('p',null,(phases[state.phase]??state.phase)+(state.actualDevice?' · фактически: '+state.actualDevice:'')),
        h('p',null,'Необязательный модуль. Основной чат работает без него. Не выдаёт разрешений и не изменяет историю или вложения.'),
        !state.installed&&!state.settings.deferred&&h('p',{role:'status'},'Установить сейчас или позже? До нажатия «Установить» ничего не скачивается.'),
        h('label',{style:{display:'block'}},'Папка кэша (полный путь)',h('input',{style:field,value:cache,disabled:busy||active,onChange:e=>setCache(e.target.value),'aria-label':'Папка кэша Laya'})),
        h('label',{style:{display:'block',marginTop:12}},'Python (необязательно, полный путь)',h('input',{style:field,value:python,disabled:busy||active,placeholder:'Автоматически найти Python 3.12 / 3.14',onChange:e=>setPython(e.target.value)})),
        h('label',{style:{display:'block',marginTop:12}},'Устройство ',h('select',{style:field,value:device,disabled:busy||active,onChange:e=>setDevice(e.target.value)},h('option',{value:'auto'},'Авто'),...state.devices.map(item=>h('option',{key:item.id,value:item.id},item.name)))),
        h('p',null,'Модель: '+(state.checkpoint.bytes/1e6).toFixed(1)+' МБ, плюс Python-библиотеки. Runtime закреплён: Laya '+state.layaVersion+'. Требуется совместимый Python; пакеты устанавливаются в отдельное окружение.'),
        h('p',null,'Сборка CPU работает на процессоре; MPS доступен на совместимых Mac. CUDA/XPU появятся только в квалифицированной GPU-сборке. «Авто» выбирает только реально доступное устройство.'),
        state.progress&&h('p',{role:'status'},(state.progress.bytes/1e6).toFixed(1)+' / '+(state.progress.total/1e6).toFixed(1)+' МБ'),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
          !active&&h('button',{style,disabled:busy,onClick:install},state.installed?'Проверить / восстановить установку':'Установить'),
          !active&&h('button',{style,disabled:busy,onClick:()=>action('configure',{cachePath:cache,python,device,deferred:!state.installed})},state.installed?'Сохранить настройки':'Позже'),
          active&&h('button',{style,disabled:busy,onClick:()=>action(state.phase==='starting'?'stop':'cancel')},'Отмена'),
          state.installed&&!active&&h('button',{style,disabled:busy,onClick:()=>state.workerRunning?action('stop'):start()},state.workerRunning?'Остановить':'Запустить'),
          state.installed&&!active&&h('button',{style,disabled:busy,onClick:()=>action('probe')},'Проверить устройства')),
        h('p',null,'Модель запускается по кнопке и выгружается после 5 минут бездействия. При сбое используется обычная маршрутизация.'),
        (error||state.errorMessage)&&h('p',{role:'alert',style:alert},error||state.errorMessage));
    }
    function FirstRun({complete}){
      const [state,setState]=React.useState(null),[expanded,setExpanded]=React.useState(false),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      React.useEffect(()=>{let alive=true;call('status').then(value=>{if(!alive)return;if(value.installed||value.settings.deferred)complete();else setState(value);}).catch(()=>{if(alive)complete();});return()=>{alive=false;};},[complete]);
      async function later(){setBusy(true);setError('');try{await call('configure',{deferred:true});complete();}catch(e){setError(e.message);}finally{setBusy(false);}}
      if(!state)return null;
      const button=control;
      // Native onboarding contribution, deliberately non-modal: no focus trap,
      // root inert state, key interception or restriction on the main chat.
      return h('aside',{'data-gm-laya-first-run':true,'aria-label':'Необязательная установка Laya',style:{position:'fixed',right:16,bottom:16,zIndex:30,width:expanded?'min(580px, calc(100vw - 32px))':'min(340px, calc(100vw - 32px))',maxHeight:'75vh',overflow:'auto',boxSizing:'border-box',padding:16,border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-panel)',background:'var(--dsw-alias-bg-layer-2)',color:'var(--dsw-alias-label-primary)',boxShadow:'var(--dsw-elevation-prominent)',font:'inherit',lineHeight:1.5,overflowWrap:'anywhere'}},
        expanded?h(Settings):h(React.Fragment,null,h('strong',null,'Добавить локальный помощник Laya?'),h('p',null,'Это необязательно. В следующем шаге можно выбрать папку и устройство. Основной GM работает и без загрузки модели.')),
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap',marginTop:12,position:'sticky',bottom:0,paddingTop:12,background:'var(--dsw-alias-bg-layer-2)'}},
          !expanded&&h('button',{style:button,disabled:busy,onClick:()=>setExpanded(true)},'Установить'),
          !expanded&&h('button',{style:button,disabled:busy,onClick:later},'Позже'),
          expanded&&h('button',{style:button,disabled:busy,onClick:complete},'Продолжить в GM')),
        error&&h('p',{role:'alert',style:alert},error));
    }
    ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'gm-laya',order:55},Settings));
    ctx.slots.inject('settings.onboarding',()=>ctx.slots.register({name:'settings.onboarding',id:'gm-laya-first-run',order:1000},FirstRun));
  }};
}});
