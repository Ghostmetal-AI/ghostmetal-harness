import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {nativeTarget,runDesktopStep} from './build.mjs';
import {buildEnvironment} from '../runtime/npm.mjs';
import {stageVerifiedNarbReuse} from './reuse-narb.mjs';
import {narbCompilerPathMap,verifyNarbPathMapping,patchNarbBuildForPathMap} from './narb-path-map.mjs';
import {stageElectronDirectory} from './stage-electron.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const target=nativeTarget(process.env.BUILD_TARGET);
const source=path.resolve(process.env.GM_NARB_SOURCE??path.join(root,'.build/narb-source'));
const output=path.resolve(process.env.GM_NARB_OUTPUT??path.join(root,'.build/narb',process.env.BUILD_TARGET));
await fs.mkdir(output,{recursive:true});
const lock=JSON.parse(await fs.readFile(path.join(root,'packaging/narb-source.json'),'utf8'));
if(execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==lock.commit)throw Error('NARB_SOURCE_COMMIT_MISMATCH');
const hash=b=>createHash('sha256').update(b).digest('hex');
const changes=[];
for(const [file,expected]of Object.entries(lock.files)){
 let text=(await fs.readFile(path.join(source,file),'utf8')).replaceAll('\r\n','\n');
 if(hash(text)!==expected)throw Error('NARB_SOURCE_PREIMAGE_MISMATCH: '+file);
 if(file.endsWith('runtime_profile.cc')){
  text=text.replace('std::array<ElectronProfileSpec, 4>','std::array<ElectronProfileSpec, 5>');
  const before='    {"45.0.0-alpha.6",';
  if(text.split(before).length!==2)throw Error('NARB_PATCH_CONTEXT');
  text=text.replace(before,'    {"44.9.1", 24, 22, 0, "15.2.124.43-electron.0",\n     "electron-44.9.1 tagged default=0"},\n'+before);
 }else if(file.endsWith('runtime_profile_selftest.cc')){
  text=text.replace('int main() {',`int main() {
  ExpectProfile("Electron 44.9.1 exact fingerprint", {24,22,0,"15.2.124.43-electron.0"}, narb::EmbedderDataAbi::kTagged,0,"electron-44.9.1 tagged default=0");
  ExpectUnsupported("Electron 44.9.1 wrong Node patch",{24,22,1,"15.2.124.43-electron.0"});
  ExpectUnsupported("Electron 44.9.1 wrong V8 patch",{24,22,0,"15.2.124.44-electron.0"});`);
 }else if(file==='scripts/build.ts'){
  // Keep the previously qualified Windows source-change list byte-identical.
  if(process.platform!=='linux')continue;
  text=patchNarbBuildForPathMap(text);
 }else text=text.replace('export const electronReleaseCatalog = new ElectronReleaseCatalog([',`export const electronReleaseCatalog = new ElectronReleaseCatalog([
  new ElectronRelease('44.9.1','electron-44-9',['win32-x64-msvc','linux-x64-gnu','darwin-arm64','darwin-x64']),`);
 await fs.writeFile(path.join(source,file),text);changes.push({file,beforeSha256:expected,afterSha256:hash(text)});
}
const pathMapping=narbCompilerPathMap(source);
const compileEnvironment={...buildEnvironment(output),...pathMapping.environment};
for(const key of ['CC','CXX','CMAKE_GENERATOR','VCINSTALLDIR','VSINSTALLDIR','WindowsSdkDir','WindowsSDKVersion','INCLUDE','LIB','LIBPATH','GYP_MSVS_VERSION','PYTHON','npm_config_python']){
 if(process.env[key])compileEnvironment[key]=process.env[key];
}
for(const file of ['.npmrc.empty','.npmrc.global.empty'])await fs.writeFile(path.join(output,file),'');
const env={...compileEnvironment,NARB_BACKEND:'napi',NARB_BUILD_OUTPUT:'prebuild',NARB_DISABLE_LOCAL_BUILD:'1',
 NARB_NATIVE_CACHE_DIR:path.join(output,'native-cache'),NARB_ELECTRON_VERSIONS:lock.electron,
 electron_config_cache:path.join(root,'.build/desktop-cache/downloads')};
delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
const pnpm=path.join(root,'packaging/narb-toolchain/node_modules/pnpm/bin/pnpm.cjs');
const require=createRequire(path.join(source,'package.json'));
const electronRequire=createRequire(path.join(root,'packaging/electron-candidate/package.json'));
const electronPackage=path.dirname(electronRequire.resolve('electron/package.json'));
let count=0;
const step=(label,args,extra={})=>runDesktopStep(process.execPath,args,{cwd:source,env:{...env,...extra},
 log:path.join(output,String(++count).padStart(2,'0')+'-'+label+'.log'),timeoutMs:600000});
const receipt={schema:1,target:process.env.BUILD_TARGET,sourceCommit:lock.commit,changes,electron:lock.electron,pathMapping:pathMapping.receipt,status:'PREPARING',releaseQualified:false};
try{
 // Current Electron defers its binary download until require('electron').
 // Run that stage explicitly so a stalled GET has its own bounded deadline.
 await runDesktopStep(process.execPath,[path.join(electronPackage,'install.js')],{cwd:source,env,
  log:path.join(output,'00-electron-install.log'),timeoutMs:300000});
 const executable=electronRequire('electron');
 // An inherited low integrity label on a checkout prevents Chromium from
 // creating its sandbox window station. Stage new, hash-checked files in the
 // build's native temporary tree; keep the sandbox and Electron tests intact.
 env.ELECTRON_EXECUTABLE=target.platform==='win32'
  ?await stageElectronDirectory(path.dirname(executable),path.join(path.dirname(source),'qualification-electron'))
  :executable;
 const reuse=process.env.GM_NARB_REUSE_DIRECTORY;
 if(reuse){
  if(process.env.GM_DESKTOP_PACKAGE_MODE!=='directory'||!path.isAbsolute(reuse))throw Error('NARB_REUSE_REQUIRES_EXPLICIT_UNPACKED_PREVIEW');
  receipt.reusedNativeEvidence=await stageVerifiedNarbReuse({source,output,directory:reuse,target:process.env.BUILD_TARGET,lock,changes});
 }
 await step('types',[pnpm,'run','build:ts']);
 for(const family of ['require-builtin','internal-loader']){
  if(!reuse)await step('build-'+family,[pnpm,'run','build:native'],{NARB_PRODUCT:family});
  await step('node-'+family,['test/backend.test.js'],{NARB_PRODUCT:family,NARB_EXPECTED_PRODUCT:family,NARB_EXPECTED_BACKEND:'napi'});
 }
 if(!reuse){
 // Use node-gyp's native compiler discovery on every platform, including MSVC.
 const probe=path.join(source,'build/gm-profile-test');await fs.mkdir(probe,{recursive:true});
 const src=path.join(source,'packages/native/src');
 const relative=file=>path.relative(probe,file).replaceAll('\\','/');
 await fs.writeFile(path.join(probe,'binding.gyp'),JSON.stringify({targets:[{target_name:'profile_test',type:'executable',
  sources:[path.join(src,'debug_trace.cc'),path.join(src,'runtime_context/embedder_data.cc'),path.join(src,'runtime_context/runtime_profile.cc'),path.join(source,'test/runtime_profile_selftest.cc')].map(relative),
  include_dirs:[relative(src)],defines:['NAPI_VERSION=9','NARB_BACKEND=1','NARB_PRODUCT=2'],cflags_cc:['-std=c++17'],
  xcode_settings:{CLANG_CXX_LANGUAGE_STANDARD:'c++17'},msvs_settings:{VCCLCompilerTool:{AdditionalOptions:['/std:c++17']}}}]}));
 await step('profile-build',[require.resolve('node-gyp/bin/node-gyp.js'),'rebuild','--directory',probe]);
 await runDesktopStep(path.join(probe,'build/Release/profile_test'+(process.platform==='win32'?'.exe':'')),[],{cwd:source,env,log:path.join(output,'profile-test.log'),timeoutMs:60000});
 }
 await step('electron-main',['scripts/test-electron.mjs']);
 if(receipt.reusedNativeEvidence)receipt.reusedNativeEvidence.localNodeAndElectronTests='passed';
 const suffix={win32:'win32-x64-msvc',linux:'linux-x64-gnu',darwin:'darwin-'+process.arch}[process.platform];
 receipt.binaries=[];
 for(const family of ['require-builtin','internal-loader']){
  const name='node-addon-'+family+'-'+suffix;
  const input=path.join(source,'packages',family,suffix,'prebuilt',suffix+'-napi-v9.node');
  const bytes=await fs.readFile(input),file=name+'.node';verifyNarbPathMapping(bytes,source);await fs.writeFile(path.join(output,file),bytes);
  receipt.binaries.push({package:name,file,bytes:bytes.length,sha256:hash(bytes)});
 }
 receipt.status='EXACT_FINGERPRINT_NATIVE_AND_ELECTRON_TESTS_PASSED';
}catch(error){receipt.status='FAILED';receipt.error=error.message;throw error;}
finally{await fs.writeFile(path.join(output,'qualification.json'),JSON.stringify(receipt,null,2)+'\n');}
