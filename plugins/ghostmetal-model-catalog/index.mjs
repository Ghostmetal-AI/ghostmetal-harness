import path from 'node:path';
import {TypertRemoteService, Remote, principalOf} from '@deepseek-ai/dsh-typert-protocol';
import {Catalog, catalogPath, imageModels, mergeNativeModels, nativeModel} from './catalog.mjs';
export const name='ghostmetal-model-catalog';
export const inject=['credentials'];
const initializers=[];
export class CatalogRpc extends TypertRemoteService {
  constructor(ctx,controller){super(ctx,'gmModelCatalog');for(const fn of initializers)fn.call(this);this.controller=controller;}
  requireOwner(){if(principalOf(this.ctx.invocation))throw Error('OWNER_REQUIRED');}
  async status(){this.requireOwner();await this.controller.catalog.ready;return this.controller.status();}
  async refresh(){this.requireOwner();await this.controller.catalog.refresh();return this.controller.status();}
}
for(const method of ['status','refresh'])Remote(CatalogRpc.prototype[method],{kind:'method',name:method,static:false,private:false,addInitializer:fn=>initializers.push(fn)});

export class CatalogController {
  constructor(ctx,config={}){
    this.ctx=ctx;this.namespace=config.settingsNamespace??'llm-pi-ai';this.active=0;this.closed=false;this.integration='waiting';this.applied=null;this.syncing=null;
    this.catalog=new Catalog({filename:config.stateDir?path.join(path.resolve(config.stateDir),'catalog.json'):catalogPath(),
      getKey:async()=> (await ctx.credentials.resolve('GHOSTMETAL_API_KEY'))?.value,
      onUpdate:()=>this.sync()});
  }
  busy(){return this.active>0||this.ctx.get('agents')?.list().some(agent=>agent.status==='running')===true;}
  configuredModels(){
    try{
      const settings=this.ctx.get('settings');
      const descriptor=settings?.describe({redactSecrets:true}).find(item=>item.ns===this.namespace);
      const list=descriptor?.value?.providers?.ghostmetal?.models;
      return Array.isArray(list)?list.map(m=>({id:m.id,contextWindow:m.contextWindow??null,maxTokens:m.maxTokens??null})):[];
    }catch{return [];}
  }
  defaultSelection(){
    try{
      const sel=this.ctx.get('agentDefaultModel')?.currentSelection?.();
      return sel?.provider&&sel?.model?{provider:sel.provider,model:sel.model}:null;
    }catch{return null;}
  }
  status(){return {...this.catalog.status(),integration:this.integration,appliedDigest:this.applied?.digest??null,configuredModels:this.configuredModels(),defaultModel:this.defaultSelection()};}
  async images(){await this.catalog.ready;if(!this.catalog.snapshot)await this.catalog.refresh();return imageModels(this.catalog.snapshot?.models??[]);}
  sync(){
    if(this.closed)return Promise.resolve();
    if(this.syncing)return this.syncing;
    const job=this.syncOnce().finally(()=>{if(this.syncing===job)this.syncing=null;});this.syncing=job;return job;
  }
  async syncOnce(){
    await this.catalog.ready;
    const next=this.catalog.snapshot,settings=this.ctx.get('settings'),llm=this.ctx.get('llm');
    if(this.closed||!next)return;
    if(!settings||!llm){this.integration='waiting_for_native_services';return;}
    if(this.busy()){this.integration='deferred_until_idle';return;}
    try{
      const descriptor=settings.describe({redactSecrets:true}).find(item=>item.ns===this.namespace);
      const provider=descriptor?.value?.providers?.ghostmetal;
      if(!provider||provider.baseURL!=='https://api.ghostmetal.io/v1'||provider.api!=='openai-completions'||!Array.isArray(provider.models)){
        this.integration='route_not_configured';return;
      }
      const models=mergeNativeModels(provider.models,next.models);
      if(this.closed||this.busy()){this.integration='deferred_until_idle';return;}
      const changed=JSON.stringify(models)!==JSON.stringify(provider.models),previousDigest=this.applied?.digest;
      if(changed){
        if(!settings.writable){this.integration='profile_read_only';return;}
        await settings.mutate(this.namespace,[{op:'set',path:['providers','ghostmetal','models'],value:models}],descriptor.revision);
      }
      if(this.closed)return;
      this.applied=next;this.integration='applied';
      // Official native notification: selectors re-read llm.listModels().
      if(changed||previousDigest!==next.digest)this.ctx.emit('llm/models-updated','ghostmetal');
    }catch(error){this.integration=error.code==='SETTINGS_CONFLICT'?'revision_conflict':'native_update_failed';}
  }
  available(model){
    if(!this.applied)return true;
    const found=this.applied.models.find(m=>m.id===model);
    return !!found&&found.availability.state==='available'&&!!nativeModel(found);
  }
  async close(){this.closed=true;await this.catalog.close();await this.syncing;}
}
export function apply(ctx,config={}){
  const controller=new CatalogController(ctx,config);
  ctx.provide('gmCatalog',controller);
  ctx.inject(['settings','llm'],()=>controller.sync());
  ctx.inject(['typert'],child=>{new CatalogRpc(child,controller);});
  ctx.on('agent/status',()=>{controller.sync().catch(()=>{});});
  ctx.on('credentials/reference-updated',ref=>{if(ref==='GHOSTMETAL_API_KEY'&&!controller.closed)controller.catalog.refresh().catch(()=>{});});
  ctx.on('llm/stream',(options,next)=>(async function*(){
    const gm=options.provider==='ghostmetal';
    if(gm&&!controller.available(options.model))throw Object.assign(Error('Выбранная модель отсутствует или её возможности недоступны. Выберите другую модель; текущий выбор сохранён.'),{code:'MODEL_UNAVAILABLE'});
    if(gm)controller.active++;
    try{yield*next();}finally{if(gm){controller.active--;controller.sync().catch(()=>{});}}
  })());
  const hasCredential=async()=>Boolean((await ctx.credentials.resolve('GHOSTMETAL_API_KEY'))?.value);
  const refreshIfSignedIn=async()=>{if(controller.closed)return;if(config.allowUnauthenticatedRefresh===true||await hasCredential())await controller.catalog.refresh();};
  const interval=Math.max(60_000,Math.min(24*60*60_000,Number(config.refreshIntervalMs)||15*60_000));
  const timer=setInterval(()=>refreshIfSignedIn().catch(()=>{}),interval);timer.unref?.();
  // Does not block plugin boot, model requests, or foreground UI on network I/O.
  // Avoid pre-login network beacons until the user has signed in.
  controller.catalog.ready.then(()=>{controller.sync().catch(()=>{});if(config.startup!==false&&!controller.closed)refreshIfSignedIn().catch(()=>{});});
  ctx.effect(()=>async()=>{clearInterval(timer);await controller.close();},'gm-catalog:dispose');
}
