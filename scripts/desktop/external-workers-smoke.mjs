import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {nativeTarget} from './build.mjs';
import {buildEnvironment} from '../runtime/npm.mjs';
const execute=promisify(execFile);
function syntheticPdf(){
 const stream='BT /F1 12 Tf 20 150 Td (GhostMetal PDF worker 42) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
 let data='%PDF-1.7\n';const offsets=[0];
 for(const [i,body]of objects.entries()){offsets.push(data.length);data+=`${i+1} 0 obj\n${body}\nendobj\n`;}
 const xref=data.length;data+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
 for(const offset of offsets.slice(1))data+=`${String(offset).padStart(10,'0')} 00000 n \n`;
 data+=`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
 return Buffer.from(data,'ascii');
}

async function runInsideElectron(root,resourcesRuntime,home){
 assert(process.versions.electron,'Real Electron required for ASAR imports');
 assert(root.includes('app.asar'),'Packaged ASAR required');
 const {externalResourcePath,pythonCandidates}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-workbench/runtime-paths.mjs')));
 const python=path.join(resourcesRuntime,'primary-runtime/dependencies/python',process.platform==='win32'?'python.exe':'bin/python3');
 const candidates=pythonCandidates({installRoot:root,environment:{PATH:''},resourceRoot:null});
 assert.equal(candidates[0],python,'Bundled Python must resolve without PATH or a configured interpreter');
 let nativeCredentialStore;
 if(process.platform==='win32'){
  const {secureStore}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-account/secure-store.mjs')));
  const credential=path.join(home,'synthetic-credential.dpapi'),value='synthetic packaged credential check';
  const store=secureStore(credential);assert.equal(await store.read(),undefined);
  await store.write(value);assert.equal(await secureStore(credential).read(),value);
  assert(!(await fs.readFile(credential,'utf8')).includes(value),'Credential must be encrypted at rest');
  await store.write(value+' replacement');assert.equal(await secureStore(credential).read(),value+' replacement');
  await store.remove();assert.equal(await store.read(),undefined);
  nativeCredentialStore='windows-dpapi-encrypt-reopen-replace-remove';
 }
 const workers=['ghostmetal-laya/worker.py','ghostmetal-workbench/documents/document_worker.py',
  'ghostmetal-workbench/web/reader_worker.py','ghostmetal-workbench/web/worker_state.py',
  'ghostmetal-assurance/third_party/terraphim/adapter.py','ghostmetal-workbench/python_dependencies.py',
  'ghostmetal-workbench/documents/pdf_backend.py'];
 for(const relative of workers){
  const external=externalResourcePath(path.join(root,'plugins',relative));
  assert(external.includes('app.asar.unpacked'),'Worker must be physically unpacked');
  // An external Python process, not Electron fs, confirms actual readability.
  await execute(python,['-I','-B','-c','import pathlib,sys; p=pathlib.Path(sys.argv[1]); compile(p.read_bytes(),str(p),"exec")',external],
   {windowsHide:true,timeout:15000,env:process.env});
 }
 const laya=JSON.parse((await execute(python,['-I','-B',externalResourcePath(path.join(root,'plugins/ghostmetal-laya/worker.py')),'identity'],
  {windowsHide:true,timeout:15000,env:process.env})).stdout);
 assert.equal(laya.implementation,'CPython');
 const terra=await execute(python,['-I','-B',externalResourcePath(path.join(root,'plugins/ghostmetal-assurance/third_party/terraphim/adapter.py')),'--help'],
  {windowsHide:true,timeout:15000,env:process.env});
 assert.match(terra.stdout,/--config/);
 const fixture=path.join(home,'unicode-fixture.docx'),marker='Проверка GhostMetal: инсулин, код и документы';
 await execute(python,['-I','-B','-c',
  'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("[Content_Types].xml",\'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>\'); z.writestr("word/document.xml",\'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>\'+sys.argv[2]+\'</w:t></w:r></w:p></w:body></w:document>\'); z.close()',fixture,marker],
  {windowsHide:true,timeout:15000,env:process.env});
 // Exercise the public JavaScript path resolver and its actual worker protocol.
 process.env.PATH='';delete process.env.Path;delete process.env.DSH_PYTHON;delete process.env.GM_DOCUMENT_PYTHON;
 const {extractDocument,documentCapabilities}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-workbench/documents/index.mjs')));
 const readinessStarted=Date.now();
 const capabilities=await documentCapabilities();const readinessElapsedMs=Date.now()-readinessStarted;
 assert.equal(capabilities.pdfText,true,'Bundled PDF backend must be usable');
 const extracted=await extractDocument(fixture,{timeoutMs:15000});
 assert(extracted.chunks.some(chunk=>chunk.text.includes(marker)),'Russian document text must survive the external worker');
 const {validatePublicArtifacts}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-quality/office-text.mjs')));
 const officeText=await validatePublicArtifacts(home,{schemaVersion:1,outputs:[{path:path.basename(fixture),textIncludes:[marker]}]},{python});
 assert.equal(officeText.passed,true,JSON.stringify(officeText.checks));
 const {SemanticEngine}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-workbench/library/semantic.mjs')));
 const semantic=new SemanticEngine({cacheDir:path.join(home,'unused-semantic-cache')});let semanticTimer;
 try{
  await assert.rejects(Promise.race([semantic._request('status'),new Promise((_,reject)=>{
   semanticTimer=setTimeout(()=>reject(Error('Semantic worker IPC deadline')),10000);
  })]),/Unknown semantic operation/);
 }finally{clearTimeout(semanticTimer);await semantic.close();}
 let windowsOcrCapability,nativeRenderScriptSyntax;
 if(process.platform==='win32'){
  const powershell=path.join(process.env.SystemRoot??'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const ocrScript=externalResourcePath(path.join(root,'plugins/ghostmetal-workbench/documents/windows-ocr.ps1'));
  const ocr=await execute(powershell,['-NoProfile','-NonInteractive','-InputFormat','None','-ExecutionPolicy','Bypass','-File',ocrScript,'-ImagePath','unused','-Capabilities'],
   {windowsHide:true,timeout:30000,env:process.env}).catch(error=>{if(error.code===1&&error.stdout)return error;throw error;});
  const ocrResult=JSON.parse(ocr.stdout.replace(/^\uFEFF/,''));windowsOcrCapability=ocrResult.result??ocrResult;
  assert.equal(windowsOcrCapability.engine,'windows-media-ocr');assert.equal(typeof windowsOcrCapability.available,'boolean');
  const script=externalResourcePath(path.join(root,'plugins/ghostmetal-quality/native-render.ps1'));
  const parser=path.join(home,'parse-powershell.ps1');
  await fs.writeFile(parser,"param([string]$SourcePath)\n$tokens=$null; $errors=$null; $null=[System.Management.Automation.Language.Parser]::ParseFile($SourcePath,[ref]$tokens,[ref]$errors)\n@{errors=@($errors).Count} | ConvertTo-Json -Compress\n");
  const parsed=await execute(powershell,['-NoProfile','-NonInteractive','-InputFormat','None','-ExecutionPolicy','Bypass','-File',parser,'-SourcePath',script],{windowsHide:true,timeout:30000,env:process.env});
  assert.equal(JSON.parse(parsed.stdout).errors,0);nativeRenderScriptSyntax='parsed-only-no-PowerPoint-execution';
 }
 const pdf=path.join(home,'pdf-fixture.pdf');await fs.writeFile(pdf,syntheticPdf());
 const pdfResult=await extractDocument(pdf,{timeoutMs:20000});
 assert(pdfResult.chunks.some(chunk=>chunk.text.includes('GhostMetal PDF worker 42')),'Packaged PDF worker must extract actual page text');
 const {createWebReader}=await import(pathToFileURL(path.join(root,'plugins/ghostmetal-workbench/web/index.mjs')));
 const web=createWebReader({cacheDir:path.join(home,'web-cache'),stateDir:path.join(home,'web-state'),allowPrivateForTests:true});
 const server=createServer((_req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<html><head><title>GhostMetal worker fixture</title></head><body><main><h1>GhostMetal HTTP worker 42</h1>'+('<p>Public HTML extraction fixture with local synthetic content for the packaged web worker. No account or external service is used in this test.</p>'.repeat(8))+'</main></body></html>');});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const status=await web.status();assert.equal(status.available,true,'Bundled HTTP reader must be usable');
  assert.equal(status.browserInstalled,false,'The test must not download an optional browser');
  const page=await web.fetchPage(`http://127.0.0.1:${server.address().port}/fixture`,{mode:'fast',timeoutMs:20000});
  assert.equal(page.status,'ok',JSON.stringify(page.error));assert(page.text.includes('GhostMetal HTTP worker 42'));
 }finally{await web.close();await new Promise(resolve=>server.close(resolve));}
 return {status:'PACKAGED_EXTERNAL_WORKERS_PASSED',workerFiles:workers.length,pythonDiscovery:'bundled-no-PATH',readinessElapsedMs,nativeCredentialStore,
  documentExtraction:true,qualityOfficeText:true,pdfExtraction:true,httpExtraction:true,russianTextPreserved:true,layaIdentity:true,terraphimCliEntrypoint:true,
  windowsOcrCapability,nativeRenderScriptSyntax,
  semanticWorkerEntryAndIpc:true,semanticModelVerified:false,
  optionalModelsDownloaded:false,optionalBrowserInstalled:false,releaseQualified:false};
}

export async function smokeExternalWorkers(source,targetName){
 const target=nativeTarget(targetName),base=path.join(source,'apps/desktop/.desktop-build/targets',targetName);
 const out=path.join(base,'unsigned-artifacts');
 const app=target.platform==='win32'?path.join(out,'win-unpacked'):target.platform==='linux'?path.join(out,'linux-unpacked'):
  path.join(out,target.arch==='arm64'?'mac-arm64':'mac','GhostMetal Preview.app','Contents');
 const resources=path.join(app,target.platform==='darwin'?'Resources':'resources');
 const electron=target.platform==='win32'?path.join(app,'GhostMetal Preview.exe'):target.platform==='linux'?path.join(app,'ghostmetal-preview'):path.join(app,'MacOS/GhostMetal Preview');
 const home=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'gm-packaged-workers-'));
 try{
  const env={...buildEnvironment(home),ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,NODE_OPTIONS:'',PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'};
  const {stdout}=await execute(electron,[fileURLToPath(import.meta.url),'--inside',path.join(resources,'app.asar/dsh'),path.join(resources,'runtime'),home],
   {windowsHide:true,timeout:300000,maxBuffer:1024*1024,env});
  const result=JSON.parse(stdout);
  assert.equal(result.status,'PACKAGED_EXTERNAL_WORKERS_PASSED');
  await fs.writeFile(path.join(base,'gm-external-workers-smoke.json'),JSON.stringify(result,null,2)+'\n');return result;
 }finally{
  const actual=await fs.realpath(home),temp=await fs.realpath(os.tmpdir());
  if(path.dirname(actual)!==temp||!path.basename(actual).startsWith('gm-packaged-workers-'))throw Error('WORKER_SMOKE_CLEANUP_PATH_MISMATCH');
  await fs.rm(actual,{recursive:true,force:true});
 }
}

if(process.argv[2]==='--inside')console.log(JSON.stringify(await runInsideElectron(process.argv[3],process.argv[4],process.argv[5])));
else if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(await smokeExternalWorkers(path.resolve(process.argv[2]),process.argv[3]),null,2));}
 catch(error){console.error(error);process.exitCode=1;}
}
