// Resolver regression under real Electron ASAR; synthetic manifests, no conversion/network.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {officeEngineRegion,patchOfficeModule,OFFICE_ASAR_COMPAT} from './office-asar-compat.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'),run=promisify(execFile),file=fileURLToPath(import.meta.url);
const argument=name=>{const i=process.argv.indexOf(name);if(i<0||!process.argv[i+1])throw Error('Missing '+name);return path.resolve(process.argv[i+1]);};

if(process.argv.includes('--inside')){
 assert.equal(process.versions.electron,OFFICE_ASAR_COMPAT.observedElectronVersion);
 if(process.platform!=='win32')assert(process.getuid()>0,'Real permission checks require non-root execution');
 const root=argument('--fixture'),checks=[];
 const add=(name,pass)=>{assert(pass,name);checks.push({name,pass:true});};
 async function outcome(variant,kind){const m=await import(pathToFileURL(path.join(root,kind+'.asar',variant+'.mjs')));try{return {backend:(await m.resolveEngine(undefined,undefined,{platform:'linux',arch:'x64',report:()=>({header:{glibcVersionRuntime:'2.36'}})})).backend};}catch(e){return {error:e.message,code:e.code};}}
 const before=await outcome('before','wasm'),after=await outcome('after','wasm');
 add('old missing native ASAR entry reproduces false incomplete-package failure',/incomplete/.test(before.error??''));
 add('patched missing native selects installed WASM',after.backend==='wasm');
 for(const v of ['before','after']){
  add(v+' present valid native remains selected',(await outcome(v,'native')).backend==='native');
  add(v+' existing incomplete native remains rejected',/incomplete/.test((await outcome(v,'incomplete')).error??''));
  add(v+' invalid native manifest remains rejected',/incompatible|incomplete/.test((await outcome(v,'invalid')).error??''));
 }
 const missing=await outcome('after','missing-wasm');
 add('patched missing WASM remains rejected',missing.code==='MODULE_NOT_FOUND');
 const probe=await import(pathToFileURL(path.join(root,'wasm.asar','after.mjs')));
 for(const [kind,from,name] of [
  ['corrupt ASAR',path.join(root,'corrupt.asar','probe.mjs'),'@fixture/missing'],
  ...(process.platform==='win32'?[]:[['non-root permission',path.join(root,'denied','probe.mjs'),'@fixture/missing']]),
 ]){
  const real=createRequire(from),candidate=path.join(real.resolve.paths(name)[0],name);
  const {lstatSync}=await import('node:fs');let original,actual;
  try{lstatSync(candidate);}catch(e){original=e;}
  try{probe.existsAt(name,from);}catch(e){actual=e;}
  add(kind+' original failure observed',!!original&&original.code!=='ENOENT');
  if(kind==='non-root permission')add('POSIX permission failure is exactly EACCES',original.code==='EACCES');
  add(kind+' original error preserved',actual?.code===original.code&&actual?.message===original.message);
 }
 console.log(JSON.stringify({status:'OFFICE_ASAR_COMPATIBILITY_PASSED',electron:process.versions.electron,platform:process.platform,checks,permissionCheck:process.platform==='win32'?'not_applicable_POSIX_mode_bits':'real_nonroot_EACCES_preserved',scope:'Pinned actual engine resolver and filesystem operations, synthetic Linux host/manifests/assets; full Office conversion is a separate packaged gate.',networkRequests:0}));
}else{
 const source=argument('--source'),runtime=argument('--runtime'),electron=argument('--electron'),output=argument('--output');
 await fs.mkdir(output);const fixture=path.join(output,'fixture');await fs.mkdir(fixture);
 const require=createRequire(path.join(source,'apps/desktop/package.json'));
 const builder=createRequire(require.resolve('electron-builder/package.json'));
 const asarRequire=createRequire(builder.resolve('app-builder-lib/package.json'));
 const {createPackageWithOptions}=await import(pathToFileURL(asarRequire.resolve('@electron/asar')));
 const bytes=await fs.readFile(path.join(runtime,'node_modules',OFFICE_ASAR_COMPAT.package,'lib/index.js'));
 const regions={before:officeEngineRegion(bytes,'lib/index.js'),after:officeEngineRegion(patchOfficeModule(bytes,'lib/index.js'),'lib/index.js')};
 const cli=await fs.readFile(path.join(runtime,'node_modules',OFFICE_ASAR_COMPAT.package,'lib/cli.js'));
 assert.equal(officeEngineRegion(cli,'lib/cli.js'),regions.before,'Index and CLI must share the tested resolver');
 assert.equal(officeEngineRegion(patchOfficeModule(cli,'lib/cli.js'),'lib/cli.js'),regions.after,'Index and CLI must share the patched resolver');
 const prefix="import {createRequire} from 'node:module';import {lstatSync,statSync} from 'node:fs';import {readFile,stat} from 'node:fs/promises';import {join,dirname,resolve,relative,isAbsolute,sep} from 'node:path';\n";
 const suffix="\nexport {resolveEngine};export function existsAt(name,from){return Function('require','join','lstatSync','name','return ('+installedPackageExists.toString()+')(name)')(createRequire(from),join,lstatSync,name);}\n";
 async function engine(root,target,{invalid=false}={}){
  const native=target!=='wasm',version=native?'0.1.1':OFFICE_ASAR_COMPAT.version,dir=path.join(root,'node_modules','@deepseek-ai','libreoffice-kit-'+target);
  await fs.mkdir(path.join(dir,'program'),{recursive:true});
  await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name:'@deepseek-ai/libreoffice-kit-'+target,version:invalid?'0.0.0':version}));
  const fields=native?{kind:'native',executable:'program/fixture',programDirectory:'program',glibcMinimum:'2.17'}:{kind:'wasm',loader:'loader',wasm:'wasm',data:'data',metadata:'metadata',programDirectory:'program'};
  await fs.writeFile(path.join(dir,'prebuilds.json'),JSON.stringify({schemaVersion:1,version,status:'built',platform:target,engine:fields}));
  for(const name of native?['program/fixture']:['loader','wasm','data','metadata'])await fs.writeFile(path.join(dir,name),'synthetic resolver asset',{mode:native?0o755:0o644});
 }
 for(const kind of ['wasm','native','incomplete','invalid','missing-wasm']){
  const root=path.join(fixture,kind);await fs.mkdir(root);
  for(const [name,region]of Object.entries(regions))await fs.writeFile(path.join(root,name+'.mjs'),prefix+region+suffix);
  if(kind!=='missing-wasm')await engine(root,'wasm');
  if(kind==='native'||kind==='invalid')await engine(root,'linux-x64-glibc',{invalid:kind==='invalid'});
  if(kind==='incomplete')await fs.mkdir(path.join(root,'node_modules/@deepseek-ai/libreoffice-kit-linux-x64-glibc'),{recursive:true});
  await createPackageWithOptions(root,path.join(fixture,kind+'.asar'),{});
 }
 await fs.writeFile(path.join(fixture,'corrupt.asar'),Buffer.from('invalid archive fixture'));
 const denied=path.join(fixture,'denied');await fs.mkdir(path.join(denied,'node_modules'),{recursive:true});if(process.platform!=='win32')await fs.chmod(denied,0);
 try{
  const result=await run(electron,[file,'--inside','--fixture',fixture],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
  const receipt=JSON.parse(result.stdout.trim());assert.equal(receipt.status,'OFFICE_ASAR_COMPATIBILITY_PASSED');
  receipt.beforeModuleSha256=sha(bytes);receipt.beforeRegionSha256=sha(regions.before);receipt.afterRegionSha256=sha(regions.after);
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify({status:receipt.status,checks:receipt.checks.length}));
 }finally{if(process.platform!=='win32')await fs.chmod(denied,0o700);}
}
