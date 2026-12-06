import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import React,{act} from 'react';
import {JSDOM} from 'jsdom';

test('real settings DOM only reads on open, installs by click and exposes cancellation',async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost/'}),old={};
  for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,navigator:dom.window.navigator,IS_REACT_ACT_ENVIRONMENT:true})){old[key]=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{value,configurable:true});}
  const {createRoot}=await import('react-dom/client'),root=createRoot(dom.window.document.getElementById('root'));let module,component;
  const calls=[],state={phase:'uninstalled',supported:true,installed:false,version:'1.21.14',bytes:100,enabled:true,active:false,settings:{cachePath:'/synthetic/cache'}};
  try{
    vm.runInNewContext(await fs.readFile(new URL('../client.js',import.meta.url),'utf8'),{window:{__ModuleLoader__:{load:definition=>{module=definition.factory(name=>{assert.equal(name,'react');return React;});}}},setTimeout:()=>1,clearTimeout:()=>{}});
    module.apply({slots:{inject(_name,fn){fn();},register(options,body){assert.equal(options.name,'gm.settings.local-modules.item');component=body;}},connection:{rpc:{async call(_path,method,args){const name=method.split('/')[1];calls.push({name,args});if(name==='install'){state.phase='downloading';state.active=true;}if(name==='cancel'){state.phase='cancelled';state.active=false;}return{ok:true,value:structuredClone(state)};}}}});
    await act(async()=>root.render(React.createElement(component)));assert.deepEqual(calls.map(row=>row.name),['status']);
    const click=async label=>act(async()=>{const button=[...dom.window.document.querySelectorAll('button')].find(row=>row.textContent===label);assert(button);button.click();});
    await click('Download and install');assert.deepEqual(calls.map(row=>row.name),['status','configure','install']);assert(dom.window.document.body.textContent.includes('Cancel download'));
    await click('Cancel download');assert.equal(calls.at(-1).name,'cancel');assert(dom.window.document.body.textContent.includes('Installation cancelled'));
  }finally{await act(async()=>root.unmount());dom.window.close();for(const [key,descriptor]of Object.entries(old)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}}
});
