// Real upstream SlotCore: detect activation conflicts hidden by no-op slot mocks.
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

export async function clientSlotsSmoke(sourceRoot, pluginRoot=path.resolve(import.meta.dirname,'../../plugins')) {
  const {SlotCore}=await import(pathToFileURL(path.join(sourceRoot,'packages/client/ui-slots/lib/index.js')).href);
  const React=createRequire(path.join(sourceRoot,'apps/desktop/package.json'))('react');
  const core=new SlotCore(), blank=()=>null, disposals=[], registered=new Map();
  const singles=['sidebar.brand.mark','sidebar.brand.name','conversation.hero.brand.mark','settings.launcher'];
  const removeFrame=core.register({name:'root',children:Object.fromEntries([...singles.map(name=>[name,{kind:'single',scope:'root'}]),['sidebar.footer.action',{kind:'list',scope:'root'}]])},blank);
  const baselines=singles.map(name=>core.register({name},blank));
  baselines.push(core.register({name:'sidebar.footer.action',id:'native-cordis-panel'},blank));
  const finish=value=>{if(value?.next)for(const ignored of value){}; return value;};
  const slots={inject(_name,callback){return finish(callback());},register(options,component){const dispose=core.register(options,component);disposals.push(dispose);registered.set(options.name,component);return dispose;}};
  for(const name of ['ghostmetal-brand','ghostmetal-account','ghostmetal-workbench']) {
    let loaded;
    vm.runInNewContext(await fs.readFile(path.join(pluginRoot,name,'client.js'),'utf8'),{window:{__ModuleLoader__:{load:value=>{loaded=value;}}}});
    assert(loaded?.factory,'Frontend module must load: '+name);
    const plugin=loaded.factory(dependency=>{assert.equal(dependency,'react');return React;});
    finish(plugin.apply({slots,connection:{rpc:{call(){throw Error('Activation must not issue account requests before mounting');}}}}));
  }
  for(const name of singles) {
    const entries=core.entries(name);
    assert.equal(entries.length,2,name+' must retain native fallback');
    assert.equal(core.entriesOfSlot(name)[0].component,registered.get(name),name+' must select GM');
  }
  const footer=core.entriesOfSlot('sidebar.footer.action');
  assert.equal(footer.length,2);assert(footer.some(entry=>entry.options.id==='ghostmetal-workbench'));
  for(const dispose of disposals.reverse())dispose();
  for(const name of singles)assert.equal(core.entriesOfSlot(name).length,1);
  assert.equal(core.entriesOfSlot('sidebar.footer.action').length,1);
  for(const dispose of baselines.reverse())dispose();removeFrame();
  return {status:'GM_NATIVE_SLOT_ACTIVATION_PASSED',actualSlotCore:true,gmOverrides:singles.length,footerPreserved:true,disposalRestoresNative:true,paidCalls:0};
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename)clientSlotsSmoke(path.resolve(process.argv[2])).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
