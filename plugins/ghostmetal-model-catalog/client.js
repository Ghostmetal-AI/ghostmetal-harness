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
      maxTokensTip:(cur,max)=>` You can increase Max output tokens in model settings (current ${cur}, max ${max}).`,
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
      maxTokensTip:(cur,max)=>` Можно увеличить лимит выходных токенов в настройках модели (сейчас ${cur}, макс. ${max}).`,
    },
  };
  const MAX_TOKENS_TITLES=new Set([
    'Output token limit reached',
    'Достигнут предел выходных токенов',
    '出力トークンの上限に達しました',
    'Se alcanzó el límite del token de salida',
    'Limite de jetons de sortie atteinte',
    'Ausgabe-Token-Limit erreicht',
    'Limite de token de saída atingido',
  ]);
  function setTag(parent,attr,value,text){
    let el=parent.querySelector(`span[${attr}="${value}"]`);
    if(!text){if(el)el.remove();return;}
    if(!el){el=document.createElement('span');el.setAttribute(attr,value);parent.appendChild(el);}
    if(el.textContent!==text)el.textContent=text;
  }
  function detectActiveModelId(status,byId){
    if(typeof document!=='undefined'){
      const buttons=document.querySelectorAll('button,[role="combobox"]');
      for(const btn of buttons){
        const text=(btn.textContent||'').trim();
        if(!text||text.length>120)continue;
        for(const id of byId.keys()){
          if(text===id||text.startsWith(id+' ')||text.startsWith(id+'·'))return id;
        }
      }
    }
    return status?.defaultModel?.provider==='ghostmetal'?status.defaultModel.model:null;
  }
  function decorateDom(status){
    if(typeof document==='undefined'||!status?.models?.length)return;
    const byId=new Map(status.models.map(m=>[m.id,m]));
    const configured=new Map((status.configuredModels||[]).map(m=>[m.id,m]));
    // 1. Model settings rows: annotate Context window & Max output tokens with (Max <api value>).
    for(const row of document.querySelectorAll('[data-row-key]')){
      const idInput=row.querySelector('input[type="text"]:not([inputmode="numeric"])');
      const model=idInput?byId.get(idInput.value.trim()):undefined;
      const numeric=row.querySelectorAll('input[inputmode="numeric"]');
      const fields=[
        [numeric[0],'contextWindow',model?.context_length?` (Max ${model.context_length})`:''],
        [numeric[1],'maxTokens',model?.top_provider?.max_completion_tokens?` (Max ${model.top_provider.max_completion_tokens})`:''],
      ];
      for(const [input,key,hint] of fields){
        const label=input?.closest('label');
        const span=label?.querySelector(':scope > span');
        if(span)setTag(span,'data-gm-api-max',key,hint);
      }
    }
    // 2. Chat max-tokens truncation notice: suggest raising limit when current < API max.
    const activeId=detectActiveModelId(status,byId);
    const activeApiMax=activeId?byId.get(activeId)?.top_provider?.max_completion_tokens:null;
    const activeCurMax=activeId?configured.get(activeId)?.maxTokens:null;
    const tip=activeCurMax&&activeApiMax&&activeCurMax<activeApiMax?COPY[readLang()].maxTokensTip(activeCurMax,activeApiMax):'';
    for(const notice of document.querySelectorAll('[role="status"]')){
      let titleSpan=null;
      for(const s of notice.querySelectorAll('span')){if(MAX_TOKENS_TITLES.has((s.textContent||'').trim())){titleSpan=s;break;}}
      if(!titleSpan?.parentElement)continue;
      setTag(titleSpan.parentElement,'data-gm-max-tokens-tip','true',tip);
    }
  }
  const btn={font:'500 13px/20px var(--dsw-font-family)',minHeight:34,padding:'6px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 6px)',cursor:'pointer',boxSizing:'border-box'};
  return {inject:['slots','connection'],apply(ctx){
    async function call(method){const reply=await ctx.connection.rpc.call('/api','gmModelCatalog/'+method,{args:{}});if(!reply.ok)throw Error(COPY[readLang()].errUnavailable);return reply.value;}
    let latest=null,raf=0;
    const scheduleDecorate=()=>{if(raf||typeof document==='undefined')return;const run=()=>{raf=0;decorateDom(latest);};raf=typeof requestAnimationFrame==='function'?requestAnimationFrame(run):setTimeout(run,0);};
    const pollStatus=()=>call('status').then(v=>{latest=v;scheduleDecorate();}).catch(()=>{});
    if(typeof document!=='undefined'&&typeof MutationObserver==='function'&&document.body){
      const observer=new MutationObserver(scheduleDecorate);
      observer.observe(document.body,{childList:true,subtree:true});
      const timer=setInterval(pollStatus,15000);
      pollStatus();
      ctx.effect?.(()=>()=>{observer.disconnect();clearInterval(timer);});
    }
    function CatalogSettings(){
      const t=COPY[useLang()];
      const [value,setValue]=React.useState(latest),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      React.useEffect(()=>{let live=true;const read=()=>call('status').then(v=>{latest=v;scheduleDecorate();if(live)setValue(v);}).catch(()=>{});read();const timer=setInterval(read,15000);return()=>{live=false;clearInterval(timer);};},[]);
      async function refresh(){setBusy(true);setError('');try{const next=await call('refresh');latest=next;scheduleDecorate();setValue(next);}catch(e){setError(e.message);}finally{setBusy(false);}}
      return h('div',{'data-gm-model-catalog':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',maxWidth:580,color:'var(--dsw-alias-label-primary)'}},
        h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'6px 0'}},value?.ready?(value.stale?t.stale:t.fresh):t.unloaded),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'0 0 10px'}},t.autoDesc),
        value?.integration==='deferred_until_idle'&&h('p',{style:{fontSize:13}},t.deferred),
        ['profile_read_only','route_not_configured','native_update_failed','revision_conflict','waiting_for_native_services'].includes(value?.integration)&&h('p',{role:'status',style:{fontSize:13}},t.notUpdated),
        value?.error&&h('p',{role:'status',style:{fontSize:13,color:'var(--dsw-alias-state-warn-label)'}},t.warnFailed),
        h('button',{type:'button',disabled:busy,onClick:refresh,style:btn},busy?t.refreshing:t.refresh),
        value&&h('ul',{style:{listStyle:'none',padding:0,margin:'12px 0 0',borderTop:'1px solid var(--dsw-alias-border-l2)'}},...value.models.filter(m=>m.kind!=='speech').map(m=>h('li',{key:m.id,style:{display:'flex',justifyContent:'space-between',gap:12,padding:'7px 0',borderBottom:'1px solid var(--dsw-alias-border-l2)',fontSize:13}},
          h('span',{style:{fontFamily:'var(--ds-font-family-code)',fontWeight:500}},m.id),
          h('span',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:12}},(m.kind==='chat'?t.kindChat:m.kind==='image_generation'?t.kindImage:t.kindUnknown)+' · '+(m.availability.state==='available'?t.availOk:t.availUnconfirmed))))),
        error&&h('p',{role:'alert',style:{color:'var(--dsw-alias-state-error-primary)',fontSize:13}},error));
    }
    ctx.slots.inject('settings.models.footer',()=>ctx.slots.register({name:'settings.models.footer',id:'gm-model-catalog',order:10},CatalogSettings));
  }};
}});
