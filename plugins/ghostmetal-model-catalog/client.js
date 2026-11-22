window.__ModuleLoader__.load({id:'@ghostmetal/model-catalog',factory:require=>{
  const React=require('react'),h=React.createElement;
  return {inject:['slots','connection'],apply(ctx){
    async function call(method){const reply=await ctx.connection.rpc.call('/api','gmModelCatalog/'+method,{args:{}});if(!reply.ok)throw Error('Каталог временно недоступен.');return reply.value;}
    function CatalogSettings(){
      const [value,setValue]=React.useState(null),[busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
      React.useEffect(()=>{let live=true;const read=()=>call('status').then(v=>{if(live)setValue(v);}).catch(()=>{});read();const timer=setInterval(read,15000);return()=>{live=false;clearInterval(timer);};},[]);
      async function refresh(){setBusy(true);setError('');try{setValue(await call('refresh'));}catch(e){setError(e.message);}finally{setBusy(false);}}
      return h('div',{'data-gm-model-catalog':true},h('strong',null,'Модели GhostMetal'),
        h('p',null,value?.ready?(value.stale?'Сохранённый каталог · обновление недоступно или устарело.':'Каталог обновлён.'):'Каталог ещё не загружен.'),
        h('p',null,'Новые модели появляются автоматически. Ваш выбор и текущий ответ сохраняются.'),
        value?.integration==='deferred_until_idle'&&h('p',null,'Изменения моделей применятся после текущей задачи.'),
        ['profile_read_only','route_not_configured','native_update_failed','revision_conflict','waiting_for_native_services'].includes(value?.integration)&&h('p',{role:'status'},'Каталог сохранён, но список текстовых моделей ещё не обновлён. Нажмите «Обновить каталог» после завершения текущей задачи.'),
        value?.error&&h('p',{role:'status'},'Обновить каталог сейчас не удалось; сохранённый список остаётся доступен.'),
        h('button',{type:'button',disabled:busy,onClick:refresh},busy?'Обновление…':'Обновить каталог'),
        value&&h('ul',null,...value.models.map(m=>h('li',{key:m.id},m.id+' · '+(m.kind==='chat'?'текст':m.kind==='image_generation'?'изображения':'возможности неизвестны')+' · '+(m.availability.state==='available'?'доступна':'доступность не подтверждена')))),
        error&&h('p',{role:'alert'},error));
    }
    ctx.slots.inject('settings.general.item',()=>ctx.slots.register({name:'settings.general.item',id:'gm-model-catalog',order:46},CatalogSettings));
  }};
}});
