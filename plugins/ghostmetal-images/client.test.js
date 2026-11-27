import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
test('composer single-step menu changes the shared profile preference without an unproven session-only override',async()=>{
  let loaded,index=0;const registrations=[],calls=[];
  const state={defaultModel:'auto',sessionModel:null,effectiveModel:'auto',persistent:true};
  const values=[state,[{id:'moss-image',capabilities:{image_editing:false}}],true,false,''];
  const React={createElement:(type,props,...children)=>({type,props:props??{},children}),
    useState:initial=>[index<values.length?values[index++]:initial,()=>{}],useRef:initial=>({current:initial}),
    useEffect:()=>{},useLayoutEffect:()=>{},useCallback:fn=>fn};
  vm.runInNewContext(await readFile(new URL('./client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load:value=>{loaded=value;}}}});
  loaded.factory(()=>React).apply({slots:{inject:(_name,fn)=>fn(),register:(options,component)=>registrations.push({options,component})},
    connection:{rpc:{call:async(...args)=>{calls.push(args);return{ok:true,value:{...state,defaultModel:'moss-image',effectiveModel:'moss-image'}};}}}});
  const composer=registrations.find(x=>x.options.name==='conversation.composer.dock');
  const tree=composer.component({sessionId:'session-a',useSession:()=>false});
  const findOption=(node,value)=>{if(!node||typeof node!=='object')return null;if(node.props?.['data-gm-image-option']===value)return node;for(const child of (node.children??[]).flat()){const hit=findOption(child,value);if(hit)return hit;}return null;};
  const findSelect=node=>{if(!node||typeof node!=='object')return null;if(node.type==='select')return node;for(const child of (node.children??[]).flat()){const hit=findSelect(child);if(hit)return hit;}return null;};
  assert.equal(findSelect(tree),null,'Image picker must not nest a secondary <select> dropdown inside the popup');
  const option=findOption(tree,'moss-image');assert.ok(option);
  await option.props.onClick();
  assert.equal(calls.length,1);
  assert.equal(calls[0][1],'gmImageSettings/set');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][2])),{args:{args:{model:'moss-image'}}});
});
