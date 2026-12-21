import fs from 'node:fs';import path from 'node:path';
export const name='ghostmetal-startup-ready';export const inject=['systemPrompt','tools'];
export function guardAssembly(original,{available,required,maxWaitMs=15000,onStatus=()=>{}}){
 let readiness,stopped=false;
 const assembly=async function(context={}){
  context.signal?.throwIfAborted();const missing=()=>required.filter(n=>!available(n));const start=performance.now();
  readiness??=(async()=>{const began=performance.now();while(!stopped&&missing().length&&performance.now()-began<maxWaitMs)await new Promise(r=>setTimeout(r,Math.min(50,maxWaitMs)));})();
  let detach=()=>{};try{await Promise.race([readiness,...(context.signal?[new Promise((_,reject)=>{const onAbort=()=>reject(context.signal.reason);context.signal.addEventListener('abort',onAbort,{once:true});detach=()=>context.signal.removeEventListener('abort',onAbort);})]:[])]);}finally{detach();}
  context.signal?.throwIfAborted();const absent=missing();if(absent.length)readiness=undefined;try{onStatus({status:absent.length?'degraded':'ready',missing:absent,waitMs:Math.round(performance.now()-start),at:new Date().toISOString()});}catch{}
  return original.call(this,context);
 };return{assembly,stop(){stopped=true;}};
}
export function apply(ctx,config={}){
 const cfg=config&&typeof config==='object'?config:{};
 if(cfg.desktopOnly!==false&&!process.versions.electron&&process.env.GM_DESKTOP_RUNTIME!=='tauri')return;
 // DSH 0.2.2 freezes the tool set before assembling the system prompt.
 // Wait at resolution so the first resumed request sees the ready MCP tools.
 const original=ctx.tools.resolve;
 const statusPath=typeof cfg.statusPath==='string'&&cfg.statusPath.trim()?cfg.statusPath.trim():null;
 const guard=guardAssembly(original,{available:n=>!!ctx.tools.get(n),required:cfg.required??['load_workspace_dependencies'],maxWaitMs:cfg.maxWaitMs??15000,onStatus:status=>{if(!statusPath)return;try{fs.mkdirSync(path.dirname(statusPath),{recursive:true});fs.writeFileSync(statusPath,JSON.stringify(status));}catch{}}});
 ctx.tools.resolve=guard.assembly;ctx.effect(()=>()=>{guard.stop();if(ctx.tools.resolve===guard.assembly)ctx.tools.resolve=original;});
}
