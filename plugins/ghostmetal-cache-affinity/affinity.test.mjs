import test from 'node:test';
import assert from 'node:assert/strict';
import {createAffinity} from './index.v4.mjs';
import {createLineageKeys} from './lineage.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('cache routing never raises reasoning or changes history and attachments',async()=>{
  for(const effort of ['low','medium','high']){
    let actual;
    const affinity=createAffinity(async(_url,init)=>{actual=JSON.parse(init.body);return new Response('ok');});
    const body={model:'glm-5.3-long',reasoning_effort:effort,max_tokens:512,messages:[{role:'user',content:[{type:'text',text:'preserve'}, {type:'image_url',image_url:{url:'data:image/png;base64,c3ludGhldGlj'}}]}]};
    const stream=affinity.stream({provider:'ghostmetal',model:'glm-5.3-long',sessionId:'session-synthetic'},()=>({async *[Symbol.asyncIterator](){await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions',{body:JSON.stringify(body)});yield 'done';}}));
    for await(const value of stream)assert.equal(value,'done');
    assert.equal(actual.reasoning_effort,effort);assert.equal(actual.max_tokens,512);
    assert.deepEqual(actual.messages[0].content[0],body.messages[0].content[0]);
    assert.deepEqual(actual.messages[0].content[1].image_url,body.messages[0].content[1].image_url);
    assert.match(actual.messages[0].content[1].uuid,/^[a-f0-9]{64}$/);
    assert(actual.prompt_cache_key);
  }
});
test('cache lineage and request-prefix fingerprints survive a process-independent reload',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gm-affinity-'));
  try{const file=path.join(root,'lineage.json'),first=createLineageKeys({file,lookupHeader:()=>({})});const key=first.keyFor('session-synthetic');
    const second=createLineageKeys({file,lookupHeader:()=>{throw Error('should load persisted binding');}});assert.equal(second.keyFor('session-synthetic'),key);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('forked sessions receive independent random affinity keys by default',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gm-affinity-fork-'));
  try{
    const file=path.join(root,'lineage.json');
    const headers={'session-root':{},'session-fork':{parentSession:'session-root'}};
    const lineage=createLineageKeys({file,lookupHeader:id=>headers[id]});
    const rootKey=lineage.keyFor('session-root'),forkKey=lineage.keyFor('session-fork');
    assert.match(rootKey,/^gm-[a-f0-9]{40}$/);
    assert.match(forkKey,/^gm-[a-f0-9]{40}$/);
    assert.notEqual(rootKey,forkKey);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('cache affinity applies to all ghostmetal chat models by default and honors explicit allowlist',async()=>{
  for(const model of ['deepseek-4.1-1214','qwen-3.8-next']){
    let actual,headers;
    const affinity=createAffinity(async(_url,init)=>{actual=JSON.parse(init.body);headers=new Headers(init.headers);return new Response('ok');});
    const body={model,messages:[{role:'user',content:'ping'}]};
    const stream=affinity.stream({provider:'ghostmetal',model,sessionId:'session-all-models'},()=>({async *[Symbol.asyncIterator](){await affinity.fetch('https://api.ghostmetal.io/v1/chat/completions',{body:JSON.stringify(body)});yield 'done';}}));
    for await(const value of stream)assert.equal(value,'done');
    assert.match(actual.prompt_cache_key,/^gm-[a-f0-9]{40}$/);
    assert.equal(headers.get('x-session-affinity'),actual.prompt_cache_key);
    assert.equal(headers.get('session_id'),actual.prompt_cache_key);
  }
  let skippedActual,skippedHeaders;
  const restricted=createAffinity(async(_url,init)=>{skippedActual=JSON.parse(init.body);skippedHeaders=new Headers(init.headers);return new Response('ok');},{models:['glm-5.3']});
  const body={model:'deepseek-4.1-1214',messages:[{role:'user',content:'ping'}]};
  const stream=restricted.stream({provider:'ghostmetal',model:'deepseek-4.1-1214',sessionId:'session-restricted'},()=>({async *[Symbol.asyncIterator](){await restricted.fetch('https://api.ghostmetal.io/v1/chat/completions',{body:JSON.stringify(body)});yield 'done';}}));
  for await(const value of stream)assert.equal(value,'done');
  assert.equal(skippedActual.prompt_cache_key,undefined);
  assert.equal(skippedHeaders.get('x-session-affinity'),null);
  assert.equal(skippedHeaders.get('session_id'),null);
});
