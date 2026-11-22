import {randomUUID} from 'node:crypto';
import {PRESETS,validateConnection,publicConnection,commandPreview} from './presets.mjs';

export class Connectors {
  constructor({store,connect,busy=()=>false}){
    this.store=store;this.mount=connect;this.busy=busy;this.items=[];this.live=new Map();this.states=new Map();this.queue=Promise.resolve();this.closed=false;
    this.ready=this.load();
  }
  async load(){
    try{const raw=await this.store.read();if(raw){const data=JSON.parse(raw);if(data.schema!==1||!Array.isArray(data.items)||data.items.length>20)throw Error();
      this.items=data.items.map(item=>{if(!/^[a-f0-9-]{36}$/.test(item.id))throw Error();return{id:item.id,enabled:!!item.enabled,value:validateConnection(item.value)};});
      if(new Set(this.items.map(x=>x.id)).size!==this.items.length)throw Error();}}
    catch{this.loadError='CONNECTOR_STORE_UNAVAILABLE';}
  }
  snapshot(){return{presets:PRESETS,connections:this.items.map(x=>{
    const state=this.states.get(x.id),handle=this.live.get(x.id);
    return publicConnection(x,handle?{...state,status:'registered',toolCount:handle.toolCount,connectionState:'not_probed'}:state);
  }),error:this.loadError||null};}
  async status(){await this.ready;return this.snapshot();}
  async previewCommand({id}){await this.ready;if(this.loadError)throw Error(this.loadError);const item=this.items.find(x=>x.id===id);if(!item)throw Error('CONNECTOR_NOT_FOUND');return commandPreview(item);}
  async persist(){await this.store.write(JSON.stringify({schema:1,items:this.items}));}
  serialized(fn){const run=this.queue.then(async()=>{await this.ready;if(this.closed)throw Error('CONNECTORS_CLOSED');if(this.loadError)throw Error(this.loadError);if(this.busy())throw Error('WAIT_FOR_ACTIVE_TURN');return fn();});this.queue=run.catch(()=>{});return run;}
  async save(input){return this.serialized(async()=>{
    const value=validateConnection(input),old=input.id?this.items.find(x=>x.id===input.id):null;
    if(input.id&&!old)throw Error('CONNECTOR_NOT_FOUND');
    if(!old&&this.items.length>=20)throw Error('CONNECTOR_LIMIT');
    if(old?.enabled||this.live.has(old?.id))throw Error('DISCONNECT_BEFORE_EDIT');
    const id=old?.id||randomUUID(),before=this.items;
    this.items=[...before.filter(x=>x.id!==id),{id,value,enabled:false}];
    try{await this.persist();}catch{this.items=before;throw Error('CONNECTOR_STORE_UNAVAILABLE');}
    return this.snapshot();
  });}
  async mountItem(item){
    if(this.live.has(item.id)||this.closed)return;
    this.states.set(item.id,{status:'connecting'});
    try{const handle=await this.mount(item.id,item.value);if(this.closed){await handle.dispose();throw Error('CONNECTORS_CLOSED');}
      this.live.set(item.id,handle);this.states.set(item.id,{status:'registered',toolCount:handle.toolCount,connectionState:'not_probed'});}
    catch{this.states.set(item.id,{status:'failed',error:'MCP_CONNECT_FAILED'});throw Error('MCP_CONNECT_FAILED');}
  }
  async connect({id,confirmCommand=false,reviewToken}){return this.serialized(async()=>{
    const item=this.items.find(x=>x.id===id);if(!item)throw Error('CONNECTOR_NOT_FOUND');
    if(item.value.preset==='custom-stdio'&&!confirmCommand)throw Error('LOCAL_COMMAND_CONFIRMATION_REQUIRED');
    if(item.value.preset==='custom-stdio'&&reviewToken!==commandPreview(item).reviewToken)throw Error('LOCAL_COMMAND_REVIEW_REQUIRED');
    await this.mountItem(item);
    item.enabled=true;
    try{await this.persist();}catch{item.enabled=false;await this.unmount(id);throw Error('CONNECTOR_STORE_UNAVAILABLE');}
    return this.snapshot();
  });}
  async unmount(id){const handle=this.live.get(id);if(handle){await handle.dispose();this.live.delete(id);}this.states.set(id,{status:'disconnected'});}
  async disconnect({id}){return this.serialized(async()=>{
    const item=this.items.find(x=>x.id===id);if(!item)throw Error('CONNECTOR_NOT_FOUND');
    // Persist revocation before teardown so restart cannot resurrect a revoked server.
    const before=item.enabled;item.enabled=false;try{await this.persist();}catch{item.enabled=before;throw Error('CONNECTOR_STORE_UNAVAILABLE');}
    await this.unmount(id);return this.snapshot();
  });}
  async remove({id}){return this.serialized(async()=>{const item=this.items.find(x=>x.id===id);if(!item)throw Error('CONNECTOR_NOT_FOUND');
    if(item.enabled||this.live.has(id))throw Error('DISCONNECT_BEFORE_REMOVE');const before=this.items;this.items=before.filter(x=>x.id!==id);
    try{await this.persist();}catch{this.items=before;throw Error('CONNECTOR_STORE_UNAVAILABLE');}this.states.delete(id);return this.snapshot();});}
  async restore(){
    // Startup and owner RPCs share one queue; a connect clicked during restore
    // must join the existing lifecycle instead of spawning a second process.
    try{return await this.serialized(()=>Promise.allSettled(this.items.filter(x=>x.enabled).map(x=>this.mountItem(x))));}catch{}
  }
  async close(){this.closed=true;await this.queue;await Promise.allSettled([...this.live.keys()].map(id=>this.unmount(id)));}
}
