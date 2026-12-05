import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {syncBuiltinESMExports} from 'node:module';
import childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';

const plugins=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
async function fixture(t,{qualityOnly=false}={}){
  const tempRoot=await fs.realpath(os.tmpdir());
  const root=await fs.mkdtemp(path.join(tempRoot,'gm-external-assets-'));
  t.after(async()=>{assert.equal(path.dirname(root),tempRoot);assert(path.basename(root).startsWith('gm-external-assets-'));await fs.rm(root,{recursive:true,force:true});});
  const virtual=path.join(root,'app.asar/dsh/plugins'),physical=path.join(root,'app.asar.unpacked/dsh/plugins');
  // Node imports source from a synthetic archive directory; workers must still
  // receive the distinct physical path. No user files or real Office apps run.
  for(const relative of ['ghostmetal-assurance/security.mjs',
    'ghostmetal-workbench/runtime-paths.mjs','ghostmetal-workbench/cancellation.mjs',
    'ghostmetal-workbench/documents/index.mjs','ghostmetal-workbench/documents/readiness.mjs',
    'ghostmetal-workbench/library/semantic.mjs','ghostmetal-workbench/library/semantic-runtime.mjs',
    'ghostmetal-quality/office-text.mjs','ghostmetal-quality/contract.mjs','ghostmetal-quality/resources.mjs',
    'ghostmetal-quality/presentation-gate.mjs','ghostmetal-quality/status-command.mjs']){
    if(qualityOnly&&!relative.startsWith('ghostmetal-quality/')&&relative!=='ghostmetal-assurance/security.mjs')continue;
    await fs.mkdir(path.dirname(path.join(virtual,relative)),{recursive:true});await fs.copyFile(path.join(plugins,relative),path.join(virtual,relative));
  }
  for(const relative of ['ghostmetal-workbench/documents/document_worker.py','ghostmetal-workbench/documents/windows-ocr.ps1',
    'ghostmetal-quality/office_text.py','ghostmetal-quality/native-render.ps1']){
    if(qualityOnly&&!relative.startsWith('ghostmetal-quality/'))continue;
    await fs.mkdir(path.dirname(path.join(physical,relative)),{recursive:true});await fs.copyFile(path.join(plugins,relative),path.join(physical,relative));
  }
  return {root,virtual,physical,load:relative=>import(pathToFileURL(path.join(virtual,relative)).href)};
}
function replaceBuiltin(t,name,fn){const previous=childProcess[name];childProcess[name]=fn;syncBuiltinESMExports();t.after(()=>{childProcess[name]=previous;syncBuiltinESMExports();});}

test('standalone quality text call receives unpacked helper and binds output to exact bytes',async t=>{
  const f=await fixture(t,{qualityOnly:true}),bytes=Buffer.from('synthetic Office payload'),file=path.join(f.root,'sample.docx');await fs.writeFile(file,bytes);
  await assert.rejects(fs.access(path.join(f.virtual,'ghostmetal-workbench')),{code:'ENOENT'});
  let calls=0;
  replaceBuiltin(t,'execFile',(command,args,options,callback)=>{
    calls++;assert.equal(command,process.execPath);assert.equal(args[3],path.join(f.physical,'ghostmetal-quality/office_text.py'));
    assert.equal(options.windowsHide,true);assert.equal(options.timeout,15000);
    const stdin=new EventEmitter();stdin.end=sent=>{assert.deepEqual(sent,bytes);queueMicrotask(()=>callback(null,JSON.stringify({ok:true,text:'verified fixture text',sha256:createHash('sha256').update(sent).digest('hex')})));};return {stdin};
  });
  const {validatePublicArtifacts}=await f.load('ghostmetal-quality/office-text.mjs');
  const result=await validatePublicArtifacts(f.root,{schemaVersion:1,outputs:[{path:'sample.docx',textIncludes:['verified fixture text']}]},{python:process.execPath});
  assert.equal(calls,1);assert.equal(result.passed,true,JSON.stringify(result));
  await fs.unlink(path.join(f.physical,'ghostmetal-quality/office_text.py'));
  const missing=await validatePublicArtifacts(f.root,{schemaVersion:1,outputs:[{path:'sample.docx',textIncludes:['verified fixture text']}]},{python:process.execPath});
  assert.equal(missing.passed,false);assert.equal(calls,1,'missing physical helper must fail before spawn');
});

test('standalone quality rendering uses unpacked PowerShell on Windows and fails unavailable elsewhere before spawn',async t=>{
  const f=await fixture(t,{qualityOnly:true});let calls=0;
  await assert.rejects(fs.access(path.join(f.virtual,'ghostmetal-workbench')),{code:'ENOENT'});
  replaceBuiltin(t,'execFile',(command,args,options,callback)=>{
    calls++;assert(path.isAbsolute(command));assert.equal(path.basename(command),'powershell.exe');
    assert.equal(args[args.indexOf('-File')+1],path.join(f.physical,'ghostmetal-quality/native-render.ps1'));
    assert.equal(options.windowsHide,true);assert.equal(options.timeout,180000);
    queueMicrotask(()=>callback(Object.assign(Error('synthetic invocation intercepted'),{code:'INTERCEPTED'})));return {};
  });
  const {PresentationGate}=await f.load('ghostmetal-quality/presentation-gate.mjs');const gate=new PresentationGate({stateDir:f.root});
  if(process.platform!=='win32'){
    await assert.rejects(gate.render('unused snapshot','unused output','unused hash'),{code:'NATIVE_POWERPOINT_RENDER_UNAVAILABLE'});
    assert.equal(calls,0,'unsupported native COM rendering must not launch a child process');
    return;
  }
  await assert.rejects(gate.render('unused snapshot','unused output','unused hash'),{code:'INTERCEPTED'});assert.equal(calls,1);
  await fs.unlink(path.join(f.physical,'ghostmetal-quality/native-render.ps1'));
  await assert.rejects(gate.render('unused snapshot','unused output','unused hash'),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});assert.equal(calls,1);
});

test('Windows OCR capability probe uses physical script independently of PATH',{skip:process.platform!=='win32'},async t=>{
  const f=await fixture(t);const calls=[];
  replaceBuiltin(t,'spawn',(command,args,options)=>{
    calls.push({command,args});assert.equal(options.windowsHide,true);
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();
    child.stdin.end=()=>queueMicrotask(()=>{child.stdout.emit('data',Buffer.from(JSON.stringify({ok:true,result:calls.length===1?{pdfText:true}:{available:true}})));child.emit('close',0);});return child;
  });
  const {documentCapabilities}=await f.load('ghostmetal-workbench/documents/index.mjs');
  const result=await documentCapabilities({pythonPath:process.execPath});assert.equal(result.ocr.available,true);assert.equal(calls.length,2);
  assert.equal(calls[0].args[4],path.join(f.physical,'ghostmetal-workbench/documents/document_worker.py'));
  assert(path.isAbsolute(calls[1].command));assert.equal(path.basename(calls[1].command),'powershell.exe');
  assert.equal(calls[1].args[calls[1].args.indexOf('-File')+1],path.join(f.physical,'ghostmetal-workbench/documents/windows-ocr.ps1'));
});

test('semantic worker launches in real Node from unpacked path without model download',async t=>{
  const f=await fixture(t),worker=path.join(f.physical,'ghostmetal-workbench/library/semantic-process.mjs');await fs.mkdir(path.dirname(worker),{recursive:true});
  await fs.writeFile(worker,`process.on('message',m=>{if(m.shutdown){process.disconnect();return;}if(m.method)process.send({id:m.id,result:true,status:{mode:'synthetic-ready',workerPath:new URL(import.meta.url).pathname}});});process.on('disconnect',()=>process.exit(0));`);
  const {SemanticEngine}=await f.load('ghostmetal-workbench/library/semantic.mjs'),engine=new SemanticEngine({cacheDir:path.join(f.root,'cache')});t.after(()=>engine.close());
  await engine.ready();assert.equal(engine.status().mode,'synthetic-ready');assert.equal(engine.status().workerPath,new URL(pathToFileURL(worker)).pathname);await engine.close();
  await fs.unlink(worker);const missing=new SemanticEngine({cacheDir:path.join(f.root,'cache')});t.after(()=>missing.close());
  await assert.rejects(missing.ready(),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});assert.equal(missing.worker,null);
});
