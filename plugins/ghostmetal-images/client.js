window.__ModuleLoader__.load({id:'@ghostmetal/harness-images',factory:require=>{
  const React=require('react'),h=React.createElement,listeners=new Set(),langSubs=new Set();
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
      errLoad:'Could not load or save image settings.',
      errCatalog:'Catalog is temporarily unavailable. Your current selection is kept.',
      auto:'Auto',
      autoSub:'Balanced quality, speed & cost',
      loading:'Loading…',
      triggerAria:'Select image model',
      triggerPrefix:'Images: ',
      menuAria:'Image model',
      menuHeading:'Image model',
      unavailableInCatalog:'Unavailable in catalog',
      capEdit:'Generate & edit',
      capGen:'Generate only',
      unavailable:'Unavailable',
      waitTurn:'Wait for the current response to finish.',
      sessionOnly:'Saved for this session only.',
      defaultTitle:'Default image model',
      defaultDesc:'Model used for generating and editing images unless overridden in a conversation.',
    },
    ru:{
      errLoad:'Не удалось загрузить или сохранить настройки изображений.',
      errCatalog:'Каталог временно недоступен. Текущий выбор сохранён.',
      auto:'Авто',
      autoSub:'Баланс качества, скорости и цены',
      loading:'Загрузка…',
      triggerAria:'Выбор модели изображений',
      triggerPrefix:'Изображения: ',
      menuAria:'Модель изображений',
      menuHeading:'Модель изображений',
      unavailableInCatalog:'Недоступна в каталоге',
      capEdit:'Создание и правка',
      capGen:'Только создание',
      unavailable:'Недоступна',
      waitTurn:'Дождитесь завершения текущего ответа.',
      sessionOnly:'Сохраняется до закрытия профиля.',
      defaultTitle:'Модель изображений по умолчанию',
      defaultDesc:'Модель для создания и редактирования изображений, если не выбрана другая в чате.',
    },
  };
  const checkIcon=()=>h('svg',{viewBox:'0 0 16 16',width:14,height:14,fill:'none',stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,style:{display:'block',flexShrink:0}},
    h('path',{d:'M3.5 8.5 6.5 11.5 12.5 4.8'}));
  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args) {
      const result=await ctx.connection.rpc.call('/api','gmImageSettings/'+method,{args:args===undefined?{}:{args}});
      if(!result.ok)throw Error(COPY[readLang()].errLoad);
      return result.value;
    }
    // Single-step profile-wide image model picker: clicking the trigger opens a direct
    // top-layer menu of models; clicking any model applies it immediately and closes.
    function Picker({sessionId,useSession,globalOnly=true,placement='above'}) {
      const lang=useLang(),t=COPY[lang];
      const id=globalOnly?undefined:sessionId, [state,setState]=React.useState(null),[models,setModels]=React.useState([]),
        [open,setOpen]=React.useState(false),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      const revision=React.useRef(0),anchor=React.useRef(null),panel=React.useRef(null), running=useSession?useSession(s=>s.running):false;
      // Scope and placement are independent. The native popover top layer avoids
      // clipping by composer/settings scroll containers, without moving React DOM.
      React.useLayoutEffect(()=>{
        if(!open||!panel.current||!anchor.current)return;
        const el=panel.current;
        let posRaf=0;
        const position=()=>{
          posRaf=0;
          if(!panel.current||!anchor.current)return;
          const rect=anchor.current.getBoundingClientRect(),gap=6,margin=12;
          const above=rect.top-gap-margin,below=innerHeight-rect.bottom-gap-margin;
          const preferAbove=placement==='above';
          const up=preferAbove?(above>=Math.min(el.scrollHeight,360)||above>=below):!(below>=Math.min(el.scrollHeight,360)||below>=above);
          const nextMax=Math.max(40,Math.min(360,up?above:below))+'px';
          if(el.style.maxHeight!==nextMax)el.style.maxHeight=nextMax;
          const bounds=el.getBoundingClientRect();
          const nextLeft=Math.max(margin,Math.min(rect.left,innerWidth-bounds.width-margin))+'px';
          const nextTop=Math.max(margin,Math.min(up?rect.top-gap-bounds.height:rect.bottom+gap,innerHeight-bounds.height-margin))+'px';
          if(el.style.left!==nextLeft)el.style.left=nextLeft;
          if(el.style.top!==nextTop)el.style.top=nextTop;
        };
        const schedulePosition=()=>{if(!posRaf)posRaf=requestAnimationFrame(position);};
        const toggle=e=>{if(e.newState==='closed')setOpen(false);};
        el.addEventListener('toggle',toggle);el.showPopover();position();
        const observer=new ResizeObserver(schedulePosition);observer.observe(el);observer.observe(anchor.current);
        window.addEventListener('resize',schedulePosition,{passive:true});window.addEventListener('scroll',schedulePosition,{capture:true,passive:true});
        return()=>{if(posRaf)cancelAnimationFrame(posRaf);observer.disconnect();el.removeEventListener('toggle',toggle);window.removeEventListener('resize',schedulePosition);window.removeEventListener('scroll',schedulePosition,true);if(el.matches(':popover-open'))el.hidePopover();};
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
        call('catalog').then(r=>{if(alive)setModels(r.models);}).catch(()=>{if(alive)setError(COPY[readLang()].errCatalog);});
        return()=>{alive=false;};
      },[open]);
      async function change(model){
        if(busy||running||!state)return;
        const at=revision.current;setBusy(true);setError('');
        try{
          const value=await call('set',{model:model==='inherit'?null:model,...(id?{sessionId:id}:{})});
          if(at===revision.current){setState(value);setOpen(false);}
          for(const listener of listeners)listener();
        }
        catch(e){if(at===revision.current)setError(e.message);}finally{setBusy(false);}
      }
      const selected=id?(state?.sessionModel??'inherit'):(state?.defaultModel??'auto');
      const effective=state?.effectiveModel, label=effective==='auto'?t.auto:effective??t.loading;
      const locked=busy||!!running||!state;
      const options=[
        {value:'auto',title:t.auto,sub:t.autoSub,disabled:false,mono:false},
        ...(selected!=='auto'&&selected!=='inherit'&&!models.some(m=>m.id===selected)
          ?[{value:selected,title:selected,sub:t.unavailableInCatalog,disabled:true,mono:true}]
          :[]),
        ...models.map(m=>{
          const unavailable=!!m.availability&&m.availability!=='available';
          const cap=m.capabilities?.image_editing?t.capEdit:t.capGen;
          return {value:m.id,title:m.id,sub:unavailable?cap+' · '+t.unavailable:cap,disabled:unavailable,mono:true};
        }),
      ];
      return h('div',{'data-gm-image-picker':id?'session':'default',style:{fontFamily:'inherit',fontSize:12,display:'inline-flex',flex:'none',position:'relative'}},
        h('button',{ref:anchor,type:'button','aria-haspopup':'menu','aria-expanded':open,'aria-label':t.triggerAria,onClick:()=>setOpen(!open),style:{font:'inherit',fontSize:'var(--dsh-content-font-size-secondary, 13px)',lineHeight:'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',color:'var(--dsw-alias-label-tertiary)',border:0,borderRadius:'var(--dsw-radius-sm, 6px)',padding:'1px 8px',background:open?'var(--dsw-alias-interactive-bg-hover)':'transparent',whiteSpace:'nowrap',cursor:'pointer'}},t.triggerPrefix+label+' ▾'),
        open&&h('div',{ref:panel,popover:'auto',role:'menu','aria-label':t.menuAria,'data-menu-material':'true','data-gm-image-menu':'true','data-anchor-side':placement==='above'?'top':'bottom',style:{font:'13px/20px var(--dsw-font-family)',color:'var(--dsw-alias-label-secondary)',background:'var(--dsw-specific-menu, var(--dsw-alias-bg-layer-2))',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-lg, 10px)',padding:6,margin:0,inset:'auto',position:'fixed',width:280,boxSizing:'border-box',maxWidth:'calc(100vw - 24px)',maxHeight:'min(360px, calc(100dvh - 24px))',overflowY:'auto',overflowX:'hidden',boxShadow:'none'}},
          h('div',{style:{padding:'4px 8px 5px',fontSize:11,fontWeight:500,lineHeight:'16px',color:'var(--dsw-alias-label-tertiary)'}},t.menuHeading),
          h('div',{style:{display:'flex',flexDirection:'column',gap:2}},
            ...options.map(opt=>{
              const active=selected===opt.value;
              const isDisabled=locked||opt.disabled;
              return h('button',{
                key:opt.value,
                type:'button',
                role:'menuitemradio',
                'aria-checked':active,
                'data-gm-image-option':opt.value,
                disabled:isDisabled,
                onClick:()=>change(opt.value),
                style:{
                  display:'flex',
                  alignItems:'center',
                  justifyContent:'space-between',
                  gap:10,
                  width:'100%',
                  padding:'6px 8px',
                  border:0,
                  borderRadius:'var(--dsw-radius-sm, 6px)',
                  background:active?'var(--dsw-alias-interactive-bg-hover)':'transparent',
                  color:isDisabled?'var(--dsw-alias-label-tertiary)':'var(--dsw-alias-label-primary)',
                  textAlign:'left',
                  cursor:isDisabled?'not-allowed':'pointer',
                  opacity:opt.disabled?0.55:1,
                  boxSizing:'border-box',
                },
              },
                h('span',{style:{display:'flex',flexDirection:'column',minWidth:0,flex:1,gap:1}},
                  h('span',{style:{fontFamily:opt.mono?'var(--ds-font-family-code)':'var(--dsw-font-family)',fontSize:opt.mono?12:13,fontWeight:500,lineHeight:'18px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},opt.title),
                  h('span',{style:{fontSize:11,lineHeight:'15px',color:'var(--dsw-alias-label-tertiary)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},opt.sub)),
                active&&h('span',{style:{color:'var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary))',flexShrink:0}},checkIcon()));
            })),
          running&&h('p',{style:{margin:'6px 8px 2px',fontSize:11.5,lineHeight:'16px',color:'var(--dsw-alias-label-tertiary)'}},t.waitTurn),
          state&&!state.persistent&&h('p',{role:'status',style:{margin:'6px 8px 2px',fontSize:11.5,lineHeight:'16px',color:'var(--dsw-alias-label-tertiary)'}},t.sessionOnly),
          error&&h('p',{role:'alert',style:{margin:'6px 8px 2px',fontSize:11.5,lineHeight:'16px',color:'var(--dsw-alias-state-error-primary)'}},error)));
    }
    function DefaultPicker() {
      const t=COPY[useLang()];
      return h('div',{'data-gm-image-default':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'8px 0 4px',maxWidth:580,color:'var(--dsw-alias-label-primary)'}},
        h('strong',{style:{display:'block',fontWeight:500,fontSize:15,marginBottom:4}},t.defaultTitle),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'0 0 10px'}},t.defaultDesc),
        h(Picker,{globalOnly:true,placement:'below'}));
    }
    ctx.slots.inject('conversation.composer.dock',()=>ctx.slots.register({name:'conversation.composer.dock',id:'gm-image-model',order:40},Picker));
    ctx.slots.inject('settings.models.footer',()=>ctx.slots.register({name:'settings.models.footer',id:'gm-image-default',order:20},DefaultPicker));
  }};
}});
