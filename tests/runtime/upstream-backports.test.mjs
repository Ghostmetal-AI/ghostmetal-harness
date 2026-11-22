import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {Session} from '@deepseek-ai/dsh-session';
import {createUserMessage,isQuotaExceededError,QUOTA_EXCEEDED_CODE} from '@deepseek-ai/dsh-llm';
import {RemoteError,remoteErrorOf} from '@deepseek-ai/dsh-typert-protocol';
import {AttachmentError} from '@deepseek-ai/dsh-attachment';
import {applyPatch,sha256} from '../../scripts/runtime/overlay.mjs';

// Execute actual pinned npm regions after the shipping overlay, not handwritten
// implementations. Only collaborators outside the region under test are stubs.
const root=new URL('../../',import.meta.url);
const manifest=JSON.parse(await fs.readFile(new URL('patches/runtime-overlay.json',root),'utf8'));
async function runtime(name,file){
  const pkg=manifest.packages.find(p=>p.name===name),entry=pkg.files.find(f=>f.path===file);
  const pristine=await fs.readFile(new URL(`node_modules/${name}/${file}`,root));
  const encoded=await fs.readFile(new URL(`patches/${entry.patch}`,root));
  assert.equal(sha256(pristine),entry.beforeSha256,'test must use exact upstream npm preimage');
  assert.equal(sha256(encoded),entry.patchSha256);
  const patched=applyPatch(pristine,JSON.parse(encoded));
  assert.equal(sha256(patched),entry.afterSha256);
  return {pristine:pristine.toString(),patched:patched.toString()};
}
function region(source,name){
  const marker=`//#region ${name}`,start=source.indexOf(marker),end=source.indexOf('//#endregion',start);
  assert(start>=0&&end>start,`missing compiled region ${name}`);return source.slice(start,end);
}
const controller=await runtime('@deepseek-ai/dsh-api-session-controller','lib/index.js');
const conversation=await runtime('@deepseek-ai/dsh-client-ui-conversation','lib/client.js');
const llm=await runtime('@deepseek-ai/dsh-llm-pi-ai','lib/index.js');
const loop=await runtime('@deepseek-ai/dsh-agent-loop','lib/index.js');
const errorBody=await runtime('@earendil-works/pi-ai','dist/utils/error-body.js');
const {formatTransportDiagnostic}=await import('data:text/javascript;base64,'+Buffer.from(errorBody.patched).toString('base64'));

function commandHarness({source=controller.patched,session=Session.create('synthetic'),admit,afterAccept,flush}={}){
  const events=[];let calls=0,prepared=0;
  const sandbox=vm.createContext({Symbol,createUserMessage,RemoteError,remoteErrorOf,AttachmentError,SessionLogOffset:x=>x});
  const Controller=vm.runInContext(region(source,'lib/types/commands.js')+'\nSessionCommandController;',sandbox);
  const staged=new Map([['upload',{type:'file',attachment:{attachmentId:'file-receipt',mediaType:'text/plain',bytes:4,name:'test.txt'}}]]);
  const agent={id:session.id,session,inbox:{nextTurn:[],nextStep:[]},model:{current:()=>undefined}};
  const accept=(target,message)=>{
    session.append('agent/inbox/spliced',{target,start:agent.inbox[target==='next-turn'?'nextTurn':'nextStep'].length,inserted:[message]});
    agent.inbox[target==='next-turn'?'nextTurn':'nextStep'].push(message);calls++;afterAccept?.();
  };
  agent.followup=message=>accept('next-turn',message);agent.steer=message=>accept('next-step',message);
  const ctx={
    sessions:{flush:async()=>{events.push('flush');await flush?.();}},agents:{get:()=>agent},
    fileUploads:{resolve:(_,id)=>staged.get(id),bindPrompt:()=>({commit(){events.push('commit');},[Symbol.dispose](){}})},
    attachments:{admitPromptContent:async content=>{prepared++;return admit?admit(content):content;}}
  };
  const host={resolveAgent:async()=>({agent}),serializeImageAdmission:(_,callback)=>callback()};
  const api=new Controller(ctx,host,'/synthetic');
  const send=(id='request',content=[{type:'text',text:'Keep this exact request'}],mode='queue')=>api.prompt({sessionId:session.id,requestId:id,content,mode},{kind:'user',rpcId:id});
  return {api,send,session,agent,events,staged,get calls(){return calls;},get prepared(){return prepared;}};
}

test('prompt receipt survives claim/removal, restart and expired upload receipt',async()=>{
  const h=commandHarness();await h.send('request',[{type:'file',receiptId:'upload'}]);
  const original=JSON.stringify(h.session.snapshotEvents());
  h.session.append('agent/inbox/spliced',{target:'next-turn',start:0,removedCount:1,inserted:[],outcome:'canceled'});
  h.agent.inbox.nextTurn=[];h.staged.clear();
  await h.send('request',[{type:'file',receiptId:'upload'}]);
  assert.equal(h.calls,1);assert.equal(h.prepared,1);
  const restored=Session.create('synthetic',h.session.snapshotEvents(),h.session.header,0);
  const restarted=commandHarness({session:restored});restarted.staged.clear();
  await restarted.send('request',[{type:'file',receiptId:'upload'}]);
  assert.equal(restarted.calls,0);assert.equal(restarted.prepared,0);
  assert.equal(JSON.stringify(restored.snapshotEvents().slice(0,JSON.parse(original).length)),original);
});

test('copied parent receipt never suppresses a new child request, even when copied message is reinserted',async()=>{
  {
    const parent=commandHarness();await parent.send();
    const inherited=parent.session.snapshotEvents();
    const child=Session.create('synthetic-child',inherited,{...parent.session.header,id:'synthetic-child',isSeeded:true},inherited.length);
    child.append('agent/inbox/spliced',{target:'next-step',start:0,inserted:[parent.agent.inbox.nextTurn[0]]});
    const h=commandHarness({session:child});await h.send();await h.send();
    assert.equal(h.calls,1);assert.notEqual(h.agent.inbox.nextTurn[0].id,parent.agent.inbox.nextTurn[0].id);
  }
  const parent=Session.create('parent');
  parent.append('user/message',createUserMessage({content:[{type:'text',text:'parent'}],source:{kind:'user',rpcId:'request'}}),{surfaceOp:'append'});
  for(const source of [controller.pristine,controller.patched]){
    const seed=parent.snapshotEvents(),child=Session.create('child',seed,{...parent.header,id:'child',isSeeded:true},seed.length);
    const h=commandHarness({source,session:child});await h.send();
    assert.equal(h.calls,1,'forked child must not be suppressed by inherited parent receipt');
  }
});

test('parallel admission of the same request accepts one unchanged content and one attachment',async()=>{
  const gate=Promise.withResolvers(),entered=Promise.withResolvers();let n=0;
  const h=commandHarness({admit:async content=>{if(++n===2)entered.resolve();await gate.promise;return content;}});
  const content=[{type:'text',text:'Do not shorten'}, {type:'file',receiptId:'upload'}];
  const one=h.send('same',content),two=h.send('same',content);await entered.promise;gate.resolve();
  await Promise.all([one,two]);assert.equal(h.calls,1);
  assert.equal(h.agent.inbox.nextTurn[0].content[0].text,'Do not shorten');
  assert.equal(h.agent.inbox.nextTurn[0].content[1].attachment.attachmentId,'file-receipt');
  assert.equal(h.session.snapshotEvents().filter(e=>e.type==='agent/inbox/spliced').length,1);
});

test('exception after insertion is acknowledged only after durable flush; a flush failure still rejects',async()=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const h=commandHarness({afterAccept:()=>{throw Error('after durable insertion');},flush:async()=>{entered.resolve();await release.promise;}});
  let settled=false;const send=h.send().finally(()=>{settled=true;});await entered.promise;
  assert.equal(settled,false);assert.equal(h.calls,1);release.resolve();assert.equal((await send).accepted,true);
  const failed=commandHarness({flush:()=>{throw Error('disk flush failed');}});
  await assert.rejects(failed.send(),/disk flush failed/);assert.equal(failed.calls,1);
  const baseline=commandHarness({source:controller.pristine,afterAccept:()=>{throw Error('after insertion');}});
  assert.equal((await baseline.send()).accepted,true);assert.equal(baseline.calls,1);assert.equal(baseline.events.includes('flush'),false,'baseline lacks GhostMetal durable flush');
});

test('failure before acceptance remains an error and does not create a receipt',async()=>{
  const h=commandHarness({admit:()=>{throw new AttachmentError('invalid attachment','INVALID');}});
  await assert.rejects(h.send());assert.equal(h.calls,0);assert.equal(h.session.snapshotEvents().length,0);
});

test('receipt cache reads only unseen events and starts fresh for another Session instance',async()=>{
  const session=Session.create('synthetic');const offsets=[],read=session.snapshotEvents.bind(session);
  session.snapshotEvents=(offset=0,...rest)=>{offsets.push(offset);return read(offset,...rest);};
  const h=commandHarness({session});await h.send('one');await h.send('one');await h.send('one');
  assert.deepEqual(offsets,[0]);
  const length=session.seq;await h.send('two');await h.send('two');
  assert.equal(offsets.at(-1),length);assert.equal(h.calls,2);
});

function interruptedRecovery(){
  const start=loop.patched.indexOf('function uncommittedTurnInputs('),end=loop.patched.indexOf('\n}',loop.patched.indexOf('function preserveInterruptedInputs(',start));
  assert(start>=0&&end>start);
  return vm.runInNewContext(loop.patched.slice(start,end+2)+'\n({uncommittedTurnInputs,preserveInterruptedInputs});');
}
function forkedSession(parent){
  const seed=parent.snapshotEvents();return Session.create('child',seed,{...parent.header,id:'child',isSeeded:true},seed.length);
}
function claim(session,message,{insert=true}={}){
  session.append('turn/start',{turn:1});
  if(insert)session.append('agent/inbox/spliced',{target:'next-turn',start:0,inserted:[message]});
  session.append('agent/inbox/spliced',{target:'next-turn',start:0,removedCount:1,inserted:[]});
}
test('interrupted recovery preserves accepted child input when its rpcId occurred only in inherited history',()=>{
  const parent=Session.create('parent'),source={kind:'user',rpcId:'same-in-parent-and-child'};
  parent.append('user/message',createUserMessage({content:[{type:'text',text:'parent'}],source}),{surfaceOp:'append'});
  const child=forkedSession(parent),input=createUserMessage({content:[{type:'text',text:'child'}, {type:'image',attachment:{attachmentId:'synthetic-image',mediaType:'image/png',bytes:9,width:1,height:1}}],source});
  claim(child,input);const original=JSON.stringify(child.snapshotEvents()),recovery=interruptedRecovery();
  assert.equal(recovery.uncommittedTurnInputs(child.snapshotEvents(),child.inheritedEventCount)[0].id,input.id);
  recovery.preserveInterruptedInputs(child);
  assert.equal(JSON.stringify(child.snapshotEvents().slice(0,JSON.parse(original).length)),original);
  assert.equal(JSON.stringify(child.snapshotEvents().at(-1).data),JSON.stringify(input));
  const count=child.seq;recovery.preserveInterruptedInputs(child);assert.equal(child.seq,count,'own committed input must not be recovered twice');
  assert(loop.patched.includes('uncommittedTurnInputs(persisted, handle.inheritedEventCount).map'),'cold persistence recovery must use its durable inherited boundary');
});
test('interrupted recovery keeps inherited pending inbox state and ordinary nonfork behavior',()=>{
  const parent=Session.create('parent'),input=createUserMessage({content:[{type:'text',text:'pending'}],source:{kind:'user',rpcId:'pending'}});
  parent.append('agent/inbox/spliced',{target:'next-turn',start:0,inserted:[input]});
  const child=forkedSession(parent);claim(child,input,{insert:false});const recovery=interruptedRecovery();
  assert.equal(recovery.uncommittedTurnInputs(child.snapshotEvents(),child.inheritedEventCount)[0].id,input.id,'do not discard inherited inbox reconstruction');
  const ordinary=Session.create('ordinary');claim(ordinary,input);
  assert.equal(recovery.uncommittedTurnInputs(ordinary.snapshotEvents())[0].id,input.id);
  ordinary.append('user/message',input,{surfaceOp:'append'});
  assert.equal(recovery.uncommittedTurnInputs(ordinary.snapshotEvents()).length,0);
});

function classifier(source){
  const prefix='const LEADING_HTTP_STATUS = /^[45]\\d\\d\\b/;\n';
  const fn=source.match(/function classifyPiAiError\(message(?:, diagnostic)?\) \{[\s\S]*?\n\}/)?.[0];assert(fn);
  return vm.runInNewContext(prefix+fn+'\nclassifyPiAiError;',{isQuotaExceededError,QUOTA_EXCEEDED_CODE,formatTransportDiagnostic});
}
test('numeric HTTP classification reads the gateway status, not status-like numbers in its body',()=>{
  const base=classifier(llm.pristine),fixed=classifier(llm.patched);
  const cases=[['500 {"error":{"upstream":{"status":401}}}','SERVER'],['502 {"message":"upstream status 400"}','SERVER'],['404 {"message":"upstream status 403"}','PI_AI_ERROR']];
  for(const [message,expected] of cases){assert.equal(base(message),expected);assert.equal(fixed(message),expected);}
  for(const [message,code] of [['401 invalid key','AUTH'],['429 slow down','RATE_LIMIT'],['413 too large','INVALID_REQUEST'],['400 bad request','INVALID_REQUEST'],['request timed out','TIMEOUT'],['stream ended before terminal','TRANSPORT']])assert.equal(fixed(message),code);
  assert.equal(fixed('Connection closed',{version:1,frames:[{via:'cause',depth:1,code:'ECONNRESET'}]}),'TRANSPORT');
});

function conversationHarness(source,{rebuildFailure=false}={}){
  const store={
    notifySubscribers:listeners=>{for(const listener of listeners)listener();},
    createSnapshotStore:initial=>{let value=initial;const listeners=new Set();return {getSnapshot:()=>value,set:next=>{value=next;for(const listener of listeners)listener();},subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);}};}
  };
  const sandbox=vm.createContext({_deepseek_ai_dsh_client_store:store});
  const start=source.indexOf('function conversationContextKey('),end=source.indexOf('var UiConversation=',start);
  assert(start>=0&&end>start,'missing compiled conversation assembler block');
  const exposed=vm.runInContext(source.slice(start,end)+'\n({ConversationNodeAssembler,BoundConversation});',sandbox);
  let starts=0;
  const definition={kind:'toggle',target:'test',match:event=>event.type==='command/run'?{id:event.data.commandId,role:'start'}:event.type==='toggle/hide'?{id:'one',role:'update'}:null,
    start:()=>{if(rebuildFailure&&++starts===2)throw Error('replay start failed');return true;},update:()=>false,
    buildViewNode:context=>context.state?{key:context.key,kind:'toggle',id:context.id,target:'test',data:null}:null};
  const view={target:'test',create:()=>{let ids=[];return {empty:ids,replace:({nodes})=>(ids=nodes.map(n=>n.id)),apply:({upserts})=>(ids=[...new Set([...ids,...upserts.map(n=>n.id)])])};}};
  const assembler=new exposed.ConversationNodeAssembler({entries:()=>[definition],fallbackEntry:()=>undefined},{entries:()=>[view]});
  const feed={getSnapshot:()=>({revision:0,entries:[],hasMore:false}),subscribe:()=>()=>{}};
  const binding=new exposed.BoundConversation(feed,assembler);binding.activate('test');
  let revision=0;const append=(seq,type,data)=>binding.accept({revision:++revision,hasMore:false,change:{kind:'append',entries:[{type:'event',event:{seq,time:seq,type,data}}]}});
  return {assembler,binding,append,ids:()=>Array.from(assembler.get('test'))};
}

test('actual conversation assembler publishes rebuilt view after failure and continues displaying later events',()=>{
  for(const source of [conversation.pristine,conversation.patched]){
    const h=conversationHarness(source),published=[];h.binding.snapshot.subscribe(()=>published.push(h.ids()));
    h.append(1,'command/run',{commandId:'one',name:'x'});assert.deepEqual(h.ids(),['one']);
    assert.throws(()=>h.append(2,'toggle/hide',{}),{name:'ConversationUpdateError',rebuilt:true});
    assert.deepEqual(h.ids(),[]);h.append(3,'command/run',{commandId:'two',name:'x'});assert.deepEqual(h.ids(),['two']);assert.deepEqual(published,[['one'],[],['two']]);
    h.binding.dispose();
  }
});

test('failed conversation recovery retains both failures, publishes nothing partial and retries the full window',()=>{
  const h=conversationHarness(conversation.patched,{rebuildFailure:true}),published=[];
  h.binding.snapshot.subscribe(()=>published.push(h.ids()));h.append(1,'command/run',{commandId:'one',name:'x'});
  assert.throws(()=>h.append(2,'toggle/hide',{}),error=>error.name==='ConversationUpdateError'&&!error.rebuilt&&error.cause.errors.length===2&&error.cause.errors[1].message==='replay start failed');
  assert.deepEqual(published,[['one']]);assert.deepEqual(h.ids(),['one']);h.binding.flush();assert.deepEqual(h.ids(),[]);assert.deepEqual(published,[['one'],[]]);h.binding.dispose();
});
