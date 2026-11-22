import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

async function client(){
 let entry;
 vm.runInNewContext(await fs.readFile(new URL('../lib/client.js',import.meta.url),'utf8'),
  {window:{__ModuleLoader__:{load(value){entry=value;}}}});
 return entry.factory();
}

test('native Russian locale is preserved without duplicate dictionaries or registration',async()=>{
 const plugin=await client();let effects=0;
 plugin.apply({locale:{getSnapshot:()=>({locales:[{id:'en'},{id:'ru'}]}),
  register(){throw Error('native dictionary overwritten');},addLanguage(){throw Error('native language duplicated');}},
  effect(){effects++;}});
 assert.equal(effects,0);
});

test('legacy clients receive and dispose their complete Russian compatibility pack',async()=>{
 const plugin=await client(),names=[],disposed=[];let cleanup,language;
 plugin.apply({locale:{getSnapshot:()=>({locales:[{id:'en'}]}),
  register(name,id,dict){assert.equal(id,'ru');assert.equal(typeof dict,'object');names.push(name);return()=>disposed.push(name);},
  addLanguage(input){language=input;return()=>disposed.push('language');}},
  effect(fn){cleanup=fn();}});
 assert(names.includes('common'));assert(names.length>20);assert.equal(language.id,'ru');
 cleanup();assert.equal(disposed.length,names.length+1);assert.equal(disposed[0],'language');
});

test('legacy registration failures still fail and roll back already-owned entries',async()=>{
 const plugin=await client();let registered=0,disposed=0;
 assert.throws(()=>plugin.apply({locale:{getSnapshot:()=>({locales:[{id:'en'}]}),
  register(){if(++registered===3)throw Error('real registry error');return()=>disposed++;},
  addLanguage(){throw Error('must not reach language');}},effect(fn){fn();}}),/real registry error/);
 assert.equal(disposed,2);
});
