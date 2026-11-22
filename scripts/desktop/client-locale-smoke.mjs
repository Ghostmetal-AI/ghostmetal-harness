import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

async function load(file){
 let entry;
 vm.runInNewContext(await fs.readFile(file,'utf8'),{
  window:{__ModuleLoader__:{load:value=>{entry=value;}}},navigator:{languages:['en'],language:'en'},
 });
 assert(entry?.factory,'Expected the actual compiled client module');
 // LocaleRuntime does not render React components. Its registry and collision
 // checks are the real implementation; only unused presentation imports stub out.
 return entry.factory(()=>({}));
}

export async function clientLocaleSmoke(sourceRoot){
 const {LocaleRuntime}=await load(path.join(sourceRoot,'packages/client/locale/lib/client.js'));
 assert.equal(typeof LocaleRuntime,'function');
 const plugin=await load(path.resolve(import.meta.dirname,'../../plugins/ghostmetal-russian-language/lib/client.js'));
 const native=new LocaleRuntime({emit(){}});
 native.addLanguage({id:'ru',label:'Русский',fallback:'en'});
 native.register('common','ru',{marker:'native Russian'});
 native.setLocale('ru');
 const before=native.getSnapshot();
 plugin.apply({locale:native,effect(){throw Error('Native locale ownership must not be replaced');}});
 assert.equal(native.getSnapshot(),before);
 assert.equal(native.bind('common')('marker'),'native Russian');
 const legacy=new LocaleRuntime({emit(){}});let cleanup;
 legacy.register('common','en',{marker:'original English'});
 plugin.apply({locale:legacy,effect(fn){cleanup=fn();}});
 assert(legacy.getSnapshot().locales.some(language=>language.id==='ru'));
 legacy.setLocale('ru');
 assert.equal(legacy.bind('common')('cancel'),'Отмена');
 cleanup();
 assert(!legacy.getSnapshot().locales.some(language=>language.id==='ru'));
 assert.equal(legacy.bind('common')('marker'),'original English');
 return {status:'REAL_LOCALE_REGISTRY_COMPATIBILITY_PASSED',nativeDictionaryPreserved:true,legacyPackLifecycle:true};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(await clientLocaleSmoke(path.resolve(process.argv[2]))));}
 catch(error){console.error(error);process.exitCode=1;}
}
