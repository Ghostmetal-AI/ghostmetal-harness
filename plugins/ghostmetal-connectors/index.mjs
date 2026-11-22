import path from 'node:path';
import {TypertRemoteService,Remote,principalOf} from '@deepseek-ai/dsh-typert-protocol';
import {secureStore,defaultKeyPath} from '../ghostmetal-account/secure-store.mjs';
import {Connectors} from './core.mjs';
import {bridgeConfig} from './presets.mjs';

export const name='ghostmetal-connectors';
export const inject=['typert','tools'];
const initializers=[];
export function connectorBusy(ctx){return ctx.get?.('agents')?.list?.().some(agent=>agent.status==='running')===true;}
export async function mountConnector(ctx,id,value,{loadMcp=()=>import('@deepseek-ai/dsh-mcp-client')}={}){
  const mcp=await loadMcp();
  // Secret-bearing transport settings stay in this closure, never in Cordis's
  // persisted settings tree or a model-readable tool argument/result.
  const transport=mcp.Config(bridgeConfig(id,value));
  const safeLogger=Object.fromEntries(['info','warn','error','debug'].map(level=>[level,()=>{
    if(level==='warn'||level==='error')ctx.logger[level]('MCP connector transport status changed (%s).',transport.serverName);
  }]));
  const fiber=ctx.plugin({name:'gm-connector-'+id,inject:mcp.inject,async apply(inner){
    // Native bridge logs remote exception text. Keep credentials/server payloads
    // out of app logs; startup errors exposed to the UI are bounded codes too.
    try{await mcp.apply(inner.extend({logger:safeLogger}),transport);}catch{throw Error('MCP_CONNECT_FAILED');}
  }});
  try{
    await fiber;
    if(fiber.state!==2)throw Error('MCP_CONNECT_FAILED');
    return{dispose:()=>fiber.dispose(),get toolCount(){return ctx.tools.definitions().filter(tool=>tool.name.startsWith('mcp__'+transport.serverName+'__')).length;}};
  }catch{await fiber.dispose();throw Error('MCP_CONNECT_FAILED');}
}
export class ConnectorSettings extends TypertRemoteService {
  constructor(ctx,config,{store,loadMcp}={}){super(ctx,'gmConnectors');for(const f of initializers)f.call(this);
    this.core=new Connectors({store:store??secureStore(config.storePath||path.join(path.dirname(defaultKeyPath()),'connectors.dpapi')),
      busy:()=>connectorBusy(ctx),connect:(id,value)=>mountConnector(ctx,id,value,{loadMcp})});
    this.startup=this.core.restore();
    ctx.effect(()=>async()=>{await this.core.close();await this.startup;},'gm-connectors:dispose');
  }
  requireOwner(){if(principalOf(this.ctx.invocation))throw Error('OWNER_REQUIRED');}
  status(){this.requireOwner();return this.core.status();}
  previewCommand(args){this.requireOwner();return this.core.previewCommand(args);}
  save(args){this.requireOwner();return this.core.save(args);}
  connect(args){this.requireOwner();return this.core.connect(args);}
  disconnect(args){this.requireOwner();return this.core.disconnect(args);}
  remove(args){this.requireOwner();return this.core.remove(args);}
}
for(const method of ['status','previewCommand','save','connect','disconnect','remove'])Remote(ConnectorSettings.prototype[method],{
  kind:'method',name:method,static:false,private:false,addInitializer:fn=>initializers.push(fn)
});
export function apply(ctx,config={}){new ConnectorSettings(ctx,config);}
