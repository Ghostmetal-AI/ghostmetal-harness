window.__ModuleLoader__.load({id:'@ghostmetal/harness-connectors',factory:require=>{
  const React=require('react'),h=React.createElement;
  return{inject:['slots','connection'],apply(ctx){
    const errors={WAIT_FOR_ACTIVE_TURN:'Дождитесь завершения ответа.',CONNECTOR_STORE_UNAVAILABLE:'Системное хранилище ключей недоступно. Ключ не сохранён.',CONNECTOR_KEY_REQUIRED:'Укажите свой API-ключ.',ABSOLUTE_EXECUTABLE_REQUIRED:'Укажите полный путь к программе.',MCP_CONNECT_FAILED:'Не удалось подключиться. Проверьте адрес, ключ и доступность сервера.',LOCAL_COMMAND_CONFIRMATION_REQUIRED:'Подтвердите запуск указанной программы.',LOCAL_COMMAND_REVIEW_REQUIRED:'Сначала просмотрите актуальную команду.',USE_SECRET_FIELD:'Передавайте ключ через отдельное поле и переменную окружения, не в аргументах программы.',OWNER_REQUIRED:'Настройки подключений доступны только владельцу приложения.'};
    async function call(method,args){const result=await ctx.connection.rpc.call('/api','gmConnectors/'+method,{args:args===undefined?{}:{args}});if(!result.ok)throw Error(errors[result.error?.message]||'Операция не выполнена. Проверьте параметры подключения.');return result.value;}
    function Settings(){
      const[state,setState]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[open,setOpen]=React.useState(false),
        [preset,setPreset]=React.useState('deepseek'),[key,setKey]=React.useState(''),[url,setUrl]=React.useState(''),[command,setCommand]=React.useState(''),
        [args,setArgs]=React.useState('[]'),[keyEnv,setKeyEnv]=React.useState(''),[cwd,setCwd]=React.useState(''),[confirmed,setConfirmed]=React.useState({}),[previews,setPreviews]=React.useState({});
      React.useEffect(()=>{let live=true;call('status').then(x=>{if(live)setState(x);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
      async function act(method,payload){setBusy(true);setError('');try{setState(await call(method,payload));if(method==='save'){setKey('');setOpen(false);}}catch(e){setError(e.message);}finally{setBusy(false);}}
      async function preview(id){setBusy(true);setError('');try{const value=await call('previewCommand',{id});setPreviews(current=>({...current,[id]:value}));setConfirmed(current=>({...current,[id]:false}));}catch(e){setError(e.message);}finally{setBusy(false);}}
      const style={font:'inherit',lineHeight:'20px',minHeight:36,maxWidth:'100%',boxSizing:'border-box',padding:'7px 11px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm)'};
      const inputStyle={...style,display:'block',width:'100%',minWidth:0,marginTop:4,background:'var(--dsw-alias-bg-layer-1)',borderColor:'var(--dsw-alias-border-l4)'};
      const field=(label,value,change,extra={})=>h('label',{style:{display:'block',minWidth:0}},label,h('input',{...extra,value,onChange:e=>change(e.target.value),disabled:busy,style:inputStyle}));
      const selected=state?.presets.find(x=>x.id===preset);
      return h('section',{'data-gm-connectors':true,style:{font:'inherit',lineHeight:1.5,padding:'12px 0',width:'100%',maxWidth:580,minWidth:0,boxSizing:'border-box',color:'var(--dsw-alias-label-primary)',overflowWrap:'anywhere'}},h('strong',null,'MCP · подключения'),
        h('p',null,'Добавьте нужные инструменты со своими ключами. Сохраняем ключи в защищённом хранилище системы. Чат автоматически другим сервисам не передаётся.'),
        state?.connections.map(item=>h('div',{key:item.id,style:{padding:12,margin:'12px 0',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-md)',background:'var(--dsw-alias-bg-layer-1)'}},h('strong',null,item.label),h('p',null,item.status==='registered'?'Включено · инструментов: '+item.toolCount:item.status==='connecting'?'Подключение…':item.status==='failed'?'Ошибка подключения':'Отключено'),
          item.status==='registered'&&h('small',null,'Доступность соединения проверяется при вызове инструмента.'),
          item.endpoint&&h('small',null,item.endpoint),item.command&&h('code',{style:{display:'block',wordBreak:'break-all'}},item.command),
          item.preset==='custom-stdio'&&!item.enabled&&h('div',null,
            h('button',{style,disabled:busy,onClick:()=>preview(item.id)},'Просмотреть команду'),
            previews[item.id]&&h('div',null,
              h('pre',{style:{whiteSpace:'pre-wrap',wordBreak:'break-all'}},JSON.stringify({command:previews[item.id].command,args:previews[item.id].args,cwd:previews[item.id].cwd,envNames:previews[item.id].envNames},null,2)),
              h('label',{style:{display:'block'}},h('input',{type:'checkbox',checked:!!confirmed[item.id],onChange:e=>setConfirmed({...confirmed,[item.id]:e.target.checked})}),' Разрешаю запуск этой команды. Программа может обращаться к файлам и сети.'))),
          h('div',{style:{display:'flex',flexWrap:'wrap',gap:8,marginTop:12}},
            h('button',{style,disabled:busy||(!item.enabled&&item.preset==='custom-stdio'&&(!previews[item.id]||!confirmed[item.id])),onClick:()=>act(item.enabled?'disconnect':'connect',{id:item.id,confirmCommand:!!confirmed[item.id],reviewToken:previews[item.id]?.reviewToken})},item.enabled?'Отключить':'Подключить'),
            !item.enabled&&h('button',{style,disabled:busy,onClick:()=>act('remove',{id:item.id})},'Удалить')))),
        h('button',{style,disabled:busy||!state||!!state.error,onClick:()=>{setOpen(!open);setKey('');}},open?'Отмена':'Добавить подключение'),
        open&&h('form',{style:{display:'grid',gap:12,marginTop:12},onSubmit:e=>{e.preventDefault();let parsed;try{parsed=JSON.parse(args);}catch{setError('Аргументы должны быть JSON-массивом строк.');return;}act('save',{preset,key,url,command,args:parsed,cwd,keyEnv});}},
          h('select',{style:inputStyle,value:preset,onChange:e=>{setPreset(e.target.value);setKey('');}},...(state?.presets||[]).map(p=>h('option',{key:p.id,value:p.id},p.name))),
          h('p',null,selected?.description),
          preset==='custom-http'&&field('HTTPS-адрес MCP (без ключа в URL)',url,setUrl),
          preset==='custom-stdio'&&h('div',{style:{display:'grid',gap:12}},field('Полный путь к программе',command,setCommand),field('Аргументы · JSON-массив',args,setArgs),field('Рабочая папка · необязательно',cwd,setCwd),field('Имя переменной для ключа · если нужен',keyEnv,setKeyEnv)),
          field(selected?.keyRequired?'API-ключ / токен':'API-ключ · необязательно',key,setKey,{type:'password',autoComplete:'off',spellCheck:false}),
          h('p',null,'«Сохранить» не запускает сервер. Подключение включается отдельной кнопкой; после этого восстанавливается при запуске приложения.'),
          h('button',{type:'submit',disabled:busy,style:{...style,justifySelf:'start'}},'Сохранить')),
        (error||state?.error)&&h('p',{role:'alert',style:{padding:10,borderRadius:'var(--dsw-radius-md)',background:'var(--dsw-alias-interactive-bg-hover-danger)',color:'var(--dsw-alias-state-error-primary)'}},error||'Хранилище подключений недоступно. Проверьте системное хранилище ключей.'));
    }
    ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'gm-connectors',order:55},Settings));
  }};
}});
