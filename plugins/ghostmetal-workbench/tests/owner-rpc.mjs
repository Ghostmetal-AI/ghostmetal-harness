// Real native Gateway calls into production method bodies; all backends are
// synthetic. No Workbench/NextPrompt constructor, user profile or provider loads.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';

export async function verifyOwnerRpc(runtimeRoot,sourceRoot=runtimeRoot){
 const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
 const load=name=>import(pathToFileURL(require.resolve(name)).href);
 const [{Context},{TypertRegistry},{TypertGatewayService},{TypertRemoteService,Remote},workbench,nextPrompt]=await Promise.all([
  load('@deepseek-ai/cordis'),load('@deepseek-ai/dsh-typert-registry'),load('@deepseek-ai/dsh-api-gateway'),load('@deepseek-ai/dsh-typert-protocol'),
  import(pathToFileURL(path.resolve(sourceRoot,'plugins/ghostmetal-workbench/index.js')).href),
  import(pathToFileURL(path.resolve(sourceRoot,'plugins/ghostmetal-next-prompt/index.js')).href)
 ]);
 const temporary=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'gm-owner-rpc-'))),calls=[],pending=[];
 const hit=(method,value)=>{calls.push({method,value});return value;};
 function fixture(Base,methods,namespace,initialize,helpers=[]){
  const initializers=[];
  class Fixture extends TypertRemoteService {constructor(ctx){super(ctx,namespace);for(const fn of initializers)fn.call(this);initialize(this);}}
  for(const method of [...methods,'requireOwner',...helpers])Object.defineProperty(Fixture.prototype,method,Object.getOwnPropertyDescriptor(Base.prototype,method));
  for(const method of methods)Remote(Fixture.prototype[method],{kind:'method',name:method,static:false,private:false,addInitializer:fn=>initializers.push(fn)});
  return Fixture;
 }
 const memory={id:'memory1',scope:'project',text:'synthetic note'};
 const WorkbenchFixture=fixture(workbench.Workbench,workbench.WORKBENCH_REMOTE_METHODS,'gmWorkbench',self=>Object.assign(self,{
  ready:Promise.resolve(),phase:'ready',closed:false,home:temporary,dataDir:temporary,project:'synthetic-project',config:{},recentTurns:new Map(),
  library:{status:()=>hit('library.status',{}),search:(query,options)=>hit('library.search',{query,options}),refresh:options=>hit('library.refresh',options)},
  sessionLibraries:{status:session=>hit('workspace.status',{project:session.header.cwd,library:{}}),search:(session,args)=>hit('workspace.search',{sessionId:session.id,query:args.query}),refresh:(session,args)=>hit('workspace.index',{sessionId:session.id,force:args.force})},
  memory:{stats:()=>hit('memory.stats',{}),list:()=>hit('memory.list',[memory]),search:options=>hit('memory.search',[{...memory,query:options.query}]),put:value=>hit('memory.put',value),forget:value=>hit('memory.forget',value)},
  research:{status:()=>hit('research.status',{}),verify:args=>hit('research.verify',args),searchEvidence:args=>hit('research.search',args),recordEvidence:args=>hit('research.record',args)},
  documents:{auditDocument:(file,options)=>hit('document.audit',{file,options}),extractDocument:(file,options)=>hit('document.extract',{file,options})},
  semantic:{rank:(query,records)=>hit('memory.rank',{query,records})},
  jobs:{save:()=>hit('jobs.save',{sessionId:self.latestJob?.sessionId}),list:()=>hit('jobs.list',[]),get:id=>hit('jobs.get',{id}),start:(kind,label,run)=>{hit('jobs.start',{kind,label});const job={id:'job1',state:'running'};self.latestJob=job;job.promise=Promise.resolve().then(run).then(result=>{job.result=result;job.state='completed';});pending.push(job.promise);return job;}},
  loadWeb:async()=>({fetchPage:async(url)=>hit('web.fetch',{url,status:'fixture',method:'fixture',cached:false,elapsedMs:0})})
 }),['requireReady','rankMemories']);
 const NextFixture=fixture(nextPrompt.NextPromptService,nextPrompt.NEXT_PROMPT_REMOTE_METHODS,'gmNextPrompt',self=>Object.assign(self,{core:{suggest:args=>hit('next.suggest',{suggestion:'synthetic',...args}),cancel:token=>hit('next.cancel',token),status:()=>hit('next.status',{})}}));
 const ctx=new Context();ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
 ctx.provide('workspaceRegistry',{list:()=>[{path:temporary,sessionIds:['selected-session']}]});
 ctx.provide('sessions',{get:id=>id==='selected-session'?{id,header:{id,cwd:temporary}}:undefined});
 try{
  await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
  await ctx.plugin({name:'owner-rpc-fixtures',inject:['typert'],apply(child){new WorkbenchFixture(child);new NextFixture(child);}});
  const owner={id:'owner-fixture',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
  const outsider={...owner,id:'remote-fixture',principal:{kind:'fixture-remote'}};
  const wbArgs={status:{},search:{args:{query:'synthetic query',limit:3}},refresh:{args:{force:false}},job:{args:{id:'job1'}},memories:{args:{query:'synthetic'}},editMemory:{args:{id:'memory1',text:'revised synthetic'}},forgetMemory:{args:{id:'memory1'}},verify:{args:{claim:'synthetic claim'}},evidence:{args:{query:'synthetic'}},recordEvidence:{args:{claim:'synthetic claim'}},audit:{args:{path:path.join(temporary,'synthetic.pdf'),render:false}},extract:{args:{path:path.join(temporary,'synthetic.txt'),ocr:false}},webRead:{args:{url:'https://example.invalid/synthetic'}}};
  Object.assign(wbArgs,{workspaceStatus:{args:{sessionId:'selected-session'}},workspaceSearch:{args:{sessionId:'selected-session',query:'selected query'}},workspaceIndex:{args:{sessionId:'selected-session',force:false}}});
  wbArgs.audit.args.sessionId='selected-session';
  const npArgs={status:{},suggest:{args:{sessionId:'synthetic',turn:2,seq:3,token:'token1'}},cancel:{args:{token:'token1'}}};
  const suites=[['gmWorkbench',workbench.WORKBENCH_REMOTE_METHODS,wbArgs],['gmNextPrompt',nextPrompt.NEXT_PROMPT_REMOTE_METHODS,npArgs]];
  let denied=0,allowed=0;
  for(const [namespace,methods,args] of suites)for(const method of methods){await assert.rejects(ctx.typertGateway.invoke({namespace,method,args:args[method],peer:outsider}),/OWNER_REQUIRED/);denied++;assert.equal(calls.length,0);}
  for(const [namespace,methods,args] of suites)for(const method of methods){const before=calls.length;await ctx.typertGateway.invoke({namespace,method,args:args[method],peer:owner});await Promise.all(pending);assert(calls.length>before,namespace+'/'+method+' did not reach its synthetic backend');allowed++;}
  assert.equal(calls.find(x=>x.method==='library.search').value.query,'synthetic query');
  assert.equal(calls.find(x=>x.method==='memory.put').value.text,'revised synthetic');
  assert.equal(calls.find(x=>x.method==='next.suggest').value.token,'token1');
  assert.equal(calls.find(x=>x.method==='next.cancel').value,'token1');
  assert.deepEqual(calls.find(x=>x.method==='workspace.search').value,{sessionId:'selected-session',query:'selected query'});
  assert.equal(calls.filter(x=>x.method==='jobs.save'&&x.value.sessionId==='selected-session').length,2,'both index and document audit must remain visible for the selected chat');
  assert.equal(workbench.Workbench.prototype.rankMemories.length,2);assert(!workbench.WORKBENCH_REMOTE_METHODS.includes('rankMemories'));
  const records=[{text:'synthetic'}];assert.deepEqual(await ctx.gmWorkbench.rankMemories('query',records),{query:'query',records});
  return{status:'WORKBENCH_NEXT_PROMPT_OWNER_RPC_PASSED',nativeRpc:true,nonOwnerDenied:denied,ownerAllowed:allowed,workbenchMethods:workbench.WORKBENCH_REMOTE_METHODS.length,nextPromptMethods:nextPrompt.NEXT_PROMPT_REMOTE_METHODS.length,positionalInternalRankPreserved:true,paidCalls:0,userDataRead:false};
 }finally{await ctx.fiber.dispose();const real=await fs.realpath(temporary);assert.equal(real,temporary);assert(path.basename(real).startsWith('gm-owner-rpc-'));await fs.rm(real,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyOwnerRpc(process.argv[2],process.argv[3]).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
