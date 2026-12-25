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
  const REASONING_ORDER=['off','minimal','low','medium','high','xhigh','max'];
  const COPY={
    en:{
      errUnavailable:'Catalog is temporarily unavailable.',
      title:'GhostMetal models',
      stale:'Saved catalog · refresh unavailable or outdated.',
      fresh:'Catalog is up to date.',
      unloaded:'Catalog has not been loaded yet.',
      autoDesc:'Models and default reasoning sync online from GhostMetal. Retired models are removed automatically.',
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
      reasoningLabel:eff=>`reasoning: ${eff}`,
      aliasesLabel:list=>`aliases: ${list.join(', ')}`,
      serverDefaultsReady:'Server defaults (/v1/gmh/defaults) active.',
      maxTokensTip:(cur,max)=>` You can increase Max output tokens in model settings (current ${cur}, max ${max}).`,
      rolesTitle:'Role models & reasoning',
      rolesDesc:'Choose online defaults or explicit models and reasoning levels for chat, agents/subagents, memory, and suggestions.',
      roleModel:'Model',
      roleReasoning:'Reasoning',
      roles:{
        chat:{label:'Main chat',auto:'Auto (online default)'},
        subagent:{label:'Agents & subagents',inherit:'Same as main chat',auto:'Auto (online agent)'},
        compaction:{label:'Context compaction',inherit:'Same as active chat',auto:'Auto (active chat / online)'},
        memory:{label:'Long-term memory',auto:'Auto (fast model)'},
        nextPrompt:{label:'Next-prompt suggestions',auto:'Auto (fast model)'},
      },
      efforts:{
        inherit:'Same as main chat',
        default:def=>def?`Model default (${def})`:'Model default',
        off:'Off',
        minimal:'Minimal',
        low:'Low',
        medium:'Medium',
        high:'High',
        xhigh:'Extra high',
        max:'Max',
      },
      effective:(model,alias,eff)=>`Active: ${model||'—'}${alias?` → ${alias}`:''}${eff?` · ${eff}`:''}`,
      saveRoles:'Save assignments',
      savingRoles:'Saving…',
      savedRoles:'Role model settings saved.',
      errSave:'Failed to save role model settings.',
    },
    ru:{
      errUnavailable:'Каталог временно недоступен.',
      title:'Модели GhostMetal',
      stale:'Сохранённый каталог · обновление недоступно или устарело.',
      fresh:'Каталог обновлён.',
      unloaded:'Каталог ещё не загружен.',
      autoDesc:'Список моделей и уровень рассуждения по умолчанию синхронизируются онлайн. Устаревшие модели убираются автоматически.',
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
      reasoningLabel:eff=>`рассуждение: ${eff}`,
      aliasesLabel:list=>`алиасы: ${list.join(', ')}`,
      serverDefaultsReady:'Активны серверные дефолты (/v1/gmh/defaults).',
      maxTokensTip:(cur,max)=>` Можно увеличить лимит выходных токенов в настройках модели (сейчас ${cur}, макс. ${max}).`,
      rolesTitle:'Модели и рассуждение по ролям',
      rolesDesc:'Укажите модель и уровень рассуждения для основного чата, агентов/субагентов, памяти и подсказок.',
      roleModel:'Модель',
      roleReasoning:'Рассуждение',
      roles:{
        chat:{label:'Основной чат',auto:'Авто (онлайн по умолчанию)'},
        subagent:{label:'Агенты и субагенты',inherit:'Как в основном чате',auto:'Авто (онлайн для агентов)'},
        compaction:{label:'Сжатие контекста',inherit:'Как в текущем чате',auto:'Авто (текущий чат / онлайн)'},
        memory:{label:'Долговременная память',auto:'Авто (быстрая модель)'},
        nextPrompt:{label:'Подсказки сообщений',auto:'Авто (быстрая модель)'},
      },
      efforts:{
        inherit:'Как в основном чате',
        default:def=>def?`По умолчанию (${def})`:'По умолчанию модели',
        off:'Выкл',
        minimal:'Минимальный',
        low:'Низкий',
        medium:'Средний',
        high:'Высокий',
        xhigh:'Очень высокий',
        max:'Максимум',
      },
      effective:(model,alias,eff)=>`Сейчас: ${model||'—'}${alias?` → ${alias}`:''}${eff?` · ${eff}`:''}`,
      saveRoles:'Сохранить назначения',
      savingRoles:'Сохранение…',
      savedRoles:'Настройки моделей по ролям сохранены.',
      errSave:'Не удалось сохранить настройки моделей.',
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
  function apiEffortToDsh(v){return v==='none'?'off':v;}
  function effortsForModel(model){
    if(!model?.supported_parameters?.includes('reasoning_effort')||!Array.isArray(model?.reasoning?.supported_efforts))return [];
    const mapped=new Set(model.reasoning.supported_efforts.map(apiEffortToDsh));
    return REASONING_ORDER.filter(level=>mapped.has(level));
  }
  function defaultEffortForModel(model){
    const supported=effortsForModel(model);
    if(!supported.length)return null;
    const declared=apiEffortToDsh(model?.reasoning?.default_effort);
    return declared&&supported.includes(declared)?declared:(supported.find(l=>l!=='off')??supported[0]);
  }
  function modelOptionLabel(m){return m.alias_target?`${m.id} → ${m.alias_target}`:m.id;}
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
          if(text===id||text.startsWith(id+' ')||text.startsWith(id+'·')||text.startsWith(id+' →'))return id;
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
    // 2. Chat max-tokens truncation notice: surface finish_reason: length and suggest raising limit when current < API max.
    const activeId=detectActiveModelId(status,byId);
    const activeApiMax=activeId?byId.get(activeId)?.top_provider?.max_completion_tokens:null;
    const activeCurMax=activeId?configured.get(activeId)?.maxTokens:null;
    const lengthTag=activeCurMax?` (finish_reason: length · max_tokens=${activeCurMax})`:' (finish_reason: length)';
    const tip=lengthTag+(activeCurMax&&activeApiMax&&activeCurMax<activeApiMax?COPY[readLang()].maxTokensTip(activeCurMax,activeApiMax):'');
    for(const notice of document.querySelectorAll('[role="status"]')){
      let titleSpan=null;
      for(const s of notice.querySelectorAll('span')){if(MAX_TOKENS_TITLES.has((s.textContent||'').trim())){titleSpan=s;break;}}
      if(!titleSpan?.parentElement)continue;
      setTag(titleSpan.parentElement,'data-gm-max-tokens-tip','true',tip);
    }
  }
  const btn={font:'500 13px/20px var(--dsw-font-family)',minHeight:34,padding:'6px 12px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-button-elevated-fill)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 6px)',cursor:'pointer',boxSizing:'border-box'};
  const selectStyle={font:'400 13px/20px var(--dsw-font-family)',minHeight:32,padding:'4px 8px',color:'var(--dsw-alias-label-primary)',background:'var(--dsw-alias-bg-layer-1)',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 6px)',width:'100%',boxSizing:'border-box'};
  const DEFAULT_ROLES={
    chat:{model:'auto',reasoning:'default'},
    subagent:{model:'auto',reasoning:'default'},
    compaction:{model:'inherit',reasoning:'off'},
    memory:{model:'auto',reasoning:'default'},
    nextPrompt:{model:'auto',reasoning:'default'},
  };

  return {inject:['slots','connection'],apply(ctx){
    async function call(method,args){
      const payload=args===undefined?{}:{args};
      const reply=await ctx.connection.rpc.call('/api','gmModelCatalog/'+method,{args:payload});
      if(!reply.ok)throw Error(reply.error?.message||COPY[readLang()].errUnavailable);
      return reply.value;
    }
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
      const [value,setValue]=React.useState(latest);
      const [draft,setDraft]=React.useState(()=>latest?.roles?.preferences||DEFAULT_ROLES);
      const [dirty,setDirty]=React.useState(false);
      const [busy,setBusy]=React.useState(false);
      const [saving,setSaving]=React.useState(false);
      const [savedMsg,setSavedMsg]=React.useState('');
      const [error,setError]=React.useState('');
      const dirtyRef=React.useRef(false);
      dirtyRef.current=dirty;

      React.useEffect(()=>{
        let live=true;
        const read=()=>call('status').then(v=>{
          latest=v;scheduleDecorate();
          if(!live)return;
          setValue(v);
          if(!dirtyRef.current&&v?.roles?.preferences)setDraft(v.roles.preferences);
        }).catch(()=>{});
        read();
        const timer=setInterval(read,15000);
        return()=>{live=false;clearInterval(timer);};
      },[]);

      async function refresh(){
        setBusy(true);setError('');setSavedMsg('');
        try{
          const next=await call('refresh');
          latest=next;scheduleDecorate();setValue(next);
          if(!dirtyRef.current&&next?.roles?.preferences)setDraft(next.roles.preferences);
        }catch(e){setError(e.message);}finally{setBusy(false);}
      }

      function updateRole(role,field,nextVal){
        setDirty(true);setSavedMsg('');setError('');
        setDraft(prev=>({...prev,[role]:{...(prev[role]||DEFAULT_ROLES[role]),[field]:nextVal}}));
      }

      async function saveRoles(){
        setSaving(true);setError('');setSavedMsg('');
        try{
          const next=await call('setRoles',{roles:draft});
          latest=next;scheduleDecorate();setValue(next);
          if(next?.roles?.preferences)setDraft(next.roles.preferences);
          setDirty(false);setSavedMsg(t.savedRoles);
        }catch(e){setError(e.message||t.errSave);}finally{setSaving(false);}
      }

      const allModels=value?.models||[];
      const chatModels=allModels.filter(m=>m.kind==='chat'&&m.architecture?.input_modalities?.includes('text')&&m.context_length>=8192);
      const byId=new Map(chatModels.map(m=>[m.id,m]));

      function renderRoleRow(role){
        const roleCopy=t.roles[role];
        const cfg=draft[role]||DEFAULT_ROLES[role];
        const resolved=value?.roles?.resolved?.[role];
        const targetId=cfg.model==='auto'||cfg.model==='inherit'?(resolved?.model||null):cfg.model;
        const modelObj=targetId?byId.get(targetId):null;
        const supported=effortsForModel(modelObj);
        const defEff=resolved?.serverDefaultReasoning??defaultEffortForModel(modelObj);
        const effortOptions=[];
        if(role==='subagent'||role==='compaction')effortOptions.push({value:'inherit',label:t.efforts.inherit});
        effortOptions.push({value:'default',label:t.efforts.default(defEff)});
        const availableEfforts=supported.length?supported:REASONING_ORDER;
        for(const level of availableEfforts){
          effortOptions.push({value:level,label:t.efforts[level]||level});
        }
        if(cfg.reasoning&&!effortOptions.some(o=>o.value===cfg.reasoning)){
          effortOptions.push({value:cfg.reasoning,label:t.efforts[cfg.reasoning]||cfg.reasoning});
        }

        const modelOptions=[];
        if(role==='subagent'||role==='compaction')modelOptions.push({value:'inherit',label:roleCopy.inherit});
        const autoSuffix=resolved?.serverDefaultModel?` (${resolved.serverDefaultModel})`:'';
        modelOptions.push({value:'auto',label:roleCopy.auto+autoSuffix});
        for(const m of chatModels){
          modelOptions.push({value:m.id,label:modelOptionLabel(m)});
        }
        if(cfg.model!=='auto'&&cfg.model!=='inherit'&&!chatModels.some(m=>m.id===cfg.model)){
          modelOptions.push({value:cfg.model,label:`${cfg.model} · ${t.availUnconfirmed}`});
        }

        return h('div',{key:role,'data-gm-role-row':role,style:{padding:'10px 0',borderBottom:'1px solid var(--dsw-alias-border-l2)'}},
          h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:8,marginBottom:6}},
            h('span',{style:{fontWeight:500,fontSize:13}},roleCopy.label),
            resolved&&h('span',{style:{fontFamily:'var(--ds-font-family-code)',fontSize:11,color:'var(--dsw-alias-label-tertiary)'}},
              t.effective(resolved.model,resolved.aliasTarget,resolved.reasoningEffort))),
          h('div',{style:{display:'grid',gridTemplateColumns:'minmax(0, 1.4fr) minmax(0, 1fr)',gap:8}},
            h('label',{style:{display:'block',fontSize:12,color:'var(--dsw-alias-label-secondary)'}},t.roleModel,
              h('select',{'data-gm-role-model':role,value:cfg.model,disabled:saving,style:{...selectStyle,marginTop:4},onChange:e=>updateRole(role,'model',e.target.value)},
                ...modelOptions.map(opt=>h('option',{key:opt.value,value:opt.value},opt.label)))),
            h('label',{style:{display:'block',fontSize:12,color:'var(--dsw-alias-label-secondary)'}},t.roleReasoning,
              h('select',{'data-gm-role-reasoning':role,value:cfg.reasoning,disabled:saving,style:{...selectStyle,marginTop:4},onChange:e=>updateRole(role,'reasoning',e.target.value)},
                ...effortOptions.map(opt=>h('option',{key:opt.value,value:opt.value},opt.label))))));
      }

      return h('div',{'data-gm-model-catalog':true,style:{font:'14px/1.5 var(--dsw-font-family)',padding:'14px 0',maxWidth:580,color:'var(--dsw-alias-label-primary)'}},
        h('strong',{style:{fontWeight:500,fontSize:15}},t.title),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'6px 0'}},value?.ready?(value.stale?t.stale:t.fresh):t.unloaded),
        h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:13,margin:'0 0 10px'}},t.autoDesc),
        value?.integration==='deferred_until_idle'&&h('p',{style:{fontSize:13}},t.deferred),
        ['profile_read_only','route_not_configured','native_update_failed','revision_conflict','waiting_for_native_services'].includes(value?.integration)&&h('p',{role:'status',style:{fontSize:13}},t.notUpdated),
        value?.error&&h('p',{role:'status',style:{fontSize:13,color:'var(--dsw-alias-state-warn-label)'}},t.warnFailed),
        h('button',{type:'button',disabled:busy,onClick:refresh,style:btn},busy?t.refreshing:t.refresh),
        h('section',{'data-gm-role-models':true,style:{marginTop:16,paddingTop:12,borderTop:'1px solid var(--dsw-alias-border-l2)'}},
          h('strong',{style:{fontWeight:500,fontSize:14}},t.rolesTitle),
          h('p',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:12,margin:'4px 0 8px'}},t.rolesDesc),
          value?.remoteDefaults?.ready&&h('p',{style:{color:'var(--dsw-alias-label-tertiary)',fontSize:11,margin:'0 0 8px'}},t.serverDefaultsReady),
          ...['chat','subagent','compaction','memory','nextPrompt'].map(renderRoleRow),
          h('div',{style:{display:'flex',alignItems:'center',gap:10,marginTop:10}},
            h('button',{type:'button','data-gm-save-roles':true,disabled:saving||!dirty,onClick:saveRoles,style:{...btn,opacity:saving||!dirty?0.6:1,cursor:saving||!dirty?'default':'pointer'}},saving?t.savingRoles:t.saveRoles),
            savedMsg&&h('span',{role:'status',style:{fontSize:12,color:'var(--dsw-alias-label-secondary)'}},savedMsg))),
        value&&h('ul',{style:{listStyle:'none',padding:0,margin:'14px 0 0',borderTop:'1px solid var(--dsw-alias-border-l2)'}},
          ...allModels.filter(m=>m.kind!=='speech').map(m=>{
            const defEff=m.kind==='chat'?defaultEffortForModel(m):null;
            const meta=[
              m.kind==='chat'?t.kindChat:m.kind==='image_generation'?t.kindImage:t.kindUnknown,
              ...(defEff?[t.reasoningLabel(defEff)]:[]),
              m.availability.state==='available'?t.availOk:t.availUnconfirmed,
            ].join(' · ');
            return h('li',{key:m.id,style:{display:'flex',justifyContent:'space-between',gap:12,padding:'7px 0',borderBottom:'1px solid var(--dsw-alias-border-l2)',fontSize:13}},
              h('span',{style:{fontFamily:'var(--ds-font-family-code)',fontWeight:500}},
                m.id,
                m.alias_target&&h('span',{style:{fontWeight:400,color:'var(--dsw-alias-label-secondary)',marginLeft:6}},`→ ${m.alias_target}`),
                Array.isArray(m.aliases)&&m.aliases.length>0&&h('span',{style:{fontWeight:400,fontSize:11,color:'var(--dsw-alias-label-tertiary)',marginLeft:8}},t.aliasesLabel(m.aliases))),
              h('span',{style:{color:'var(--dsw-alias-label-secondary)',fontSize:12}},meta));
          })),
        error&&h('p',{role:'alert',style:{color:'var(--dsw-alias-state-error-primary)',fontSize:13}},error));
    }
    ctx.slots.inject('settings.models.footer',()=>ctx.slots.register({name:'settings.models.footer',id:'gm-model-catalog',order:10},CatalogSettings));
  }};
}});
