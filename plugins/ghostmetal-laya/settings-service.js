import {TypertRemoteService,Remote,principalOf} from '@deepseek-ai/dsh-typert-protocol';
const initializers=[];
export class LayaSettings extends TypertRemoteService {
  constructor(ctx,core){super(ctx,'gmLayaSettings');for(const initialize of initializers)initialize.call(this);this.core=core;}
  requireOwner(){if(principalOf(this.ctx.invocation))throw Error('OWNER_REQUIRED');}
  async status(){this.requireOwner();return this.core.status();}
  async configure(args){this.requireOwner();return this.core.configure(args??{});}
  async install(){this.requireOwner();return this.core.install();}
  async cancel(){this.requireOwner();return this.core.cancel();}
  async probe(){this.requireOwner();return this.core.probe();}
  async start(){this.requireOwner();await this.core.ready;if(this.core.starting||this.core.operation)throw Error('BUSY');this.core.start().catch(()=>{});return this.core.status();}
  async stop(){this.requireOwner();return this.core.stop();}
}
for(const name of ['status','configure','install','cancel','probe','start','stop'])Remote(LayaSettings.prototype[name],{kind:'method',name,static:false,private:false,addInitializer:fn=>initializers.push(fn)});
export function registerLayaSettings(ctx,core){return new LayaSettings(ctx,core);}
