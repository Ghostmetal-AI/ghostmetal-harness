import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { TypertRemoteService, Remote, principalOf } from '@deepseek-ai/dsh-typert-protocol';
import { definition, KEY } from './projection.mjs';
import { SuggestionCore } from './core.mjs';
export const name = 'ghostmetal-next-prompt';
export const inject = ['typert','credentials','sessionProjections','sessionController'];
const initializers=[];
export const NEXT_PROMPT_REMOTE_METHODS=['suggest','cancel','status'];
export class NextPromptService extends TypertRemoteService {
  constructor(ctx,config) {
    super(ctx,'gmNextPrompt'); for(const initialize of initializers)initialize.call(this);
    const filename=path.join(process.env.DSH_HOME ?? process.cwd(),'next-prompts','attempts.json');
    let records=[];
    try { const parsed=JSON.parse(fs.readFileSync(filename,'utf8')); if(parsed.version!==1||!Array.isArray(parsed.records))throw Error('Invalid attempts'); records=parsed.records; }
    catch(e){if(e.code!=='ENOENT')this.storageError=true;}
    const save=records=>{ fs.mkdirSync(path.dirname(filename),{recursive:true});fs.writeFileSync(filename+'.next',JSON.stringify({version:1,records}));fs.renameSync(filename+'.next',filename); };
    const fallbackModel=config.model??'qwen-4.0';
    this.core=new SuggestionCore({records,save,timeoutMs:Math.max(500,Math.min(5000,config.timeoutMs??3000)),model:fallbackModel,
      resolveRoute:()=>{const cat=ctx.root?.get?.('gmCatalog')??ctx.get?.('gmCatalog');return cat?.resolveRole?.('nextPrompt',{fallbackModel})??{model:fallbackModel,reasoningEffort:undefined};},
      credential:async()=>(await ctx.credentials.resolve('GHOSTMETAL_API_KEY'))?.value,
      getContext:async(args,signal)=>{
        const snapshot=await ctx.sessionController.projections({sessionId:args.sessionId},signal);
        const view=snapshot?.values?.[KEY];
        return view?.ready&&view.turn===args.turn&&view.seq===args.seq ? view.context : null;
      }
    });
    if(this.storageError)this.core.dispose();
  }
  requireOwner() { if(principalOf(this.ctx.invocation))throw Error('OWNER_REQUIRED'); }
  async suggest(args) { this.requireOwner(); return this.core.suggest(args); }
  async cancel(args) { this.requireOwner(); if(typeof args?.token==='string'&&args.token.length<=100)this.core.cancel(args.token); return {ok:true}; }
  async status() { this.requireOwner(); return {...this.core.status(),storageError:!!this.storageError}; }
}
for(const method of NEXT_PROMPT_REMOTE_METHODS)Remote(NextPromptService.prototype[method],{kind:'method',name:method,static:false,private:false,addInitializer:fn=>initializers.push(fn)});
export function apply(ctx,config={}) {
  ctx.sessionProjections.register(definition(z));
  const service=new NextPromptService(ctx,config);
  ctx.on('llm/stream',(options,next)=>(async function*(){ const foreground=!!options.sessionId; if(foreground)service.core.foregroundStart();try {yield* next();} finally{if(foreground)service.core.foregroundEnd();} })());
  ctx.on('session/event',(_session,event)=>{if(event.type==='turn/start')service.core.flight?.controller.abort();});
  ctx.effect(()=>()=>service.core.dispose(),'gm-next-prompt:dispose');
}
