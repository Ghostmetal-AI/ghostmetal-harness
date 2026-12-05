import fs from 'node:fs';
export const name='policy-diagnostic';
export const inject=['compaction'];
export function apply(ctx,config={}){
 const output=config&&typeof config==='object'&&typeof config.output==='string'&&config.output.trim()?config.output.trim():null;
 if(!output)return;
 const service=ctx.get('compaction');
 const rows=[];
 for(const e of ctx.get('loader')?.entries?.()??[])if(String(e.options?.id).includes('compaction-basic'))rows.push({id:e.options.id,config:e.options.config});
 fs.writeFileSync(output,JSON.stringify({at:new Date().toISOString(),pid:process.pid,constructor:service?.constructor?.name,effectiveConfig:service?.config,rows},null,2));
}
