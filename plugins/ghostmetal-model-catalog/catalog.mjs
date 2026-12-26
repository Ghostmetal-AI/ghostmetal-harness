import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {validModelId, imagePriceMetadata, imagePriceFields} from '../ghostmetal-images/router.js';

export const CATALOG_URL = 'https://api.ghostmetal.io/v1/models';
export const MAX_BYTES = 2 * 1024 * 1024;
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const strings = value => Array.isArray(value) ? [...new Set(value.filter(v=>typeof v==='string' && /^[a-z][a-z0-9_:-]{0,63}$/.test(v)))].sort(compare) : null;
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : null;
const sortNumber = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;
const badgeString = value => typeof value === 'string' && /^[a-z0-9_-]{1,32}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
const flag = value => typeof value === 'boolean' ? value : null;
const API_REASONING_LEVELS = new Set(['none','off','minimal','low','medium','high','xhigh','max']);
export const REASONING_ORDER = ['off','minimal','low','medium','high','xhigh','max'];

function normalizeApiEffort(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!API_REASONING_LEVELS.has(v)) return null;
  return v;
}

export function apiEffortToDsh(value) {
  const v = normalizeApiEffort(value);
  if (!v) return null;
  return v === 'none' ? 'off' : v;
}

const reasoningLevels = value => Array.isArray(value)
  ? [...new Set(value.map(normalizeApiEffort).filter(Boolean))].sort(compare)
  : null;

function extractAliasTarget(m) {
  for (const raw of [m.alias_target, m.alias_of, m.target_model, m.target, m.canonical_id, m.canonical_model, m.resolves_to]) {
    if (typeof raw === 'string' && validModelId(raw) && raw !== m.id) return raw;
  }
  return null;
}

function extractAliases(m) {
  if (!Array.isArray(m.aliases)) return [];
  return [...new Set(m.aliases.filter(a => typeof a === 'string' && validModelId(a) && a !== m.id))].sort(compare);
}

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
    const isSpeech = m.kind === 'speech' || m.kind === 'transcription' || output?.includes('audio')
      || (input?.includes('audio') && !input?.includes('text') && m.capabilities?.speech_to_text === true);
    const kind = m.kind === 'image_generation' ? 'image_generation' : isSpeech ? 'speech' : output?.includes('text') ? 'chat' : 'unknown';
    const state = ['available','unavailable','degraded','maintenance'].includes(m.availability?.state) ? m.availability.state : 'unknown';
    const gen = flag(m.capabilities?.image_generation) ?? (kind === 'image_generation' || output?.includes('image') ? true : null);
    const contextLength = positive(m.context_window ?? m.top_provider?.context_window ?? m.context_length ?? m.top_provider?.context_length);
    const outputReserve = positive(m.output_reserve ?? m.top_provider?.output_reserve);
    const apiDefaultMaxTokens = positive(m.api_default_max_tokens ?? m.default_max_tokens);
    const supportedEfforts = Array.isArray(m.reasoning?.supported_efforts) ? reasoningLevels(m.reasoning.supported_efforts) : null;
    const defaultEffort = normalizeApiEffort(m.reasoning?.default_effort);
    const reasoning = (supportedEfforts?.length || defaultEffort)
      ? {
        ...(supportedEfforts?.length ? {supported_efforts: supportedEfforts} : {}),
        ...(defaultEffort ? {default_effort: defaultEffort} : {}),
      }
      : null;
    const siteSort = sortNumber(m.site_sort);
    const siteBadge = badgeString(m.site_badge);
    const aliasTarget = extractAliasTarget(m);
    const aliases = extractAliases(m);
    const isDefault = flag(m.is_default ?? m.default);
    return {
      id: m.id, kind, architecture: {input_modalities:input,output_modalities:output},
      context_length: contextLength,
      top_provider:{max_completion_tokens:positive(m.top_provider?.max_completion_tokens)},
      ...(outputReserve ? {output_reserve:outputReserve} : {}),
      ...(apiDefaultMaxTokens ? {api_default_max_tokens:apiDefaultMaxTokens} : {}),
      ...(siteSort !== null ? {site_sort:siteSort} : {}),
      ...(siteBadge ? {site_badge:siteBadge} : {}),
      ...(isDefault === true ? {is_default:true} : {}),
      ...(aliasTarget ? {alias_target:aliasTarget} : {}),
      ...(aliases.length ? {aliases} : {}),
      supported_parameters:strings(m.supported_parameters),
      ...(reasoning ? {reasoning} : {}),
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

export function buildReasoningEffortsMap(m) {
  if (!m?.supported_parameters?.includes('reasoning_effort') || !m.reasoning?.supported_efforts?.length) return false;
  const map = {};
  for (const apiLevel of m.reasoning.supported_efforts) {
    const dshLevel = apiEffortToDsh(apiLevel);
    if (!dshLevel) continue;
    map[dshLevel] = apiLevel === 'none' ? 'none' : dshLevel;
  }
  const hasThinking = Object.keys(map).some(k => k !== 'off');
  return hasThinking ? map : false;
}

export function supportedReasoningEfforts(m) {
  const map = buildReasoningEffortsMap(m);
  if (!map) return [];
  return REASONING_ORDER.filter(level => Object.hasOwn(map, level));
}

export function defaultReasoningEffort(m) {
  const supported = supportedReasoningEfforts(m);
  if (!supported.length) return undefined;
  const declared = apiEffortToDsh(m?.reasoning?.default_effort);
  if (declared && supported.includes(declared)) return declared;
  return supported.find(level => level !== 'off') ?? supported[0];
}

export function sortCatalogModels(models) {
  return [...models].sort((a, b) => {
    const sa = a.site_sort ?? 999999;
    const sb = b.site_sort ?? 999999;
    if (sa !== sb) return sa - sb;
    const fa = a.site_badge === 'flagship' ? 0 : 1;
    const fb = b.site_badge === 'flagship' ? 0 : 1;
    if (fa !== fb) return fa - fb;
    return compare(a.id, b.id);
  });
}

export function displayModelName(m) {
  const base = m.alias_target ? `${m.id} → ${m.alias_target}` : m.id;
  return m.availability?.state === 'available' ? base : `${base} · недоступна`;
}

export function nativeModel(m, previous) {
  // Unknown modality/limits are displayed in the catalog but not invented for routing.
  if (m.kind !== 'chat' || !m.architecture.input_modalities?.includes('text') || !m.context_length || !m.top_provider.max_completion_tokens) return null;
  // Automatically configured routes must leave room for input and compaction.
  // Tiny contexts remain visible in the catalog until explicitly qualified.
  if (!previous && m.context_length < 8192) return null;
  const input = ['text','image'].filter(v=>m.architecture.input_modalities.includes(v));
  const legacyAutoCap = Math.min(8192, Math.floor(m.context_length * .1));
  const advertisedDefault = m.api_default_max_tokens ?? m.output_reserve;
  const defaultMaxTokens = advertisedDefault ?? legacyAutoCap;
  const previousMaxTokens = positive(previous?.maxTokens);
  // Automatically lift profiles stuck on the old 8192 fallback cap when the API
  // advertises a higher default/reserve, while preserving explicit user overrides.
  const effectiveMaxTokens = previousMaxTokens && !(advertisedDefault && previousMaxTokens === legacyAutoCap && advertisedDefault > previousMaxTokens)
    ? previousMaxTokens
    : defaultMaxTokens;
  const effortsMap = buildReasoningEffortsMap(m);
  return {...previous,id:m.id,name:displayModelName(m),
    contextWindow:m.context_length,maxTokens:Math.min(effectiveMaxTokens,m.top_provider.max_completion_tokens),input,
    // Always sync advertised reasoning levels from the API catalog; never invent
    // levels when the catalog omits supported_efforts.
    ...(previous ? {} : {reasoningEfforts:false}),
    ...(effortsMap ? {reasoningEfforts:effortsMap} : {}),
    ...(Array.isArray(m.supported_parameters) && (!m.supported_parameters.includes('reasoning_effort') || !effortsMap) ? {reasoningEfforts:false} : {}),
  };
}

export function mergeNativeModels(current, models) {
  const prevById = new Map((Array.isArray(current) ? current : []).map(m => [m.id, m]));
  const merged = [];
  for (const m of sortCatalogModels(models)) {
    const previous = prevById.get(m.id);
    const next = nativeModel(m, previous);
    if (next) merged.push(next);
    else if (previous) merged.push({...previous, name: m.id + ' · возможности неизвестны'});
  }
  return merged;
}

export function pickDefaultChatModel(models) {
  const eligible = sortCatalogModels(models).filter(m => m.availability?.state === 'available' && nativeModel(m));
  if (!eligible.length) return null;
  const explicitDefault = eligible.find(m => m.is_default === true || m.id === 'gmh-chat' || m.aliases?.includes('gmh-chat'));
  return explicitDefault ?? eligible[0];
}

export function pickAgentChatModel(models) {
  const eligible = sortCatalogModels(models).filter(m => m.availability?.state === 'available' && nativeModel(m));
  if (!eligible.length) return null;
  const alias = eligible.find(m => m.id === 'gmh-agent' || m.aliases?.includes('gmh-agent'));
  return alias ?? pickDefaultChatModel(eligible);
}

export function pickFastChatModel(models) {
  const eligible = sortCatalogModels(models).filter(m => m.availability?.state === 'available' && nativeModel(m));
  if (!eligible.length) return null;
  const alias = eligible.find(m => m.id === 'gmh-fast' || m.aliases?.includes('gmh-fast'));
  if (alias) return alias;
  const fast = eligible.find(m => m.site_badge === 'fast');
  return fast ?? pickDefaultChatModel(eligible);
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
