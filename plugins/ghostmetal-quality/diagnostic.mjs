import fs from 'node:fs';
import path from 'node:path';
import {inspect} from 'node:util';

export const name='incident-quality-diagnostic';
export const inject=[];
const phases={0:'pending',1:'loading',2:'active',3:'failed',4:'disposed',5:'unloading'};

export function apply(ctx,config={}){
  if(typeof config.outputDir!=='string'||!path.isAbsolute(config.outputDir))throw new Error('Absolute diagnostic outputDir required');
  const dir=config.outputDir;fs.mkdirSync(dir,{recursive:true});
  const credentials=Object.entries(process.env).filter(([k,v])=>v&&/KEY|TOKEN|SECRET|PASSWORD/i.test(k)&&v.length>5).map(([,v])=>v);
  function safe(value){let text=typeof value==='string'?value:inspect(value,{depth:4,maxArrayLength:20,maxStringLength:2000});for(const v of credentials)text=text.split(v).join('[REDACTED]');return text.replace(/Bearer\s+[^\s'";,]+/gi,'Bearer [REDACTED]').slice(0,8000);}
  const append=value=>fs.appendFileSync(path.join(dir,'diagnostic-events.jsonl'),JSON.stringify({at:new Date().toISOString(),pid:process.pid,...value})+'\n');
  append({kind:'diagnostic_apply',services:{loader:!!ctx.get('loader'),tools:!!ctx.get('tools'),systemPrompt:!!ctx.get('systemPrompt'),shellEnv:!!ctx.get('shellEnv'),agentPresets:!!ctx.get('agentPresets')}});
  const exporter=ctx.logger.exporter({levels:{default:2},export(entry){
    if(!['warn','error'].includes(entry.type))return;
    const rendered=safe(entry.args);
    if(/ghostmetal.quality|quality-control|ARTIFACT_RUNTIME|shellEnv|DSH_PYTHON/i.test(rendered))append({kind:'relevant_log',name:entry.name,type:entry.type,message:rendered});
  }});
  let queue=Promise.resolve(),disposed=false;
  async function snapshot(reason){
    if(disposed)return;
    const entries=[];
    for(const e of ctx.get('loader')?.entries?.()??[]){
      const f=e.fiber, id=e.options?.id, module=e.options?.name;
      if(!/quality|shell-env|shellEnv|system-prompt|tools$|agent-preset|incident-quality/i.test(String(id)+' '+String(module)))continue;
      let disabled,disabledError;try{disabled=!!e.disabled;}catch(error){disabledError=safe(error);}
      const item={id,module,phase:phases[f?.state]??null,disabled,disabledError};
      if(f?.state===0)item.missing=Object.keys(f.inject??{}).filter(service=>f.ctx.get(service)===undefined);
      if(f?.state===3){try{await f.await();}catch(error){item.error=safe(error);}}
      entries.push(item);
    }
    let presets;
    try{const svc=ctx.get('agentPresets');if(svc)presets=(await svc.compositionInventory()).map(p=>({...p,rows:p.rows?.filter(r=>/quality|shell-env|shellEnv|system-prompt|tools$|incident-quality/i.test(String(r.entryId)+' '+String(r.moduleName)))}));}catch(error){presets={error:safe(error)};}
    const compact=ctx.get('compaction');
    const value={at:new Date().toISOString(),pid:process.pid,reason,entries,presets,effectiveCompaction:compact?.config??null,services:{loader:!!ctx.get('loader'),tools:!!ctx.get('tools'),systemPrompt:!!ctx.get('systemPrompt'),shellEnv:!!ctx.get('shellEnv'),agentPresets:!!ctx.get('agentPresets')}};
    fs.writeFileSync(path.join(dir,'latest.json'),JSON.stringify(value,null,2));append({kind:'snapshot',...value});
  }
  const timers=[0,1000,3000,10000,30000].map(ms=>{const t=setTimeout(()=>{queue=queue.then(()=>snapshot('timer-'+ms)).catch(error=>append({kind:'snapshot_error',error:safe(error)}));},ms);t.unref?.();return t;});
  ctx.on('dispose',()=>{disposed=true;for(const t of timers)clearTimeout(t);if(typeof exporter==='function')exporter();});
  return {snapshot:()=>snapshot('explicit')};
}
