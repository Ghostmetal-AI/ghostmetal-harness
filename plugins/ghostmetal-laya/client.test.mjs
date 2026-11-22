import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
async function fixture(state={installed:false,settings:{deferred:false}},fail=false){
 let loaded,index=0;const registrations=[],calls=[],effects=[],cells=[state,false,false,''];
 const React={Fragment:'fragment',createElement:(type,props,...children)=>({type,props:props??{},children}),useState:initial=>{const at=index++;if(at>=cells.length)cells[at]=initial;return[cells[at],value=>{cells[at]=value;}];},useEffect:fn=>effects.push(fn)};
 vm.runInNewContext(await readFile(new URL('./client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load:value=>{loaded=value;}}}});
 loaded.factory(()=>React).apply({slots:{inject:(_name,fn)=>fn(),register:(options,component)=>registrations.push({options,component})},connection:{rpc:{call:async(...args)=>{calls.push(args);if(typeof fail==='string')return{ok:false,error:{message:fail}};if(fail)throw Error('unavailable');return{ok:true,value:state};}}}});
 const entry=registrations.find(item=>item.options.name==='settings.onboarding');let completed=0;
 return{calls,effects,cells,entry,get completed(){return completed;},render(){index=0;return entry.component({complete:()=>{completed++;}});}};
}
function find(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of(node.children??[]).flat()){const found=find(child,predicate);if(found)return found;}return null;}
test('first-run Laya only reads status; selecting setup does not download or start',async()=>{
 const f=await fixture();let tree=f.render();assert.equal(tree.type,'aside');assert.equal(tree.props['aria-modal'],undefined);assert(f.entry.options.order>0);
 f.effects[0]();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.calls.length,1);assert.equal(f.calls[0][1],'gmLayaSettings/status');
 find(tree,n=>n.type==='button'&&n.children.includes('Установить')).props.onClick();tree=f.render();assert(find(tree,n=>typeof n.type==='function'));assert.equal(f.calls.length,1);
});
test('later persists opt-out and yields native onboarding ownership',async()=>{
 const f=await fixture(),tree=f.render();await find(tree,n=>n.type==='button'&&n.children.includes('Позже')).props.onClick();assert.equal(f.completed,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1],'gmLayaSettings/configure');assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0][2])),{args:{args:{deferred:true}}});
});
test('installed, opted-out and unavailable Laya never block native onboarding',async()=>{
 for(const [state,fail] of [[{installed:true,settings:{deferred:false}},false],[{installed:false,settings:{deferred:true}},false],[null,true]]){
  const f=await fixture(state,fail);f.render();f.effects[0]();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.completed,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1],'gmLayaSettings/status');
 }
});
test('unsupported Windows path has a clear corrective message',async()=>{
 const f=await fixture(undefined,'CACHE_PATH_TOO_LONG');const tree=f.render();await find(tree,n=>n.type==='button'&&n.children.includes('Позже')).props.onClick();assert.equal(f.completed,0);assert.match(f.cells[3],/Выберите более короткую папку/);assert(!f.cells[3].includes('CACHE_PATH_TOO_LONG'));
});
