import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

function find(node,predicate){if(!node||typeof node!=='object')return null;if(predicate(node))return node;for(const child of(node.children??[]).flat()){const result=find(child,predicate);if(result)return result;}return null;}
test('MCP settings loads through the real no-argument status contract and enables setup',async()=>{
  let loaded,component,index=0;const cells=[],effects=[],calls=[];
  const React={createElement:(type,props,...children)=>({type,props:props??{},children}),useState:initial=>{const at=index++;if(at>=cells.length)cells[at]=initial;return[cells[at],value=>{cells[at]=typeof value==='function'?value(cells[at]):value;}];},useEffect:fn=>{effects.push(fn);}};
  vm.runInNewContext(await readFile(new URL('./client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load:value=>{loaded=value;}}}});
  loaded.factory(()=>React).apply({slots:{inject:(_name,fn)=>fn(),register:(_options,render)=>{component=render;}},connection:{rpc:{call:async(prefix,method,wire)=>{
    calls.push({prefix,method,wire:JSON.parse(JSON.stringify(wire))});
    // Mirrors the native gateway's strict named parameter contract.
    if(method==='gmConnectors/status'&&Object.keys(wire.args).length)return{ok:false,error:{message:'unexpected argument args'}};
    return{ok:true,value:{presets:[{id:'deepseek',name:'DeepSeek'}],connections:[],error:null}};
  }}}});
  component();effects[0]();await new Promise(resolve=>setImmediate(resolve));index=0;let tree=component();
  assert.deepEqual(calls,[{prefix:'/api',method:'gmConnectors/status',wire:{args:{}}}]);
  const add=find(tree,node=>node.type==='button'&&node.children.includes('Добавить подключение'));
  assert.equal(add.props.disabled,false);add.props.onClick();index=0;tree=component();
  const form=find(tree,node=>node.type==='form');assert(form);form.props.onSubmit({preventDefault(){}});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls[1].method,'gmConnectors/save');assert.equal(calls[1].wire.args.args.preset,'deepseek');
});
