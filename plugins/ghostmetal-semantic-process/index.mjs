import fs from 'node:fs';import path from 'node:path';import {AsyncLocalStorage} from 'node:async_hooks';import {SemanticEngine} from './semantic.mjs';
export const name='ghostmetal-semantic-process';export const inject=['gmWorkbench'];
/** Replace only the embedding engine; the library, stored vectors and tools remain owned by Workbench. */
export function apply(ctx,config={}){
 const cfg=config&&typeof config==='object'?config:{};
 const priority=new AsyncLocalStorage(),bindings=[];let closed=false,busy=false,current,lastError=null;
 const baseHome=typeof process.env.DSH_HOME==='string'&&process.env.DSH_HOME.trim()?process.env.DSH_HOME.trim():null;
 const statusPath=typeof cfg.statusPath==='string'&&cfg.statusPath.trim()?cfg.statusPath.trim():(baseHome?path.join(baseHome,'workbench','semantic-process.json'):null);
 function status(){return{enabled:!closed,ready:!!current&&!current.engine.closed,execution:'process',cpuThreads:current?.engine.cpuThreads??2,error:lastError,semantic:current?.engine.status()??null};}
 function save(){if(!statusPath)return;try{fs.mkdirSync(path.dirname(statusPath),{recursive:true});const tmp=statusPath+'.tmp';fs.writeFileSync(tmp,JSON.stringify(status(),null,2));fs.renameSync(tmp,statusPath);}catch(e){ctx.logger?.warn?.('Semantic status receipt unavailable: '+e.code);}}
 async function bind(){if(closed||busy)return;const wb=ctx.root.get('gmWorkbench');if(!wb||wb.closed)return;if(current?.wb===wb&&wb.library?.semantic===current.engine&&!current.engine.closed)return;busy=true;let engine;
  try{await wb.ready;if(closed||wb.closed||!wb.library)return;const previous=wb.library.semantic;
   engine=new SemanticEngine({cacheDir:previous.cacheDir,model:previous.model,maxCache:previous.maxCache,cpuThreads:cfg.cpuThreads??2,allowRemoteModels:cfg.allowRemoteModels===true||previous.allowRemoteModels===true});await engine.ready();if(closed||wb.closed){await engine.close();return;}
   const embed=engine.embed.bind(engine);engine.embed=(texts,options={})=>embed(texts,{...options,priority:options.priority??priority.getStore()??'interactive'});
   const backfill=wb.library._backfillEmbeddings,wrapped=function(...args){return priority.run('background',()=>backfill.apply(this,args));};
   current={wb,library:wb.library,previous,engine,backfill,wrapped};bindings.push(current);wb.library.semantic=engine;wb.semantic=engine;wb.library._backfillEmbeddings=wrapped;lastError=null;save();
  }catch(e){lastError=String(e.message).slice(0,600);await engine?.close();save();ctx.logger?.warn?.('Semantic process unavailable; existing search engine retained');}finally{busy=false;}
 }
 const timer=setInterval(()=>{void bind();},5000);timer.unref();void bind();
 ctx.effect(()=>async()=>{closed=true;clearInterval(timer);for(const b of bindings.reverse()){if(!b.wb.closed&&b.library.semantic===b.engine){b.library.semantic=b.previous;b.wb.semantic=b.previous;}if(b.library._backfillEmbeddings===b.wrapped)b.library._backfillEmbeddings=b.backfill;await b.engine.close();if(b.wb.closed)await b.previous.close();}save();},'ghostmetal-semantic-process:close');
 return{status};
}
