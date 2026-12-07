import path from 'node:path';
import fs from 'node:fs';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nodeExecutable,externalResourcePath} from '../runtime-paths.mjs';
import {sanitizedChildEnv} from '../../ghostmetal-assurance/security.mjs';
export {cosine} from './semantic-runtime.mjs';
import {cosine} from './semantic-runtime.mjs';
const MODEL='Xenova/paraphrase-multilingual-MiniLM-L12-v2';
/** Keep tokenization, inference and pooling out of the Desktop process. */
export class SemanticEngine {
 constructor({cacheDir,model=MODEL,maxCache=3000,cpuThreads=2,allowRemoteModels=false}={}){this.cacheDir=cacheDir??path.join(path.dirname(fileURLToPath(import.meta.url)),'models');this.model=model;this.maxCache=maxCache;this.allowRemoteModels=allowRemoteModels===true;this.cpuThreads=Math.max(1,Math.min(4,Math.trunc(cpuThreads)||2));this.state={mode:'not_loaded',model,local:true,dimensions:384,error:null,download:null,cachedTexts:0};this.pending=new Map();this.nextId=0;this.worker=null;this.closed=false;this.loading=null;}
 _start(){if(this.closed)throw Error('Semantic engine is closed');if(this.worker)return;const env=sanitizedChildEnv({ELECTRON_RUN_AS_NODE:undefined},{includeUserDirs:true});const execPath=nodeExecutable();if(!fs.existsSync(execPath))throw Error('Bundled Node runtime is unavailable');const w=fork(externalResourcePath(fileURLToPath(new URL('./semantic-process.mjs',import.meta.url))),[],{execPath,execArgv:[],windowsHide:true,stdio:['ignore','ignore','pipe','ipc'],env});this.worker=w;let stderr='';w.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-1000);});w.send({init:{cacheDir:this.cacheDir,model:this.model,maxCache:this.maxCache,cpuThreads:this.cpuThreads,allowRemoteModels:this.allowRemoteModels}});
  w.on('message',m=>{if(this.worker!==w)return;if(m.status)this.state={...m.status};if(m.id===undefined)return;const p=this.pending.get(m.id);if(!p)return;this.pending.delete(m.id);m.error?p.reject(Error(m.error)):p.resolve(m.result);});
  const fail=e=>{if(this.worker!==w)return;this.worker=null;this.state={...this.state,mode:'lexical_fallback',error:String(e.message).slice(0,600)};for(const p of this.pending.values())p.reject(e);this.pending.clear();};w.on('error',fail);w.on('exit',code=>{if(this.worker===w){if(this.closed){this.worker=null;return;}fail(Error('Semantic process exited '+code+(stderr?' '+stderr:'')));}});
 }
 _request(method,args=[],priority=0){this._start();const id=++this.nextId;return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject});try{this.worker.send({id,method,args,priority},e=>{if(e){this.pending.delete(id);reject(e);}});}catch(e){this.pending.delete(id);reject(e);}});}
 async ready(){if(this.closed)throw Error('Semantic engine is closed');if(this.state.mode==='ready'&&this.worker)return this;if(this.loading)return this.loading;this.state.mode='loading';this.loading=this._request('ready').then(()=>this).finally(()=>{this.loading=null;});return this.loading;}
 status(){return{...this.state,execution:'process',cpuThreads:this.cpuThreads};}
 async embed(texts,{priority='interactive'}={}){await this.ready();const input=Array.isArray(texts)?texts:[texts],result=[];for(let i=0;i<input.length;i+=8){const batch=input.slice(i,i+8);result.push(...await this._request('embed',[batch],priority==='background'?1:0));}return result;}
 async rank(query,items,{text='text',limit=10}={}){if(!items.length)return[];const vectors=await this.embed([query,...items.map(item=>typeof text==='function'?text(item):item[text]??'')]);return items.map((item,i)=>({...item,semanticScore:cosine(vectors[0],vectors[i+1])})).sort((a,b)=>b.semanticScore-a.semanticScore).slice(0,limit);}
 async close(){if(this.closed)return;this.closed=true;const worker=this.worker;if(!worker)return;for(const p of this.pending.values())p.reject(Error('Semantic engine closed'));this.pending.clear();await new Promise(resolve=>{const timer=setTimeout(()=>{worker.kill();},5000);timer.unref();worker.once('exit',()=>{clearTimeout(timer);resolve();});if(worker.connected)worker.send({shutdown:true});else worker.kill();});if(this.worker===worker)this.worker=null;this.state={...this.state,mode:'not_loaded',cachedTexts:0};}
}
export async function semanticRank(query,items,{engine,...options}={}){if(!engine)throw new TypeError('semanticRank requires a shared SemanticEngine.');return engine.rank(query,items,options);}
