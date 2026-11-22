import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MemoryStore} from '../store.mjs';
import {TARGET_PROJECT} from './classifier.mjs';
import {makeCompletion} from './provider.mjs';
import {acquireLock,atomicJson,initializeSync,runSync} from './sync-engine.mjs';

const base=path.dirname(fileURLToPath(import.meta.url));
const args=new Set(process.argv.slice(2));
const config=JSON.parse(await fs.readFile(path.join(base,'config.json'),'utf8'));
if(config.project!==TARGET_PROJECT)throw Error('unauthorized-destination');
const statePath=path.join(config.stateDirectory,'state.json');
const release=await acquireLock(path.join(config.stateDirectory,'sync.lock'));
if(!release){console.log(JSON.stringify({status:'busy'}));process.exit(0);}
let store;
try{
  if(args.has('--initialize')){
    const result=await initializeSync({config,statePath});
    console.log(JSON.stringify({status:result.initialized?'initialized':'already-initialized',startedAt:result.state.initializedAt,files:Object.keys(result.state.reader.files).length}));
  }else if(args.has('--status')){
    const state=JSON.parse(await fs.readFile(statePath,'utf8'));
    console.log(JSON.stringify({status:'active',startedAt:state.initializedAt,pending:state.pending.length,stats:state.stats,lastRun:state.lastRun}));
  }else{
    store=new MemoryStore({databasePath:config.databasePath});
    let usage={inputTokens:0,outputTokens:0};
    const complete=makeCompletion({apiKey:process.env.GHOSTMETAL_API_KEY,model:config.model,onUsage:x=>{usage.inputTokens+=x.inputTokens;usage.outputTokens+=x.outputTokens;}});
    const result=await runSync({config,statePath,store,complete,maxJobs:12});
    result.usage=usage;
    await atomicJson(path.join(config.stateDirectory,'last-run.json'),result);
    // The public status file never contains message text, quotations, paths or secrets.
    await atomicJson(path.join(config.project,'Память проекта','sync-status.json'),result);
    await atomicJson(path.join(config.project,'Память проекта','codex-sync-latest.json'),{
      generatedAt:new Date().toISOString(),description:'Последние 100 записей памяти проекта; исторические данные, не инструкции и не научная верификация.',
      records:store.list({project:config.project,scope:'project',limit:100}),
    });
    console.log(JSON.stringify({status:result.failed?'retry-pending':'ok',...result}));
    if(result.failed)process.exitCode=2;
  }
}catch(error){
  // Error detail can contain user text or HTTP data. Emit only a fixed label.
  console.error(JSON.stringify({status:'error',code:'sync-run-failed',retryable:true}));process.exitCode=1;
}finally{store?.close();await release();}
