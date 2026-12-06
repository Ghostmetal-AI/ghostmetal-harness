import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export async function smokePythonWorkers({runtimeRoot,python}={}){
  const base=await fs.realpath(path.dirname(runtimeRoot));
  const fixture=path.join(base,'.gm-worker-smoke-'+randomUUID()),plugin=path.join(fixture,'plugins/ghostmetal-workbench');
  const state=path.join(fixture,'state');await fs.mkdir(state,{recursive:true});
  for(const file of ['python_dependencies.py','runtime-paths.mjs','cancellation.mjs','documents/document_worker.py','documents/pdf_backend.py','web/index.mjs','web/reader_worker.py','web/worker_state.py']){
    const destination=path.join(plugin,file);await fs.mkdir(path.dirname(destination),{recursive:true});await fs.copyFile(path.join(root,'plugins/ghostmetal-workbench',file),destination);
  }
  const securityDest=path.join(fixture,'plugins/ghostmetal-assurance/security.mjs');
  await fs.mkdir(path.dirname(securityDest),{recursive:true});
  await fs.copyFile(path.join(root,'plugins/ghostmetal-assurance/security.mjs'),securityDest);
  const env={HOME:state,USERPROFILE:state,APPDATA:state,LOCALAPPDATA:state,TEMP:state,TMP:state,TMPDIR:state,PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONUTF8:'1'};
  for(const key of ['SystemRoot','WINDIR','COMSPEC','PATHEXT'])if(process.env[key])env[key]=process.env[key];
  const started=Date.now();let server,reader;
  try{
    const pdf=await promisify(execFile)(python,['-I','-B','-X','utf8',path.join(root,'plugins/ghostmetal-workbench/tests/test_pdf_backend.py')],{env:{...env,GM_PDF_TEST_WORKER:path.join(plugin,'documents/document_worker.py')},windowsHide:true,timeout:150000,maxBuffer:2097152});
    assert.match(pdf.stderr,/Ran 8 tests/);assert.match(pdf.stderr,/\bOK\b/);
    const {createWebReader,Worker}=await import(pathToFileURL(path.join(plugin,'web/index.mjs')).href);
    reader=createWebReader({pythonPath:python,stateDir:path.join(state,'web'),cacheDir:path.join(state,'cache'),allowPrivateForTests:true,
      createWorker:(command,home)=>new Worker(command,home,{launchProcess:(command,args,options)=>spawn(command,args,{...options,env:{...env,GM_WEB_STATE_DIR:home}})})});
    const status=await reader.status();assert.equal(status.available,true,JSON.stringify(status));assert.equal(status.browserAvailable,false);assert.equal(status.browserInstalled,false);
    server=http.createServer((_request,response)=>{response.writeHead(200,{'content-type':'text/html; charset=utf-8'});response.end('<html><title>Fixture</title><main><h1>Локальная проверка</h1><p>Only synthetic public-content fixture.</p><table><tr><td>Marker</td><td>123</td></tr></table></main></html>');});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url=`http://127.0.0.1:${server.address().port}/fixture`;
    const page=await reader.fetchPage(url,{mode:'fast',timeoutMs:15000});assert.equal(page.status,'ok',JSON.stringify(page));assert.match(page.text,/Локальная проверка/);assert.match(page.text,/Marker \| 123/);
    const browser=await reader.fetchPage(url,{mode:'browser',timeoutMs:15000});assert.equal(browser.error?.code,'browser_unavailable',JSON.stringify(browser));
    await reader.close();reader=null;
    return {status:'PYTHON_WORKER_NATIVE_SMOKE_PASSED',pdfTests:8,httpRetrieval:true,browserUnavailableExplicit:true,browserDownloaded:false,modelDownloaded:false,elapsedMs:Date.now()-started,desktopQualified:false};
  }finally{
    await reader?.close();if(server)await new Promise(resolve=>server.close(resolve));
    if(path.dirname(fixture)!==base||!path.basename(fixture).startsWith('.gm-worker-smoke-'))throw Error('WORKER_SMOKE_CLEANUP_SCOPE');
    await fs.rm(fixture,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const receipt=await smokePythonWorkers({runtimeRoot:path.resolve(process.argv[2]),python:path.resolve(process.argv[3])});
  if(process.argv[4])await fs.writeFile(path.resolve(process.argv[4]),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt,null,2));
}
