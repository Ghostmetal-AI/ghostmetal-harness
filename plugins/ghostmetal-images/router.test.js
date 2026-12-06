import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {routeImage, imagePriceFields} from './router.js';
import {ImagePreferences,readImagePreference} from './preferences.js';

// Synthetic fixtures with metadata observed in the provider catalog, no prompts,
// keys, account identifiers or user images. Price is not treated as a final quote.
const params=['size','n','response_format','seed','output_format','output_compression'];
export const catalog=[
  {id:'krea-2-turbo',capabilities:{image_generation:true,image_editing:false},supported_parameters:params},
  {id:'moss-image',capabilities:{image_generation:true,image_editing:false},supported_parameters:[...params,'quality','num_inference_steps','true_cfg_scale','negative_prompt','prompt_upsampling','prompt_upsampled']},
  {id:'qwen-image-2.1',capabilities:{image_generation:true,image_editing:true},supported_parameters:[...params,'quality','num_inference_steps','true_cfg_scale','negative_prompt']},
].map(m=>({...m,availability:'available',image_price:'1',image_formats:[{size:'512x512'},{size:'1024x1024'},{size:'1344x768'}]}));

test('Auto uses live capabilities; poster preference is explicitly provisional',()=>{
  const general=routeImage({prompt:'A forest'},catalog);
  assert.equal(general.args.model,'qwen-image-2.1');
  assert.equal(general.args.size,'1024x1024');
  const poster=routeImage({prompt:'Постер конференции'},catalog);
  assert.equal(poster.args.model,'moss-image');
  assert.equal(poster.decision.qualityRanking,'provisional');
  assert.equal(routeImage({prompt:'Change the poster'},catalog,{editing:true}).args.model,'qwen-image-2.1');
});
test('explicit manual model is never silently replaced for incompatible editing',()=>{
  assert.throws(()=>routeImage({prompt:'Change a color'},catalog,{editing:true,preference:'moss-image'}),e=>e.code==='IMAGE_MANUAL_MODEL_UNAVAILABLE'&&e.alternatives.includes('qwen-image-2.1')&&e.outcomeUnknown===false);
  assert.throws(()=>routeImage({model:'qwen-image-2.1'},catalog,{preference:'moss-image'}),{code:'IMAGE_MANUAL_SELECTION_CONFLICT'});
  assert.equal(routeImage({model:'auto'},catalog,{preference:'moss-image'}).args.model,'moss-image');
});
test('Auto excludes unavailable models and incompatible parameters and formats',()=>{
  const down=catalog.map(m=>m.id==='moss-image'?{...m,availability:'unavailable'}:m);
  assert.equal(routeImage({prompt:'постер'},down).args.model,'qwen-image-2.1');
  assert.throws(()=>routeImage({model:'krea-2-turbo',negative_prompt:'blur'},catalog),{code:'IMAGE_MANUAL_MODEL_UNAVAILABLE'});
  assert.throws(()=>routeImage({size:'999x999'},catalog),{code:'IMAGE_NO_COMPATIBLE_MODEL'});
  assert.throws(()=>routeImage({},catalog.map(m=>({...m,availability:'offline'}))),{code:'IMAGE_NO_COMPATIBLE_MODEL'});
});
test('no cross-model fallback or remote classifier is needed; manual uses exact compatible model',()=>{
  assert.equal(routeImage({model:'krea-2-turbo',seed:7},catalog).args.model,'krea-2-turbo');
  assert.throws(()=>routeImage({model:'absent'},catalog),{code:'IMAGE_MANUAL_MODEL_UNAVAILABLE'});
  assert.equal(routeImage({prompt:'medical anatomy diagram'},catalog).decision.intent,'general');
});

test('Auto compares numeric and decimal string prices only within the same denomination',()=>{
  const offer=(id,image,extra={})=>({...catalog[0],id,...imagePriceFields({image,...extra})});
  assert.equal(routeImage({},[offer('a-expensive','0.20'),offer('z-cheap','0.01')]).args.model,'z-cheap');
  assert.equal(routeImage({},[offer('a-expensive',2),offer('z-free','0')]).args.model,'z-free');
  assert.equal(routeImage({},[offer('a-expensive',2,{currency:'USD',unit:'image'}),offer('z-cheap','0.1',{currency:'USD',unit:'image'})]).args.model,'z-cheap');
  for(const extra of [{currency:'EUR',unit:'image'},{currency:'USD',unit:'token'},{}]){
    assert.equal(routeImage({},[offer('a-first',2,{currency:'USD',unit:'image'}),offer('z-other','0.1',extra)]).args.model,'a-first');
  }
});

test('unknown or malformed prices are never treated as zero and preserve deterministic order',()=>{
  const known={...catalog[0],id:'a-known',image_price:'0.20'},unknown={...catalog[0],id:'z-unknown'};delete unknown.image_price;
  for(const value of [undefined,null,'',' ', '-1','Infinity','NaN','0x10','1e-2',-1,NaN,Infinity,{},true]){
    const bad={...unknown,image_price:value};
    assert.equal(routeImage({},[bad,known]).args.model,'a-known');
    assert.equal(routeImage({},[known,bad]).args.model,'a-known');
    assert.deepEqual(imagePriceFields({image:value}),{});
  }
  assert.deepEqual(imagePriceFields({image:'0.1',currency:{}}),{});
  assert.deepEqual(imagePriceFields({image:'0.1',unit:'arbitrary secret value'}),{});
  const offers=[{...known,id:'c-cheap',image_price:'0.01'},{...unknown,id:'b-unknown'},{...known,id:'a-expensive'}];
  for(const order of [offers,[...offers].reverse(),[offers[1],offers[0],offers[2]]])assert.equal(routeImage({},order).args.model,'a-expensive');
});
async function fixture(t) {
  const root=await mkdtemp(path.join(os.tmpdir(),'gm-image-prefs-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const filename=path.join(root,'image-settings','preferences.json');
  return {root,filename,store:new ImagePreferences(filename)};
}
test('preferences survive reinitialization without writing chat or prompt content',async t=>{
  const {root,filename,store}=await fixture(t);
  assert.equal((await store.status('session-a')).effectiveModel,'auto');
  await store.set({model:'moss-image'});
  await store.set({model:'qwen-image-2.1',sessionId:'session-a'});
  const restarted=new ImagePreferences(filename);
  assert.equal((await restarted.status('session-a')).effectiveModel,'qwen-image-2.1');
  assert.equal((await restarted.status('session-b')).effectiveModel,'moss-image');
  await restarted.set({model:'auto',sessionId:'session-a'});
  assert.equal(await readImagePreference('session-a',filename),'auto');
  await restarted.set({model:null,sessionId:'session-a'});
  assert.equal(await readImagePreference('session-a',filename),'moss-image');
  assert.deepEqual(JSON.parse(await readFile(filename,'utf8')),{version:1,defaultModel:'moss-image',sessions:{}});
});
test('preference saves serialize and malformed storage fails closed',async t=>{
  const {filename,store}=await fixture(t);
  await Promise.all([store.set({model:'moss-image',sessionId:'session-a'}),store.set({model:'krea-2-turbo',sessionId:'session-b'})]);
  assert.equal((await store.status('session-a')).effectiveModel,'moss-image');
  assert.equal((await store.status('session-b')).effectiveModel,'krea-2-turbo');
  await writeFile(filename,'corrupt');
  await assert.rejects(store.status(),{code:'IMAGE_PREFERENCES_UNAVAILABLE'});
  assert.equal(await readFile(filename,'utf8'),'corrupt');
});
test('preference input cannot become a filename or persist credentials/prompt objects',async t=>{
  const {store}=await fixture(t);
  await assert.rejects(store.set({model:'moss-image',sessionId:'../x'}),{code:'IMAGE_INVALID_PREFERENCE'});
  await assert.rejects(store.set({model:{prompt:'private'}}),{code:'IMAGE_INVALID_PREFERENCE'});
  await assert.rejects(store.set({model:'gm1_SYNTHETIC_NOT_A_REAL_KEY'}),{code:'IMAGE_INVALID_PREFERENCE'});
  await assert.rejects(store.set({model:'moss-image',sessionId:'__proto__'}),{code:'IMAGE_INVALID_PREFERENCE'});
});
test('client exports register a settings picker and a per-chat picker without patching core UI',async()=>{
  const text=await readFile(new URL('./client.js',import.meta.url),'utf8');
  let loaded;const entries=[];
  vm.runInNewContext(text,{window:{__ModuleLoader__:{load:value=>{loaded=value;}}}});
  const module=loaded.factory(name=>{assert.equal(name,'react');return {createElement:()=>{}};});
  module.apply({connection:{},slots:{inject:(_name,fn)=>fn(),register:(options,component)=>entries.push({options,component})}});
  assert.equal(loaded.id,'@ghostmetal/harness-images');
  assert.deepEqual(entries.map(e=>e.options.name),['conversation.composer.dock','settings.models.footer']);
  const pkg=JSON.parse(await readFile(new URL('./package.json',import.meta.url),'utf8'));
  assert.equal(pkg.exports['./client'],'./client.js');
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'));
});
