import path from 'node:path';
import { createRequire } from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const require = createRequire(import.meta.url);
const MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export function cosine(a,b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot=0, na=0, nb=0;
  for(let i=0;i<a.length;i++){ dot+=a[i]*b[i]; na+=a[i]*a[i]; nb+=b[i]*b[i]; }
  return na && nb ? dot/Math.sqrt(na*nb) : 0;
}
/** CPU multilingual embeddings; document texts remain on this machine. Only model weights download. */
export class SemanticEngine {
  constructor({cacheDir, model=MODEL, maxCache=3000, cpuThreads=2, allowRemoteModels=false, allowArbitraryRemoteModels=false}={}) {
    this.cacheDir=cacheDir ?? path.join(path.dirname(fileURLToPath(import.meta.url)),'models');
    this.model=model; this.maxCache=maxCache; this.cache=new Map();
    this.allowRemoteModels=allowRemoteModels===true && (model===MODEL || allowArbitraryRemoteModels===true);
    this.cpuThreads=Math.max(1,Math.min(4,Math.trunc(cpuThreads)||2));
    this.state={mode:'not_loaded',model,local:true,dimensions:384,error:null,download:null};
  }
  async ready() {
    if(this.extractor) return this;
    if(this.loading) return this.loading;
    this.loading=(async()=>{
      this.state.mode='loading';
      try {
        const resolved=require.resolve('@huggingface/transformers',{paths:[path.join(path.dirname(require.resolve('./semantic.mjs')),'deps')]});
        const imported=await import(pathToFileURL(resolved).href); const {pipeline,env}=imported.default??imported;
        env.cacheDir=this.cacheDir; env.allowRemoteModels=this.allowRemoteModels;
        this.extractor=await pipeline('feature-extraction',this.model,{device:'cpu',dtype:'q8',session_options:{intraOpNumThreads:this.cpuThreads,interOpNumThreads:1,executionMode:'sequential'},progress_callback:(x)=>{this.state.download={status:x.status,file:x.file,progress:x.progress};}});
        this.state.mode='ready'; this.state.download=null; this.state.error=null; return this;
      } catch(error){this.state.mode='lexical_fallback'; this.state.error=String(error.message).slice(0,600); throw error;}
      finally {this.loading=null;}
    })();
    return this.loading;
  }
  status(){return {...this.state,cachedTexts:this.cache.size};}
  async embed(texts) {
    await this.ready();
    const input=Array.isArray(texts)?texts:[texts];
    const output=new Array(input.length);
    for(let start=0;start<input.length;start+=8) {
      const batch=input.slice(start,start+8).map(x=>String(x).normalize('NFKC').slice(0,3000));
      const missing=[...new Set(batch.filter(x=>!this.cache.has(x)))];
      if(missing.length){
        const tensor=await this.extractor(missing,{pooling:'mean',normalize:true,truncation:true,max_length:256});
        const rows=tensor.tolist();
        missing.forEach((text,i)=>this.cache.set(text,rows[i]));
        while(this.cache.size>this.maxCache) this.cache.delete(this.cache.keys().next().value);
      }
      batch.forEach((text,i)=>output[start+i]=this.cache.get(text));
    }
    return output;
  }
  async rank(query, items, {text='text',limit=10}={}) {
    if(!items.length) return [];
    const vectors=await this.embed([query,...items.map(item=>typeof text==='function'?text(item):item[text]??'')]);
    return items.map((item,i)=>({...item,semanticScore:cosine(vectors[0],vectors[i+1])})).sort((a,b)=>b.semanticScore-a.semanticScore).slice(0,limit);
  }
  async close(){if(this.extractor){await this.extractor.dispose?.(); this.extractor=null;this.state.mode='not_loaded';}this.cache.clear();}
}
export async function semanticRank(query,items,{engine,...options}={}) {
  if(!engine) throw new TypeError('semanticRank requires a shared SemanticEngine.');
  return engine.rank(query,items,options);
}


