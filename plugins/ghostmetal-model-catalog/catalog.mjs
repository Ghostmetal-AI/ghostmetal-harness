import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {validModelId, imagePriceMetadata, imagePriceFields} from '../ghostmetal-images/router.js';

export const CATALOG_URL = 'https://api.ghostmetal.io/v1/models';
export const MAX_BYTES = 2 * 1024 * 1024;
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const strings = value => Array.isArray(value) ? [...new Set(value.filter(v=>typeof v==='string' && /^[a-z][a-z0-9_:-]{0,63}$/.test(v)))].sort(compare) : null;
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const REASONING_LEVELS = new Set(['minimal','low','medium','high','xhigh','max']);
const reasoningLevels = value => Array.isArray(value)
  ? [...new Set(value.filter(v => REASONING_LEVELS.has(v)))].sort(compare)
  : null;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function catalogPath(root = process.env.GM_STATE_DIR ?? process.env.DSH_HOME) {
  return root ? path.join(path.resolve(root), 'model-catalog', 'catalog.json') : null;
}
/** Retain public capability metadata only, never arbitrary provider fields. */
export function normalizeCatalog(value) {
  if (!Array.isArray(value?.data) || !value.data.length || value.data.length > 512) throw Error('CATALOG_INVALID_RESPONSE');
  const seen = new Set();
  return value.data.map(m => {
    if (!m || !validModelId(m.id) || seen.has(m.id)) throw Error('CATALOG_INVALID_RESPONSE');
    seen.add(m.id);
    const input = strings(m.architecture?.input_modalities), output = strings(m.architecture?.output_modalities);
    const kind = m.kind === 'image_generation' ? 'image_generation' : (m.kind === 'speech' || output?.includes('audio')) ? 'speech' : output?.includes('text') ? 'chat' : 'unknown';
    const state = ['available','unavailable','degraded','maintenance'].includes(m.availability?.state) ? m.availability.state : 'unknown';
    const gen = flag(m.capabilities?.image_generation) ?? (kind === 'image_generation' || output?.includes('image') ? true : null);
    const apiDefaultMaxTokens = positive(m.api_default_max_tokens ?? m.default_max_tokens);
    return {
      id: m.id, kind, architecture: {input_modalities:input,output_modalities:output},
      context_length: positive(m.context_length ?? m.top_provider?.context_length),
      top_provider:{max_completion_tokens:positive(m.top_provider?.max_completion_tokens)},
      ...(apiDefaultMaxTokens ? {api_default_max_tokens:apiDefaultMaxTokens} : {}),
      supported_parameters:strings(m.supported_parameters),
      ...(Array.isArray(m.reasoning?.supported_efforts)
        ? {reasoning:{supported_efforts:reasoningLevels(m.reasoning.supported_efforts)}} : {}),
      capabilities:{image_generation:gen,image_editing:flag(m.capabilities?.image_editing),vision:flag(m.capabilities?.vision)},
      availability:{state,primary_healthy:flag(m.availability?.primary_healthy)},
      image_formats:Array.isArray(m.image_formats) ? [...new Set(m.image_formats.map(f=>f?.size).filter(s=>typeof s==='string' && /^\d{2,5}x\d{2,5}$/.test(s)))].sort(compare).map(size=>({size})) : [],
      ...(imagePriceMetadata(m.pricing).image !== undefined ? {pricing:imagePriceMetadata(m.pricing)} : {}),
    };
  }).sort((a,b)=>compare(a.id,b.id));
}
export function imageModels(models) {
  return models.filter(m=>m.kind==='image_generation'||m.architecture.output_modalities?.includes('image')).map(m=>({
    id:m.id,image_formats:m.image_formats,capabilities:m.capabilities,supported_parameters:m.supported_parameters,
    availability:m.availability.state,...imagePriceFields(m.pricing),
  }));
}
export function nativeModel(m, previous) {
  // Unknown modality/limits are displayed in the catalog but not invented for routing.
  if (m.kind !== 'chat' || !m.architecture.input_modalities?.includes('text') || !m.context_length || !m.top_provider.max_completion_tokens) return null;
  // Automatically configured routes must leave room for input and compaction.
  // Tiny contexts remain visible in the catalog until explicitly qualified.
  if (!previous && m.context_length < 8192) return null;
  const input = ['text','image'].filter(v=>m.architecture.input_modalities.includes(v));
  const legacyAutoCap = Math.min(8192, Math.floor(m.context_length * .1));
  const defaultMaxTokens = m.api_default_max_tokens ?? legacyAutoCap;
  const previousMaxTokens = positive(previous?.maxTokens);
  // Automatically lift profiles stuck on the old 8192 fallback cap when the API
  // advertises a higher default, while preserving explicit user overrides.
  const effectiveMaxTokens = previousMaxTokens && !(m.api_default_max_tokens && previousMaxTokens === legacyAutoCap && m.api_default_max_tokens > previousMaxTokens)
    ? previousMaxTokens
    : defaultMaxTokens;
  return {...previous,id:m.id,name:m.id + (m.availability.state==='available' ? '' : ' · недоступна'),
    contextWindow:m.context_length,maxTokens:Math.min(effectiveMaxTokens,m.top_provider.max_completion_tokens),input,
    // Always sync advertised reasoning levels from the API catalog; never invent
    // levels when the catalog omits supported_efforts.
    ...(previous ? {} : {reasoningEfforts:false}),
    ...(m.supported_parameters?.includes('reasoning_effort') && m.reasoning?.supported_efforts?.length
       ? {reasoningEfforts:Object.fromEntries(m.reasoning.supported_efforts.map(level=>[level,level]))} : {}),
    ...(Array.isArray(m.supported_parameters) && !m.supported_parameters.includes('reasoning_effort') ? {reasoningEfforts:false} : {}),
  };
}
export function mergeNativeModels(current, models) {
  const byId=new Map(models.map(m=>[m.id,m])), seen=new Set();
  const merged=current.map(previous=>{
    seen.add(previous.id);const found=byId.get(previous.id);
    return found ? nativeModel(found,previous) ?? {...previous,name:previous.id+' · возможности неизвестны'} : {...previous,name:previous.id+' · недоступна'};
  });
  for(const m of models) if(!seen.has(m.id)){const next=nativeModel(m);if(next)merged.push(next);}
  return merged;
}
export async function readCatalog(filename) {
  if(!filename)return null;
  try {
    const stat=await fs.lstat(filename);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BYTES)throw Error();
    const saved=JSON.parse(await fs.readFile(filename,'utf8'));
    const models=normalizeCatalog({data:saved.models});
    if(saved.schema!==1||saved.source!==CATALOG_URL||!Number.isSafeInteger(saved.fetchedAt)||saved.fetchedAt<0||saved.digest!==hash(models))throw Error();
    return {schema:1,source:CATALOG_URL,fetchedAt:saved.fetchedAt,digest:saved.digest,models};
  } catch(error) { if(error.code==='ENOENT')return null;throw Error('CATALOG_CACHE_INVALID'); }
}
export class Catalog {
  constructor({filename=catalogPath(),fetchImpl=globalThis.fetch,getKey=async()=>undefined,now=Date.now,timeoutMs=10000,onUpdate=async()=>{}}={}) {
    this.filename=filename;this.fetchImpl=fetchImpl;this.getKey=getKey;this.now=now;this.timeoutMs=timeoutMs;this.onUpdate=onUpdate;
    this.snapshot=null;this.error=null;this.closed=false;this.inflight=null;this.controller=null;
    this.ready=this.load();
  }
  async load(){try{this.snapshot=await readCatalog(this.filename);}catch{this.error='CATALOG_CACHE_INVALID';}}
  status(){return {source:CATALOG_URL,ready:!!this.snapshot,refreshing:!!this.inflight,fetchedAt:this.snapshot?.fetchedAt??null,
    stale:!this.snapshot||this.now()-this.snapshot.fetchedAt>15*60_000,error:this.error,digest:this.snapshot?.digest??null,models:structuredClone(this.snapshot?.models??[])};}
  refresh(){
    if(this.closed)return Promise.reject(Error('CATALOG_CLOSED'));
    if(this.inflight)return this.inflight;
    const job=this.refreshOnce().finally(()=>{if(this.inflight===job)this.inflight=null;});this.inflight=job;return job;
  }
  async refreshOnce(){
    await this.ready;if(this.closed)throw Error('CATALOG_CLOSED');
    const controller=this.controller=new AbortController();let timer;
    try {
      const operation=(async()=>{
        const key=await this.getKey();controller.signal.throwIfAborted();
        const response=await this.fetchImpl(CATALOG_URL,{method:'GET',headers:{Accept:'application/json',...(key?{Authorization:`Bearer ${key}`}:{})},redirect:'error',signal:controller.signal});
        if(!response.ok){await response.body?.cancel();throw Error(response.status===401||response.status===403?'CATALOG_AUTH_REQUIRED':'CATALOG_UNAVAILABLE');}
        let size=0;const chunks=[];
        try{for await(const chunk of response.body){size+=chunk.length;if(size>MAX_BYTES)throw Error('CATALOG_INVALID_RESPONSE');chunks.push(chunk);}}
        catch(error){await response.body?.cancel().catch(()=>{});throw error;}
        const models=normalizeCatalog(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        controller.signal.throwIfAborted();return {schema:1,source:CATALOG_URL,fetchedAt:this.now(),digest:hash(models),models};
      })();
      const next=await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('CATALOG_TIMEOUT'));},this.timeoutMs);})]);
      if(this.closed)throw Error('CATALOG_CLOSED');
      if(this.filename){
        const temporary=this.filename+'.'+randomUUID()+'.tmp';
        try{await fs.mkdir(path.dirname(this.filename),{recursive:true});await fs.writeFile(temporary,JSON.stringify(next),{mode:0o600,flag:'wx'});
          if(this.closed)throw Error('CATALOG_CLOSED');await fs.rename(temporary,this.filename);
        }catch(error){await fs.rm(temporary,{force:true}).catch(()=>{});throw Error(error.message==='CATALOG_CLOSED'?'CATALOG_CLOSED':'CATALOG_CACHE_WRITE_FAILED');}
      }
      this.snapshot=next;this.error=null;await this.onUpdate();return this.status();
    }catch(error){
      this.error=['CATALOG_AUTH_REQUIRED','CATALOG_UNAVAILABLE','CATALOG_INVALID_RESPONSE','CATALOG_TIMEOUT','CATALOG_CACHE_WRITE_FAILED','CATALOG_CLOSED'].includes(error.message)?error.message:'CATALOG_UNAVAILABLE';
      return this.status();
    }finally{clearTimeout(timer);if(this.controller===controller)this.controller=null;}
  }
  async close(){this.closed=true;this.controller?.abort();await this.inflight;}
}
