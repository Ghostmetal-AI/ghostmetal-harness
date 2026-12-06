window.__ModuleLoader__.load({id:'@ghostmetal/harness-connectors',factory:require=>{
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
      errors:{
        WAIT_FOR_ACTIVE_TURN:'Wait for the current response to finish.',
        CONNECTOR_STORE_UNAVAILABLE:'System credential store is unavailable. The key was not saved.',
        CONNECTOR_KEY_REQUIRED:'Enter your API key.',
        ABSOLUTE_EXECUTABLE_REQUIRED:'Provide an absolute path to the executable.',
        MCP_CONNECT_FAILED:'Connection failed. Check the address, key, and server availability.',
        LOCAL_COMMAND_CONFIRMATION_REQUIRED:'Confirm execution of the specified program.',
        LOCAL_COMMAND_REVIEW_REQUIRED:'Review the current command first.',
        USE_SECRET_FIELD:'Pass keys via the secret field and environment variable, not in command arguments.',
        OWNER_REQUIRED:'Connector settings are available to the app owner only.',
      },
      errGeneric:'Operation failed. Check connector parameters.',
      title:'MCP · connectors',
      intro:'Add tools with your own keys. Keys are stored in the system credential vault. Chat content is never sent to external services automatically.',
      statusRegistered:n=>'Enabled · tools: '+n,
      statusConnecting:'Connecting…',
      statusFailed:'Connection error',
      statusDisconnected:'Disconnected',
      availabilityNote:'Connection reachability is checked when a tool is invoked.',
      previewBtn:'Preview command',
      confirmCheckbox:' I allow running this command. The program may access files and the network.',
      disconnect:'Disconnect',
      connect:'Connect',
      remove:'Remove',
      cancel:'Cancel',
      add:'Add connector',
      errArgsJson:'Arguments must be a JSON array of strings.',
      urlLabel:'HTTPS MCP address (without key in URL)',
      cmdLabel:'Full path to executable',
      argsLabel:'Arguments · JSON array',
      cwdLabel:'Working folder · optional',
      envLabel:'Key environment variable name · if needed',
      keyReqLabel:'API key / token',
      keyOptLabel:'API key · optional',
      saveHint:'"Save" does not start the server. Enable the connection separately; once enabled it reconnects on app startup.',
      save:'Save',
      storeError:'Connector storage is unavailable. Check the system credential vault.',
    },
    ru:{
      errors:{
        WAIT_FOR_ACTIVE_TURN:'Дождитесь завершения ответа.',
        CONNECTOR_STORE_UNAVAILABLE:'Системное хранилище ключей недоступно. Ключ не сохранён.',
        CONNECTOR_KEY_REQUIRED:'Укажите свой API-ключ.',
        ABSOLUTE_EXECUTABLE_REQUIRED:'Укажите полный путь к программе.',
        MCP_CONNECT_FAILED:'Не удалось подключиться. Проверьте адрес, ключ и доступность сервера.',
        LOCAL_COMMAND_CONFIRMATION_REQUIRED:'Подтвердите запуск указанной программы.',
        LOCAL_COMMAND_REVIEW_REQUIRED:'Сначала просмотрите актуальную команду.',
        USE_SECRET_FIELD:'Передавайте ключ через отдельное поле и переменную окружения, не в аргументах программы.',
        OWNER_REQUIRED:'Настройки подключений доступны только владельцу приложения.',
      },
      errGeneric:'Операция не выполнена. Проверьте параметры подключения.',
      title:'MCP · подключения',
      intro:'Добавьте нужные инструменты со своими ключами. Сохраняем ключи в защищённом хранилище системы. Чат автоматически другим сервисам не передаётся.',
      statusRegistered:n=>'Включено · инструментов: '+n,
      statusConnecting:'Подключение…',
      statusFailed:'Ошибка подключения',
      statusDisconnected:'Отключено',
      availabilityNote:'Доступность соединения проверяется при вызове инструмента.',
      previewBtn:'Просмотреть команду',
      confirmCheckbox:' Разрешаю запуск этой команды. Программа может обращаться к файлам и сети.',
      disconnect:'Отключить',
      connect:'Подключить',
      remove:'Удалить',
      cancel:'Отмена',
      add:'Добавить подключение',
      errArgsJson:'Аргументы должны быть JSON-массивом строк.',
      urlLabel:'HTTPS-адрес MCP (без ключа в URL)',
      cmdLabel:'Полный путь к программе',
      argsLabel:'Аргументы · JSON-массив',
      cwdLabel:'Рабочая папка · необязательно',
      envLabel:'Имя переменной для ключа · если нужен',
      keyReqLabel:'API-ключ / токен',
      keyOptLabel:'API-ключ · необязательно',
      saveHint:'«Сохранить» не запускает сервер. Подключение включается отдельной кнопкой; после этого восстанавливается при запуске приложения.',
      save:'Сохранить',
      storeError:'Хранилище подключений недоступно. Проверьте системное хранилище ключей.',
    },
  };
  return{inject:['slots','connection'],apply(ctx){
    async function call(method,args){
      const result=await ctx.connection.rpc.call('/api','gmConnectors/'+method,{args:args===undefined?{}:{args}});
      if(!result.ok){const t=COPY[readLang()];throw Error(t.errors[result.error?.message]||t.errGeneric);}
      return result.value;
    }
    function Settings(){
      const t=COPY[useLang()];
      const[state,setState]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[open,setOpen]=React.useState(false),
        [preset,setPreset]=React.useState('deepseek'),[key,setKey]=React.useState(''),[url,setUrl]=React.useState(''),[command,setCommand]=React.useState(''),
        [args,setArgs]=React.useState('[]'),[keyEnv,setKeyEnv]=React.useState(''),[cwd,setCwd]=React.useState(''),[confirmed,setConfirmed]=React.useState({}),[previews,setPreviews]=React.useState({});
      React.useEffect(()=>{let live=true;call('status').then(x=>{if(live)setState(x);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
      async function act(method,payload){setBusy(true);setError('');try{setState(await call(method,payload));if(method==='save'){setKey('');setOpen(false);}}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function preview(id){setBusy(true);setError('');try{const value=await call('previewCommand',{id});setPreviews(current=>({...current,[id]:value}));setConfirmed(current=>({...current,[id]:false}));}catch(e){setError(e.message);}finally{setBusy(false);}}
      const style={font:'500 13px/20px var(--dsw-font-family)',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)',cursor:'pointer'};
      const inputStyle={...style,font:'400 13px/20px var(--ds-font-family-code)',display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)',cursor:'text'};
      const field=(label,value,change,extra={})=>h('label',{style:{display:'block',minWidth:0,fontSize:13,color:'var(--dsw-alias-label-secondary)'}},label,h('input',{...extra,value,onChange:e=>change(e.target.value),disabled:busy,style:inputStyle}));
      const selected=state?.presets.find(x=>x.id===preset);
      return h('section',{'data-gm-connectors':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'}},h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13}},t.intro),
        state?.connections.map(item=>h('div',{key:item.id,style:{padding:14,margin:'12px 0',border:'1px solid var(--dsw-alias-border-l2)',borderRadius:'var(--dsw-radius-md, 10px)',background:'var(--dsw-alias-bg-layer-1)'}},h('strong',{style:{fontWeight:500}},item.label),h('p',{style:{fontFamily:'var(--ds-font-family-code)',fontSize:12,color:'var(--dsw-alias-label-secondary)',margin:'4px 0 6px'}},item.status==='registered'?t.statusRegistered(item.toolCount):item.status==='connecting'?t.statusConnecting:item.status==='failed'?t.statusFailed:t.statusDisconnected),
          item.status==='registered'&&h('small',{style:{display:'block',color:'var(--dsw-alias-label-tertiary)',fontSize:12}},t.availabilityNote),
          item.endpoint&&h('small',{style:{display:'block',fontFamily:'var(--ds-font-family-code)',color:'var(--dsw-alias-label-secondary)',fontSize:12}},item.endpoint),item.command&&h('code',{style:{display:'block',fontFamily:'var(--ds-font-family-code)',fontSize:12,wordBreak:'break-all'}},item.command),
          item.preset==='custom-stdio'&&!item.enabled&&h('div',{style:{marginTop:8}},
            h('button',{style,disabled:busy,onClick:()=>preview(item.id)},t.previewBtn),
            previews[item.id]&&h('div',{style:{marginTop:8}},
              h('pre',{style:{whiteSpace:'pre-wrap',wordBreak:'break-all',fontFamily:'var(--ds-font-family-code)',fontSize:12}},JSON.stringify({command:previews[item.id].command,args:previews[item.id].args,cwd:previews[item.id].cwd,envNames:previews[item.id].envNames},null,2)),
              h('label',{style:{display:'block',fontSize:13}},h('input',{type:'checkbox',checked:!!confirmed[item.id],onChange:e=>setConfirmed({...confirmed,[item.id]:e.target.checked})}),t.confirmCheckbox))),
          h('div',{style:{display:'flex',flexWrap:'wrap',gap:8,marginTop:12}},
            h('button',{style,disabled:busy||(!item.enabled&&item.preset==='custom-stdio'&&(!previews[item.id]||!confirmed[item.id])),onClick:()=>act(item.enabled?'disconnect':'connect',{id:item.id,confirmCommand:!!confirmed[item.id],reviewToken:previews[item.id]?.reviewToken})},item.enabled?t.disconnect:t.connect),
            !item.enabled&&h('button',{style,disabled:busy,onClick:()=>act('remove',{id:item.id})},t.remove)))),
        h('button',{style,disabled:busy||!state||!!state.error,onClick:()=>{setOpen(!open);setKey('');}},open?t.cancel:t.add),
        open&&h('form',{style:{display:'grid',gap:12,marginTop:12},onSubmit:e=>{e.preventDefault();let parsed;try{parsed=JSON.parse(args);}catch{setError(t.errArgsJson);return;}act('save',{preset,key,url,command,args:parsed,cwd,keyEnv});}},
          h('select',{style:{...inputStyle,cursor:'pointer'},value:preset,onChange:e=>{setPreset(e.target.value);setKey('');}},...(state?.presets||[]).map(p=>h('option',{key:p.id,value:p.id},p.name))),
          h('p',{style:{margin:0,fontSize:13,color:'var(--dsw-alias-label-secondary)'}},selected?.description),
          preset==='custom-http'&&field(t.urlLabel,url,setUrl),
          preset==='custom-stdio'&&h('div',{style:{display:'grid',gap:12}},field(t.cmdLabel,command,setCommand),field(t.argsLabel,args,setArgs),field(t.cwdLabel,cwd,setCwd),field(t.envLabel,keyEnv,setKeyEnv)),
          field(selected?.keyRequired?t.keyReqLabel:t.keyOptLabel,key,setKey,{type:'password',autoComplete:'off',spellCheck:false}),
          h('p',{style:{margin:0,fontSize:12,color:'var(--dsw-alias-label-tertiary)'}},t.saveHint),
          h('button',{type:'submit',disabled:busy,style:{...style,justifySelf:'start'}},t.save)),
        (error||state?.error)&&h('p',{role:'alert',style:{padding:'10px 12px',borderRadius:'var(--dsw-radius-sm, 6px)',border:'1px solid var(--dsw-alias-state-error-primary)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)',fontSize:13}},error||t.storeError));
    }
    ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'gm-connectors',order:30,label:()=>readLang()==='ru'?'Коннекторы (MCP)':'Connectors (MCP)'},Settings));
  }};
}});
