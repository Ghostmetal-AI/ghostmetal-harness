window.__ModuleLoader__.load({id:'@ghostmetal/harness-images',factory:require=>{
  const React=require('react'),h=React.createElement,listeners=new Set();
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args) {
      const result=await ctx.connection.rpc.call('/api','gmImageSettings/'+method,{args:args===undefined?{}:{args}});
      if(!result.ok)throw Error('Не удалось загрузить или сохранить настройки изображений.');
      return result.value;
    }
    // One profile-wide preference reaches both native tools and child-process
    // presentation scripts. Per-chat controls stay hidden until session context
    // propagation through the real shell runtime is independently verified.
    function Picker({sessionId,useSession,globalOnly=true,placement='above'}) {
      const id=globalOnly?undefined:sessionId, [state,setState]=React.useState(null),[models,setModels]=React.useState([]),
        [open,setOpen]=React.useState(false),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      const revision=React.useRef(0),anchor=React.useRef(null),panel=React.useRef(null), running=useSession?useSession(s=>s.running):false;
      // Scope and placement are independent. The native popover top layer avoids
      // clipping by composer/settings scroll containers, without moving React DOM.
      React.useLayoutEffect(()=>{
        if(!open||!panel.current||!anchor.current)return;
        const el=panel.current;
        const position=()=>{
          const rect=anchor.current.getBoundingClientRect(),gap=6,margin=12;
          const above=rect.top-gap-margin,below=innerHeight-rect.bottom-gap-margin;
          const preferAbove=placement==='above';
          const up=preferAbove?(above>=Math.min(el.scrollHeight,380)||above>=below):!(below>=Math.min(el.scrollHeight,380)||below>=above);
          el.style.maxHeight=Math.max(40,Math.min(380,up?above:below))+'px';
          const bounds=el.getBoundingClientRect();
          el.style.left=Math.max(margin,Math.min(rect.left,innerWidth-bounds.width-margin))+'px';
          el.style.top=Math.max(margin,Math.min(up?rect.top-gap-bounds.height:rect.bottom+gap,innerHeight-bounds.height-margin))+'px';
        };
        const toggle=e=>{if(e.newState==='closed')setOpen(false);};
        el.addEventListener('toggle',toggle);el.showPopover();position();
        const observer=new ResizeObserver(position);observer.observe(el);observer.observe(anchor.current);
        window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
        return()=>{observer.disconnect();el.removeEventListener('toggle',toggle);window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);if(el.matches(':popover-open'))el.hidePopover();};
      },[open,placement]);
      const refresh=React.useCallback(async()=>{
        const at=++revision.current;
        try{const value=await call('status',id?{sessionId:id}:{});if(at===revision.current)setState(value);}
        catch(e){if(at===revision.current)setError(e.message);}
      },[id]);
      React.useEffect(()=>{refresh();listeners.add(refresh);return()=>{revision.current++;listeners.delete(refresh);};},[refresh]);
      React.useEffect(()=>{
        if(!open)return;
        let alive=true;setError('');
        call('catalog').then(r=>{if(alive)setModels(r.models);}).catch(()=>{if(alive)setError('Каталог временно недоступен. Текущий выбор сохранён.');});
        return()=>{alive=false;};
      },[open]);
      async function change(model){
        const at=revision.current;setBusy(true);setError('');
        try{const value=await call('set',{model:model==='inherit'?null:model,...(id?{sessionId:id}:{})});if(at===revision.current)setState(value);for(const listener of listeners)listener();}
        catch(e){if(at===revision.current)setError(e.message);}finally{setBusy(false);}
      }
      const selected=id?(state?.sessionModel??'inherit'):(state?.defaultModel??'auto');
      const effective=state?.effectiveModel, label=effective==='auto'?'Авто':effective??'Загрузка…';
      const selectedModel=models.find(m=>m.id===effective);
      const base={font:'inherit',color:'var(--dsw-alias-label-primary)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 8px)',padding:'6px 10px',background:'var(--dsw-alias-bg-layer-2)'};
      return h('div',{'data-gm-image-picker':id?'session':'default',style:{fontFamily:'inherit',fontSize:12,display:'inline-flex',flex:'none',position:'relative'}},
        h('button',{ref:anchor,type:'button','aria-haspopup':'dialog','aria-expanded':open,'aria-label':'Выбор модели изображений',onClick:()=>setOpen(!open),style:{font:'inherit',fontSize:'var(--dsh-content-font-size-secondary, 13px)',lineHeight:'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',color:'var(--dsw-alias-label-tertiary)',border:0,borderRadius:'var(--dsw-radius-sm, 8px)',padding:'1px 8px',background:open?'var(--dsw-alias-interactive-bg-hover)':'transparent',whiteSpace:'nowrap',cursor:'pointer'}},'Изображения: '+label+' ▾'),
        open&&h('div',{ref:panel,popover:'auto',role:'dialog','aria-label':'Настройки изображений',style:{font:'inherit',lineHeight:'20px',color:'var(--dsw-alias-label-secondary)',background:'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2))',backdropFilter:'var(--dsw-menu-backdrop-filter)',border:0,borderRadius:'var(--dsw-radius-lg, 16px)',padding:12,margin:0,inset:'auto',position:'fixed',width:320,boxSizing:'border-box',maxWidth:'calc(100vw - 24px)',maxHeight:'min(380px, calc(100dvh - 24px))',overflowY:'auto','--dsw-elevation-stroke-color':'var(--dsw-alias-border-l1)',boxShadow:'var(--dsw-elevation-prominent)'}},
          h('label',{style:{display:'block',marginBottom:6}},id?'Модель изображений в этом чате':'Модель изображений по умолчанию',
            h('select',{'aria-label':id?'Модель изображений в чате':'Модель изображений по умолчанию',value:selected,disabled:busy||!!running||!state,onChange:e=>change(e.target.value),style:{...base,display:'block',width:'100%',marginTop:6}},
              id&&h('option',{value:'inherit'},'По умолчанию ('+(state?.defaultModel==='auto'?'Авто':state?.defaultModel??'…')+')'),
              h('option',{value:'auto'},'Авто · баланс качества, скорости и цены'),
              selected!=='auto'&&selected!=='inherit'&&!models.some(m=>m.id===selected)&&h('option',{value:selected},selected+' · недоступна в каталоге'),
              ...models.map(m=>h('option',{key:m.id,value:m.id,disabled:!!m.availability&&m.availability!=='available'},m.id+(m.capabilities?.image_editing?' · создание и правка':' · создание')+(m.availability&&m.availability!=='available'?' · недоступна':''))))),
          h('p',{style:{margin:'8px 0'}},'Авто проверяет поддержку создания или правки, затем учитывает тип задачи и доступные цены.'),
          selectedModel&&!selectedModel.capabilities?.image_editing&&h('p',{style:{margin:'7px 0'}},'Эта модель не редактирует изображения. Для правки предложим сменить модель; сами её не подменим.'),
          h('p',{style:{margin:'8px 0',color:'var(--dsw-alias-label-tertiary)'}},'Применяется ко всем чатам этого профиля.'),
          running&&h('p',null,'Дождитесь завершения текущего ответа перед сменой модели.'),
          state&&!state.persistent&&h('p',{role:'status'},'Настройка доступна только до закрытия этого профиля.'),
          error&&h('p',{role:'alert'},error),
          h('button',{type:'button',onClick:()=>setOpen(false),style:base},'Закрыть')));
    }
    const DefaultPicker=()=>h(Picker,{globalOnly:true,placement:'below'});
    ctx.slots.inject('conversation.composer.dock',()=>ctx.slots.register({name:'conversation.composer.dock',id:'gm-image-model',order:40},Picker));
    ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'gm-image-default',order:45},DefaultPicker));
  }};
}});
