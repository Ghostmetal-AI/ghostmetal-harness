import test from 'node:test';
import assert from 'node:assert/strict';
import {Session} from '@deepseek-ai/dsh-session';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {Context} from '@deepseek-ai/cordis';
import {z} from 'zod';
import {imageHistoryDefinition,imageFromDerivedMessages} from './image-history.js';
const image=id=>({type:'image',attachment:{attachmentId:id,mediaType:'image/png',bytes:100,width:1,height:1,name:id+'.png'}});
const user=(session,id,content)=>session.append('user/message',{id,role:'user',source:{kind:'user'},content},{surfaceOp:'append'});
function tool(session,name,id,ref,error=false) {
  const call=session.append('tool/call',{turn:0,step:0,name,callId:id,arguments:{}});
  session.append('tool/result',{turn:0,step:0,message:{id:'result-'+id,role:'tool',toolCallId:id,source:{kind:'tool',callId:id},isError:error,content:[image(ref)]}},{surfaceOp:'append',sourceEventSeqs:[call.seq]});
}
function restore(session) {
  // Deprecated snapshotEvents is used only in tests to emulate persistence, not
  // in the production plugin. The real restore constructor validates this seed.
  const stored=JSON.parse(JSON.stringify({header:session.header,events:session.snapshotEvents()}));
  return Session.fromRestore(stored.header.id,stored.events,stored.header,0,'detached');
}
async function registry(t) {
  const ctx=new Context();await ctx.plugin(SessionProjectionRegistry);
  t.after(()=>ctx.fiber.dispose());
  return await ctx.sessionProjections.register(imageHistoryDefinition(z));
}
test('actual restored DSH long session recovers image metadata without replay notifications or log mutation',async t=>{
  const before=Session.create('session-image-long');
  user(before,'attachment',[image('old-image')]);
  for(let i=0;i<1200;i++)user(before,'text-'+i,[{type:'text',text:'Synthetic context only. '.repeat(40)}]);
  const restored=restore(before),serialized=JSON.stringify(restored.snapshotEvents()),count=restored.seq;
  const handle=await registry(t);
  assert.equal(handle.stateOf(restored).latest.attachmentId,'old-image');
  assert.equal(handle.stateOf(restored).latest.attachmentId,'old-image');
  assert.equal(restored.seq,count);
  assert.equal(JSON.stringify(restored.snapshotEvents()),serialized);
  assert.equal(imageFromDerivedMessages(restored).attachmentId,'old-image');
});
test('actual replay tracks only successful own image tools and stays within one Session',async t=>{
  const source=Session.create('session-image-generated');
  user(source,'u',[image('attached')]);
  tool(source,'generate_image','g1','generated');
  tool(source,'read_file','r1','unrelated-read-preview');
  tool(source,'edit_image','e1','failed-edit',true);
  const restored=restore(source),other=Session.create('session-image-other');
  user(other,'other',[image('other-chat')]);
  const handle=await registry(t);
  assert.equal(handle.stateOf(restored).latest.attachmentId,'generated');
  assert.equal(handle.stateOf(other).latest.attachmentId,'other-chat');
  assert.equal(handle.stateOf(restored).latest.attachmentId,'generated');
  user(restored,'new',[image('new-user-attachment')]);
  assert.equal(handle.stateOf(restored).latest.attachmentId,'new-user-attachment');
  tool(restored,'recover_image','recover','recovered');
  assert.equal(handle.stateOf(restored).latest.attachmentId,'recovered');
});
test('image-source projection can recover an old attachment even if surface replacement hid it',async t=>{
  const source=Session.create('session-image-replaced');
  const original=user(source,'attachment',[image('preserved-attachment')]);
  source.append('user/message',{id:'summary',role:'user',source:{kind:'synthetic'},content:[{type:'text',text:'Synthetic replacement for projection test only.'}]},{surfaceOp:{op:'replace',startSeq:original.seq,endSeq:original.seq},sourceEventSeqs:[original.seq]});
  const restored=restore(source),handle=await registry(t);
  assert.equal(imageFromDerivedMessages(restored),null);
  assert.equal(handle.stateOf(restored).latest.attachmentId,'preserved-attachment');
});
