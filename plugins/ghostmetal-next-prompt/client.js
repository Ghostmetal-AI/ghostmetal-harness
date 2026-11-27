window.__ModuleLoader__.load({id:'@ghostmetal/harness-next-prompt',factory:require=>{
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
      toggleTitle:'Suggest the next message. Suggestions are never sent automatically.',
      on:'Suggestions: on',
      off:'Suggestions: off',
      insertTitle:'Insert into the input field. Sending is a separate action.',
      insertAria:'Insert suggestion: ',
      dismissAria:'Dismiss suggestion',
      dismissTitle:'Dismiss · Esc',
    },
    ru:{
      toggleTitle:'Предлагать следующее сообщение. Подсказка не отправляется автоматически.',
      on:'Подсказки: вкл',
      off:'Подсказки: выкл',
      insertTitle:'Вставить в поле ввода. Отправка - отдельным действием.',
      insertAria:'Вставить подсказку: ',
      dismissAria:'Скрыть подсказку',
      dismissTitle:'Скрыть · Esc',
    },
  };
  return {inject:['slots','connection'],apply(ctx){
    const preference='ghostmetal.nextPrompt.enabled.v1', listeners=new Set(), attempted=new Set();
    let enabled=true;try{enabled=localStorage.getItem(preference)!=='false';}catch{}
    const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
    const useEnabled=()=>React.useSyncExternalStore(subscribe,()=>enabled);
    const toggle=()=>{enabled=!enabled;try{localStorage.setItem(preference,String(enabled));}catch{}for(const fn of listeners)fn();};
    async function call(method,args){const r=await ctx.connection.rpc.call('/api','gmNextPrompt/'+method,{args:args===undefined?{}:{args}});if(!r.ok)throw Error('Unavailable');return r.value;}
    const base={font:'inherit',color:'inherit',background:'transparent',border:0,cursor:'pointer'};
    function Toggle(){const active=useEnabled(),t=COPY[useLang()];return h('button',{type:'button',style:{...base,fontSize:'var(--dsh-content-font-size-secondary, 13px)',lineHeight:'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',padding:'1px 8px',borderRadius:'var(--dsw-radius-sm, 6px)',whiteSpace:'nowrap',color:'var(--dsw-alias-label-tertiary)'},onClick:toggle,'aria-pressed':active,title:t.toggleTitle},active?t.on:t.off);}
    function Suggestion({sessionId,useSession,useProjection,useInput,inputActions}){
      const t=COPY[useLang()];
      const active=useEnabled(), running=useSession(s=>s.running), opening=useSession(s=>s.openState), pending=useSession(s=>s.pendingSubmissions.length);
      const view=useProjection('gmNextPrompt'), input=useInput(s=>s), [hint,setHint]=React.useState(null), serial=React.useRef(0), current=React.useRef(null), root=React.useRef(null);
      current.current={sessionId,input,running,pending,view,active};
      const eligible=!!active&&!running&&!pending&&!!view?.ready&&input?.draft===''&&input?.phase==='plain'&&!input?.attachmentIds?.length&&!input?.queue?.length;
      const identity=sessionId+':'+view?.turn+':'+view?.seq;
      React.useEffect(()=>{
        const revision=++serial.current;setHint(null);
        if(!eligible||attempted.has(identity))return;
        const token=crypto.randomUUID(), span=inputActions.captureInsertion();let started=false;
        // Let final-answer rendering and restored drafts settle before background work.
        const timer=setTimeout(()=>{
          started=true;attempted.add(identity);if(attempted.size>256)attempted.delete(attempted.values().next().value);
          call('suggest',{sessionId,turn:view.turn,seq:view.seq,token}).then(result=>{
            const now=current.current;
            if(serial.current===revision&&now.sessionId===sessionId&&now.active&&!now.running&&!now.pending&&now.input?.draft===''&&now.input?.draftRev===span.draftRev&&now.view?.seq===view.seq&&result.status==='ready'&&result.text)setHint({text:result.text,span,identity});
          }).catch(()=>{});
        },350);
        return()=>{serial.current++;clearTimeout(timer);if(started)call('cancel',{token}).catch(()=>{});};
      },[identity,eligible,input?.draftRev,opening]);
      const dismiss=React.useCallback(()=>{serial.current++;setHint(null);},[]);
      const accept=React.useCallback(()=>{
        const now=current.current;
        if(!hint||!now.active||now.running||now.pending||now.input?.draft!==''||now.input.phase!=='plain'||now.input.attachmentIds.length||now.input.queue.length||hint.identity!==now.sessionId+':'+now.view?.turn+':'+now.view?.seq)return false;
        const success=inputActions.insertText(hint.text,hint.span);setHint(null);serial.current++;return success;
      },[hint,inputActions]);
      React.useEffect(()=>{
        if(!hint||!eligible)return;
        const onKey=e=>{
          if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.repeat)return;
          const editor=e.target?.closest?.('[contenteditable="true"]');
          if(!editor&&!root.current?.contains(e.target))return;
          if(e.key==='Escape'){dismiss();e.preventDefault();e.stopPropagation();}
          else if(e.key==='Tab'&&editor&&accept()){e.preventDefault();e.stopPropagation();}
        };
        document.addEventListener('keydown',onKey,true);return()=>document.removeEventListener('keydown',onKey,true);
      },[hint,eligible,accept,dismiss]);
      if(!hint||!eligible||hint.identity!==identity)return null;
      return h('div',{ref:root,'data-gm-next-prompt':'true',style:{boxSizing:'border-box',width:'calc(100% - 32px)',maxWidth:'var(--dsh-composer-card-max-width, 760px)',margin:'0 auto 8px',display:'flex',alignItems:'center',gap:10,border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-md, 10px)',padding:'8px 12px',color:'var(--dsw-alias-label-secondary)',background:'var(--dsw-alias-bg-base)'}},
        h('button',{type:'button',onClick:accept,title:t.insertTitle,style:{...base,flex:1,textAlign:'left',fontSize:13,lineHeight:1.5,overflowWrap:'anywhere'},'aria-label':t.insertAria+hint.text},hint.text),
        h('span',{'aria-hidden':true,style:{fontFamily:'var(--ds-font-family-code)',fontSize:12,lineHeight:'18px',padding:'1px 6px',border:'1px solid var(--dsw-alias-border-l3)',borderRadius:'var(--dsw-radius-sm, 6px)',color:'var(--dsw-alias-label-tertiary)',flexShrink:0}},'Tab'),
        h('button',{type:'button',onClick:dismiss,'aria-label':t.dismissAria,title:t.dismissTitle,style:{...base,padding:'4px 6px',color:'var(--dsw-alias-label-tertiary)',fontSize:15,lineHeight:1}},'×'));
    }
    ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'gm-next-prompt',order:50},Suggestion));
    ctx.slots.inject('conversation.composer.dock',()=>ctx.slots.register({name:'conversation.composer.dock',id:'gm-next-prompt-toggle',order:50},Toggle));
  }};
}});
