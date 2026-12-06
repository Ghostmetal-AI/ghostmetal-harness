window.__ModuleLoader__.load({id:'@ghostmetal/model-catalog',factory:require=>{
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
      errUnavailable:'Catalog is temporarily unavailable.',
      title:'GhostMetal models',
      stale:'Saved catalog · refresh unavailable or outdated.',
      fresh:'Catalog is up to date.',
      unloaded:'Catalog has not been loaded yet.',
      autoDesc:'New models appear automatically. Your selection and active response are preserved.',
      deferred:'Model changes will apply after the current task finishes.',
      notUpdated:'Catalog saved, but the text model list is not updated yet. Click "Refresh catalog" after the current task finishes.',
      warnFailed:'Could not refresh the catalog right now; the saved list remains available.',
      refreshing:'Refreshing…',
      refresh:'Refresh catalog',
      kindChat:'text',
      kindImage:'images',
      kindUnknown:'capabilities unknown',
      availOk:'available',
      availUnconfirmed:'availability unconfirmed',
    },
    ru:{
      errUnavailable:'Каталог временно недоступен.',
      title:'Модели GhostMetal',
      stale:'Сохранённый каталог · обновление недоступно или устарело.',
      fresh:'Каталог обновлён.',
      unloaded:'Каталог ещё не загружен.',
      autoDesc:'Новые модели появляются автоматически. Ваш выбор и текущий ответ сохраняются.',
      deferred:'Изменения моделей применятся после текущей задачи.',
      notUpdated:'Каталог сохранён, но список текстовых моделей ещё не обновлён. Нажмите «Обновить каталог» после завершения текущей задачи.',
      warnFailed:'Обновить каталог сейчас не удалось; сохранённый список остаётся доступен.',
      refreshing:'Обновление…',
      refresh:'Обновить каталог',
      kindChat:'текст',
      kindImage:'изображения',
      kindUnknown:'возможности неизвестны',
      availOk:'доступна',
      availUnconfirmed:'доступность не подтверждена',
    },
  };
  const btn={font:'500 13px/20px var(--dsw-font-family)',minHeight:34,padding:'6px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 6px)',cursor:'pointer',boxSizing:'border-box'};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method){const reply=await ctx.connection.rpc.call('/api','gmModelCatalog/'+method,{args:{}});if(!reply.ok)throw Error(COPY[readLang()].errUnavailable);return reply.value;}
    function CatalogSettings(){
      const t=COPY[useLang()];
      const [value,setValue]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      React.useEffect(()=>{let live=true;const read=()=>call('status').then(v=>{if(live)setValue(v);}).catch(()=>{});read();const timer=setInterval(read,15000);return()=>{live=false;clearInterval(timer);};},[]);
      async function refresh(){setBusy(true);setError('');try{setValue(await call('refresh'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      return h('div',{'data-gm-model-catalog':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',maxWidth:580,color:'var(--dsw-alias-label-primary)'}},
        h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'6px 0'}},value?.ready?(value.stale?t.stale:t.fresh):t.unloaded),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'0 0 10px'}},t.autoDesc),
        value?.integration==='deferred_until_idle'&&h('p',{style:{fontSize:13}},t.deferred),
        ['profile_read_only','route_not_configured','native_update_failed','revision_conflict','waiting_for_native_services'].includes(value?.integration)&&h('p',{role:'status',style:{fontSize:13}},t.notUpdated),
        value?.error&&h('p',{role:'status',style:{fontSize:13,color:'var(--dsw-alias-state-warn-label)'}},t.warnFailed),
        h('button',{type:'button',disabled:busy,onClick:refresh,style:btn},busy?t.refreshing:t.refresh),
        value&&h('ul',{style:{listStyle:'none',padding:0,margin:'12px 0 0',borderTop:'1px solid var(--dsw-alias-border-l2)'}},...value.models.map(m=>h('li',{key:m.id,style:{display:'flex',justifyContent:'space-between',gap:12,padding:'7px 0',borderBottom:'1px solid var(--dsw-alias-border-l2)',fontSize:13}},
          h('span',{style:{fontFamily:'var(--ds-font-family-code)',fontWeight:500}},m.id),
          h('span',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:12}},(m.kind==='chat'?t.kindChat:m.kind==='image_generation'?t.kindImage:t.kindUnknown)+' · '+(m.availability.state==='available'?t.availOk:t.availUnconfirmed))))),
        error&&h('p',{role:'alert',style:{color:'var(--dsw-alias-state-error-primary)',fontSize:13}},error));
    }
    ctx.slots.inject('settings.models.footer',()=>ctx.slots.register({name:'settings.models.footer',id:'gm-model-catalog',order:10},CatalogSettings));
  }};
}});
