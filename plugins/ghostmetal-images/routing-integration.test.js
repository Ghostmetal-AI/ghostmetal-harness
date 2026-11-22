import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createImageClient} from './image-api.js';
import {ImagePreferences} from './preferences.js';
import {normalizeCatalog,imageModels} from '../ghostmetal-model-catalog/catalog.mjs';
process.env.GHOSTMETAL_API_KEY='mock-routing-credential';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jDUsAAAAASUVORK5CYII=','base64');
const models=['qwen-image-2.1','moss-image','krea-2-turbo'].map(id=>({id,kind:'image_generation',availability:{state:'available'},
  capabilities:{image_generation:true,image_editing:id==='qwen-image-2.1'},image_formats:[{size:'1024x1024'}]}));
async function fixture(t,{failPost=false}={}) {
  const root=await mkdtemp(path.join(os.tmpdir(),'gm-route-api-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new ImagePreferences(path.join(root,'preferences.json')),posts=[];
  const client=createImageClient({getPreference:async id=>(await store.status(id)).effectiveModel,sleep:async()=>{},fetch:async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({data:models});
    const body=options.body instanceof FormData?Object.fromEntries(options.body):JSON.parse(options.body);
    posts.push({url,body});
    if(failPost)throw Object.assign(new Error('private transport text'),{code:'ECONNRESET'});
    return Response.json(url.endsWith('/quote')?{credits:3}:{data:[{b64_json:png.toString('base64')}]});
  }});
  return {root,store,client,posts};
}
test('paid HTTP request uses shared Auto route and an edit uses only an editing-capable model',async t=>{
  const {root,client,posts}=await fixture(t);
  const generation=await client.generateImages({prompt:'Постер конференции'},{outputDir:root});
  assert.equal(generation.model,'moss-image');assert.equal(posts[0].body.model,'moss-image');
  const editing=await client.editImages({prompt:'Edit the poster',imageBytes:png},{outputDir:root});
  assert.equal(editing.model,'qwen-image-2.1');assert.equal(posts[1].body.model,'qwen-image-2.1');
  assert.equal(posts.length,2);
});
test('manual preference and per-chat override are enforced before any paid POST',async t=>{
  const {root,client,store,posts}=await fixture(t);
  await store.set({model:'moss-image'});
  await assert.rejects(client.editImages({prompt:'Edit',imageBytes:png},{outputDir:root}),e=>e.code==='IMAGE_MANUAL_MODEL_UNAVAILABLE'&&e.alternatives.includes('qwen-image-2.1'));
  await assert.rejects(client.generateImages({prompt:'Forest',model:'qwen-image-2.1'},{outputDir:root}),{code:'IMAGE_MANUAL_SELECTION_CONFLICT'});
  assert.equal(posts.length,0);
  await store.set({model:'qwen-image-2.1',sessionId:'session-edit'});
  await client.editImages({prompt:'Edit',imageBytes:png},{outputDir:root,sessionId:'session-edit'});
  assert.equal(posts[0].body.model,'qwen-image-2.1');
  const quote=await client.quoteImages({prompt:'Forest'});
  const result=await client.generateImages({prompt:'Forest'},{outputDir:root});
  assert.equal(quote.model,'moss-image');assert.equal(result.model,quote.model);
});
test('ambiguous paid POST with Auto never falls back to another model or another charge',async t=>{
  const {root,client,posts}=await fixture(t,{failPost:true});
  await assert.rejects(client.generateImages({prompt:'плакат'},{outputDir:root}),e=>e.code==='IMAGE_API_CONNECTION_FAILED'&&e.outcomeUnknown===true);
  assert.equal(posts.length,1);assert.equal(posts[0].body.model,'moss-image');
});

test('real catalog normalization preserves comparable prices through shared and direct image routing',async()=>{
  const data=[{...models[0],id:'a-expensive',pricing:{image:'0.20',currency:'USD',unit:'image'}},
    {...models[0],id:'z-cheap',pricing:{image:'0.01',currency:'USD',unit:'image'}}];
  let paid=0;
  const fetch=async(url)=>{if(url.endsWith('/models'))return Response.json({data});paid++;throw Error('NO_PAID_REQUEST');};
  const shared=createImageClient({fetch,getCatalog:async()=>imageModels(normalizeCatalog({data}))});
  const direct=createImageClient({fetch});
  assert.equal((await shared.resolveImageRequest({prompt:'cat'})).args.model,'z-cheap');
  assert.equal((await direct.resolveImageRequest({prompt:'cat'})).args.model,'z-cheap');
  assert.equal(paid,0);
  const mixed=createImageClient({fetch,getCatalog:async()=>imageModels(normalizeCatalog({data:[data[0],{...data[1],pricing:{image:'0.01',currency:'EUR',unit:'image'}}]}))});
  assert.equal((await mixed.resolveImageRequest({prompt:'cat'})).args.model,'a-expensive');
  const malformed=createImageClient({fetch,getCatalog:async()=>imageModels(normalizeCatalog({data:[data[0],{...data[1],pricing:{image:'unknown'}}]}))});
  assert.equal((await malformed.resolveImageRequest({prompt:'cat'})).args.model,'a-expensive');
});
