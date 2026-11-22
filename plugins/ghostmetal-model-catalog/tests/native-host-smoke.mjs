// Runs the actual pinned Host/Loader/SettingsForms against an isolated synthetic
// profile, a loopback catalog fixture, and no model calls or user credentials.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {createProfile,isolatedEnvironment,verifyCandidate} from '../../../scripts/runtime/profile.mjs';
import {requestLocalJson} from '../../../scripts/runtime/local-rpc.mjs';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const digest=value=>createHash('sha256').update(value).digest('hex');
async function freePort(){const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
async function stop(child){if(!child||child.exitCode!==null||child.signalCode!==null)return;const ended=new Promise(r=>child.once('close',r));child.kill('SIGTERM');
  await Promise.race([ended,new Promise(r=>setTimeout(r,3000).unref())]);if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await ended;}}

export async function verifyNativeCatalogHost(runtimeRoot){
  const installRoot=path.resolve(runtimeRoot);await verifyCandidate(installRoot);
  const require=createRequire(path.join(installRoot,'package.json')),yaml=require('yaml');
  const run=path.join(ROOT,'.build','catalog-native-'+randomUUID()),home=path.join(run,'home');await fs.mkdir(run,{recursive:true});
  const port=await freePort(),authority='127.0.0.1:'+port;
  let hits=0,child;const logs=[];
  const metadata={data:[
    {id:'fixture-chat-existing',architecture:{input_modalities:['text','image'],output_modalities:['text']},context_length:128000,top_provider:{max_completion_tokens:65536},availability:{state:'available'}},
    {id:'fixture-chat-new',architecture:{input_modalities:['text'],output_modalities:['text']},context_length:64000,top_provider:{max_completion_tokens:16000},availability:{state:'available'}},
  ]};
  const fixture=http.createServer((request,response)=>{hits++;if(request.method!=='GET'||request.url!=='/models'||request.headers.authorization){response.writeHead(400);response.end();return;}
    response.setHeader('Content-Type','application/json');response.end(JSON.stringify(metadata));});
  await new Promise(r=>fixture.listen(0,'127.0.0.1',r));
  const probe=path.join(run,'probe.mjs'),preload=path.join(run,'preload.mjs');
  const protocolUrl=pathToFileURL(require.resolve('@deepseek-ai/dsh-typert-protocol')).href;
  await fs.writeFile(probe,`import {TypertRemoteService,Remote} from ${JSON.stringify(protocolUrl)};
export const inject=['typert','settings','llm']; const initializers=[];let prepared;
class Probe extends TypertRemoteService{
 constructor(ctx){super(ctx,'gmCatalogProbe');for(const f of initializers)f.call(this);this.ctx=ctx;}
 async prepare(){prepared=await this.ctx.llm.prepareCall({provider:'ghostmetal',model:'fixture-chat-existing'});return{context:prepared.context.contextWindow,maxTokens:prepared.config.maxTokens};}
 async status(){const desc=this.ctx.settings.describe({redactSecrets:true}).find(x=>x.ns==='llm-pi-ai');const current=await this.ctx.llm.prepareCall({provider:'ghostmetal',model:'fixture-chat-existing'});
 return{writable:this.ctx.settings.writable,models:desc?.value?.providers?.ghostmetal?.models,nativeModels:(await this.ctx.llm.listModels('ghostmetal')).map(m=>m.id),current:{context:current.context.contextWindow,maxTokens:current.config.maxTokens},prepared:prepared?{context:prepared.context.contextWindow,maxTokens:prepared.config.maxTokens}:null};}
}
for(const method of ['prepare','status'])Remote(Probe.prototype[method],{kind:'method',name:method,static:false,private:false,addInitializer:f=>initializers.push(f)});
export function apply(ctx){new Probe(ctx);}
`,{flag:'wx'});
  await fs.writeFile(preload,`const original=globalThis.fetch;globalThis.fetch=(url,options)=>{
if(String(url)==='https://api.ghostmetal.io/v1/models')return original(process.env.GM_NATIVE_CATALOG_FIXTURE,{...options,headers:{Accept:'application/json'}});
throw Error('NATIVE_FIXTURE_BLOCKED_EXTERNAL_FETCH');};`,{flag:'wx'});
  const initialProvider={api:'openai-completions',baseURL:'https://api.ghostmetal.io/v1',apiKeyEnv:'GHOSTMETAL_API_KEY',models:[
    {id:'fixture-chat-existing',contextWindow:32000,maxTokens:32768,input:['text'],reasoningEfforts:false},
    {id:'fixture-manual-historical',contextWindow:32000,maxTokens:4096,input:['text'],reasoningEfforts:false},
  ]};
  await createProfile({home,profile:'catalog',bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app'],entries:[
    {id:'webserver',config:{host:'127.0.0.1',port}},{id:'web-runtime',config:{openBrowser:false}},
    {id:'otel',disabled:true},{id:'session-telemetry-otel',disabled:true},{id:'session-title-llm',disabled:true},
    {id:'llm-pi-ai',config:{providers:{ghostmetal:initialProvider}}},
    {insert:[{id:'gm-model-catalog',name:path.join(installRoot,'plugins/ghostmetal-model-catalog/index.mjs').replaceAll('\\','/'),config:{startup:false,stateDir:path.join(home,'model-catalog')}},
      {id:'gm-catalog-probe',name:probe.replaceAll('\\','/')} ]},
  ]});
  // The native selector hides unconfigured providers. A synthetic in-memory
  // credential proves registration without reading or persisting a user's key.
  const env={...await isolatedEnvironment(home,installRoot),GHOSTMETAL_API_KEY:'gm1_SYNTHETIC_NOT_A_REAL_KEY',GM_NATIVE_CATALOG_FIXTURE:`http://127.0.0.1:${fixture.address().port}/models`};
  const launch=()=>{const processChild=spawn(process.execPath,['--import',pathToFileURL(preload).href,path.join(installRoot,'node_modules/@deepseek-ai/dsh/lib/bin.js'),'--profile','catalog','--no-open'],
    {cwd:run,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let bytes=0;for(const stream of [processChild.stdout,processChild.stderr])stream.on('data',chunk=>{bytes+=chunk.length;if(bytes<2*1024*1024)logs.push(chunk);});return processChild;};
  const rpc=async method=>{const record=yaml.parse(await fs.readFile(path.join(home,'.credentials.yaml'),'utf8')).records?.['client-connection/browser-session'];
    if(record?.kind!=='grant'||record.payload?.version!==1)throw Error('LOCAL_SESSION_GRANT_NOT_READY');
    const now=Date.now(),body=Buffer.from(JSON.stringify({version:1,authority,issuedAt:now-5000,expiresAt:now+55000})).toString('base64url');
    const signature=createHmac('sha256',Buffer.from(record.payload.secret,'base64url')).update(body).digest('base64url');
    const cookieName='dsh-auth-'+createHash('sha256').update(authority).digest('base64url');
    const value=await requestLocalJson('http://'+authority+'/api/'+method,{headers:{Cookie:cookieName+'=v1.'+body+'.'+signature},deadlineMs:10000,
      json:{type:'client-request',rpcId:randomUUID(),method,payload:{args:{}}}});
    if(!value.result?.ok)throw Error('RPC_FAILED_'+(value.result?.error?.code??'UNKNOWN'));return value.result.value;
  };
  async function ready(){const deadline=Date.now()+45000;let last;
    while(Date.now()<deadline){if(child.exitCode!==null)throw Error('NATIVE_HOST_EXITED');try{return await rpc('gmCatalogProbe/status');}catch(error){last=error;await new Promise(r=>setTimeout(r,150));}}
    throw Error('NATIVE_HOST_NOT_READY_'+last?.message);}
  try{
    child=launch();const initial=await ready();assert.equal(initial.writable,true);assert.equal(initial.current.context,32000);
    assert.deepEqual(await rpc('gmCatalogProbe/prepare'),{context:32000,maxTokens:32768});
    const refresh=await rpc('gmModelCatalog/refresh');assert.equal(refresh.integration,'applied');assert.equal(hits,1);
    const updated=await rpc('gmCatalogProbe/status');assert.deepEqual(updated.nativeModels,['fixture-chat-existing','fixture-manual-historical','fixture-chat-new']);
    assert.deepEqual(updated.current,{context:128000,maxTokens:32768});assert.deepEqual(updated.prepared,{context:32000,maxTokens:32768});
    assert.equal(updated.models.find(x=>x.id==='fixture-chat-new').maxTokens,6400);
    assert.match(updated.models.find(x=>x.id==='fixture-manual-historical').name,/недоступна/);
    const patchFile=path.join(home,'profiles/catalog/cordis.patch.yml'),cacheFile=path.join(home,'model-catalog/catalog.json');
    const patchBefore=digest(await fs.readFile(patchFile)),cacheBefore=digest(await fs.readFile(cacheFile));
    await stop(child);child=launch();const restarted=await ready();assert.deepEqual(restarted.current,updated.current);
    assert.deepEqual(restarted.models,updated.models);assert.equal(hits,1,'restart uses durable cache without a network refresh when startup is false');
    assert.equal(digest(await fs.readFile(patchFile)),patchBefore);assert.equal(digest(await fs.readFile(cacheFile)),cacheBefore);
    const result={status:'NATIVE_CATALOG_HOST_PASSED',nativeSettingsPersistence:true,nativeSelectorUpdated:true,preparedCallPreserved:true,
      requestDefaultPreserved:true,offlineRestart:true,catalogGetRequests:hits,paidRequests:0,historyAccess:false,sourceSha256:{}};
    for(const name of ['index.mjs','catalog.mjs'])result.sourceSha256[name]=digest(await fs.readFile(path.join(installRoot,'plugins/ghostmetal-model-catalog',name)));
    await fs.writeFile(path.join(run,'receipt.json'),JSON.stringify(result,null,2));return{...result,evidenceDirectory:run};
  }catch(error){await fs.writeFile(path.join(run,'failure.json'),JSON.stringify({status:'FAILED',error:error.message}));
    // Logs belong only to this synthetic profile. Keep them local for diagnosis.
    await fs.writeFile(path.join(run,'host.log'),Buffer.concat(logs));throw error;
  }finally{await stop(child);await new Promise(r=>fixture.close(r));}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyNativeCatalogHost(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
