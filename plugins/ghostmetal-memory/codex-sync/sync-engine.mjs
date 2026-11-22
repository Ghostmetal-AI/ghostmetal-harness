import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {initializeSourceState,readIncremental} from './source-reader.mjs';
import {TARGET_PROJECT,eligibleSpans,hasRelevantUserEvidence,isRelevantScientificTurn,extractSyncMemories} from './classifier.mjs';
import {extractArtifactRecords} from './artifact-records.mjs';

const OTHER=/\b(?:vllm|cuda|gpu|rtx|cmp\s*170|xeon|трейдинг|криптовалют|биткоин|bitcoin|trading|forex)\b/iu;
export async function atomicJson(file,value){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temporary=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(temporary,JSON.stringify(value,null,2),{encoding:'utf8',mode:0o600});
  await fs.rename(temporary,file);
}
async function load(file){return JSON.parse(await fs.readFile(file,'utf8'));}
export async function acquireLock(file){
  await fs.mkdir(path.dirname(file),{recursive:true});
  for(let attempt=0;attempt<2;attempt++){
    try{
      const handle=await fs.open(file,'wx');await handle.writeFile(JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));
      return async()=>{await handle.close();await fs.unlink(file).catch(()=>{});};
    }catch(error){
      if(error.code!=='EEXIST')throw error;
      let old;try{old=await load(file);}catch{return null;}
      let alive=true;try{process.kill(old.pid,0);}catch(e){alive=e.code!=='ESRCH';}
      if(alive)return null;
      await fs.unlink(file).catch(()=>{});
    }
  }
  return null;
}
export async function initializeSync({config,statePath,now=new Date().toISOString()}){
  try{return {initialized:false,state:await load(statePath)};}catch(error){if(error.code!=='ENOENT')throw error;}
  const reader=await initializeSourceState({roots:config.sourceRoots,now});
  const state={version:1,initializedAt:now,reader,pending:[],contexts:{},turns:{},stats:{scanned:0,saved:0,skipped:0},lastRun:null};
  await atomicJson(statePath,state);return {initialized:true,state};
}
function recentRecords(store,text,project){
  return [...new Map([...store.search({query:text.slice(0,2000),project,limit:24}),...store.list({project,scope:'project',limit:30})].map(x=>[x.id,x])).values()].slice(0,40);
}
/** No transcript mutation. Persist pending inputs before advancing checkpoints. */
export async function runSync({config,statePath,store,complete,now=new Date().toISOString(),read=readIncremental,extract=extractSyncMemories,artifactExtract=extractArtifactRecords,maxJobs=12}){
  if(config.project!==TARGET_PROJECT)throw new Error('unauthorized-sync-destination');
  const state=await load(statePath);
  if(state.version!==1)throw new Error('unsupported-sync-state');
  const summary={startedAt:now,scanned:0,queued:0,skipped:0,saved:0,modelCalls:0,failed:0,pending:0,sourceWarnings:0};
  const delta=await read({roots:config.sourceRoots,state:state.reader,collectAssistantFinal:true,maxBytesPerFile:4*1024*1024,maxTotalBytes:24*1024*1024});
  const events=[...delta.messages,...(delta.assistantMessages??[])].sort((a,b)=>String(a.timestamp).localeCompare(String(b.timestamp))||a.byteStart-b.byteStart);
  const queued=new Set(state.pending.map(x=>x.id));
  for(const event of events){
    const id=`codex-sync:${event.id}`;
    if(store.isProcessed(id)||queued.has(id))continue;
    const turnKey=`${event.threadId}:${event.turnId??'unknown'}`;
    if(event.kind==='assistant.final'){
      if(!state.turns[turnKey])continue;
      const result=await artifactExtract({assistantMessages:[{role:'assistant',phase:'final',text:event.text}],allowedScientificTurn:true,allowedRoots:config.artifactRoots,project:config.project,source:{sessionId:event.threadId,eventId:event.id}});
      if(result.records.length){state.pending.push({id,phase:'ready',records:result.records,attempts:0,queuedAt:now});queued.add(id);summary.queued++;}
      continue;
    }
    summary.scanned++;
    const text=eligibleSpans(event.text).join('\n').slice(0,12000);
    const prior=state.contexts[event.threadId]??[];
    const topic=!OTHER.test(text)&&isRelevantScientificTurn({userMessages:[{role:'user',text}],context:prior.join('\n')});
    state.turns[turnKey]=topic;
    if(OTHER.test(text))delete state.contexts[event.threadId];
    if(topic&&text){state.contexts[event.threadId]=[...prior,text.slice(0,1200)].slice(-3);}
    const context=prior.join('\n');
    if(!text||!topic||!hasRelevantUserEvidence({userMessages:[{role:'user',text}],context})){summary.skipped++;continue;}
    state.pending.push({id,phase:'new',text,context,source:{sessionId:event.threadId,eventId:event.id},attempts:0,queuedAt:now});
    queued.add(id);summary.queued++;
  }
  state.reader=delta.nextState;
  state.contexts=Object.fromEntries(Object.entries(state.contexts).slice(-300));
  state.turns=Object.fromEntries(Object.entries(state.turns).slice(-600));
  summary.sourceWarnings=delta.warnings?.length??0;
  // This atomic write makes even API/network failures retryable without losing new events.
  await atomicJson(statePath,state);
  let jobs=0;
  for(const item of [...state.pending]){
    if(jobs>=maxJobs)break;
    if(item.nextAttemptAt&&Date.parse(item.nextAttemptAt)>Date.parse(now))continue;
    if(store.isProcessed(item.id)){state.pending=state.pending.filter(x=>x.id!==item.id);continue;}
    jobs++;
    try{
      if(item.phase==='new'){
        const existing=recentRecords(store,item.text,config.project);
        const result=await extract({userMessages:[{role:'user',text:item.text}],context:item.context,existing,project:config.project,source:item.source,complete:async args=>{summary.modelCalls++;return complete(args);}});
        item.records=result.records;
        item.phase='ready';
        delete item.text;delete item.context;
        await atomicJson(statePath,state);
      }
      for(const record of item.records){
        if(record.project!==config.project||record.scope!=='project')throw new Error('unauthorized-record-scope');
        store.put(record);summary.saved++;
      }
      store.markProcessed(item.id,'processed');
      state.pending=state.pending.filter(x=>x.id!==item.id);
      await atomicJson(statePath,state);
    }catch{
      item.attempts++;item.lastFailure='sync-operation-failed';
      item.nextAttemptAt=new Date(Date.parse(now)+Math.min(6*3600000,15*60000*2**Math.min(5,item.attempts-1))).toISOString();
      summary.failed++;await atomicJson(statePath,state);
    }
  }
  summary.pending=state.pending.length;summary.finishedAt=new Date().toISOString();
  state.stats.scanned+=summary.scanned;state.stats.saved+=summary.saved;state.stats.skipped+=summary.skipped;
  state.lastRun=summary;
  await atomicJson(statePath,state);
  return summary;
}
