import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installPresentationGate} from '../presentation-gate.mjs';

test('ordinary coding avoids recursive presentation scans, while declared/delivered PPTX still requires QA',async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'gm-task-scan-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const original=fs.readdirSync;let scans=0;
  fs.readdirSync=function(dir,...args){if(typeof dir==='string'&&path.resolve(dir)===root)scans++;return original.call(this,dir,...args);};
  try{
    const hooks=new Map(),state={requestId:'request',contract:null};
    const ctx={tools:{register(){}},systemPrompt:{section(){}},on(name,fn){hooks.set(name,fn);}};
    const rows=[{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'Find the bug in this code.'}]}}];
    const agent={session:{id:'synthetic-coding',header:{cwd:root},get seq(){return rows.length;},eventAt:i=>rows[i]}};
    const gate=installPresentationGate(ctx,{stateDir:path.join(root,'state'),stateFor:()=>state,scanPolicy:'task'});
    await hooks.get('tools/pre-execute')({name:'bash',arguments:{command:'node --version'},agent},async()=>({kind:'allow'}));
    const ordinary=await gate.completionCheck(agent);assert.equal(ordinary.passed,true);assert.equal(scans,0);
    const pptx=path.join(root,'output.pptx');fs.writeFileSync(pptx,'synthetic invalid PPTX');
    state.contract={outputs:[{path:'output.pptx'}]};const contracted=await gate.completionCheck(agent);assert.equal(contracted.passed,false);assert.equal(scans,0);
    state.contract=null;rows.push({type:'assistant/message',data:{message:{content:[{type:'text',text:'Created [output.pptx](<'+pptx+'>)'}]}}});
    assert.equal((await gate.completionCheck(agent)).passed,false);assert.equal(scans,0);
  }finally{fs.readdirSync=original;}
});
test('presentation request activates baseline before changes and retains existing acceptance criteria',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gm-task-pptx-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const hooks=new Map(),ctx={tools:{register(){}},systemPrompt:{section(){}},on(name,fn){hooks.set(name,fn);}};
  const agent={session:{id:'synthetic-presentation',header:{cwd:root},seq:1,eventAt:()=>({type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:'Создай презентацию.'}]}})}};
  const gate=installPresentationGate(ctx,{stateDir:path.join(root,'state'),stateFor:()=>({requestId:'request'}),scanPolicy:'task'});
  await hooks.get('tools/pre-execute')({name:'bash',arguments:{command:'python generator.py'},agent},async()=>({kind:'allow'}));
  fs.writeFileSync(path.join(root,'deck.pptx'),'synthetic not accepted');
  assert.equal((await gate.completionCheck(agent)).passed,false);
});
