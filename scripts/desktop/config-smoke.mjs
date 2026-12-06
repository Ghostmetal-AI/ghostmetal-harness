import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

export async function verifyBuilderConfigurations(source){
 const app=path.join(source,'apps/desktop'),require=createRequire(path.join(app,'package.json'));
 const {validateConfiguration}=require('app-builder-lib/out/util/config/config.js');
 const {FileMatcher}=require('app-builder-lib/out/fileMatcher.js');
 const {createElectronBuilderConfig}=await import(pathToFileURL(path.join(app,'scripts/electron-builder-config.mjs')));
 const logger={isEnabled:false,add(){}};const targets=[];
 for(const [platform,arch]of [['win32','x64'],['linux','x64'],['darwin','arm64'],['darwin','x64']]){
  const config=createElectronBuilderConfig({DSH_DESKTOP_UNSIGNED:'1',DSH_DESKTOP_APP_ID:'io.ghostmetal.desktop.preview',
   DSH_DESKTOP_TARGET_PLATFORM:platform,DSH_DESKTOP_TARGET_ARCH:arch},platform,arch);
  await validateConfiguration(config,logger);
  assert.equal(config.extraMetadata.name,'ghostmetal-preview');assert.equal(config.extraMetadata.author?.name,'GhostMetal');assert.equal(config.productName,'GhostMetal Preview');
  assert.equal(config.deb.packageName,'ghostmetal-preview');assert.equal(config.linux.executableName,'ghostmetal-preview');
  assert.equal(config.publish,null);
  if(platform==='darwin'){
   const signIgnore=(config.mac?.signIgnore??[]).map(pattern=>new RegExp(pattern));
   const sample='/app/GhostMetal Preview.app/Contents/Resources/runtime/gm-python-workers/site-packages/pypdfium2_raw/libpdfium.dylib';
   assert(signIgnore.some(re=>re.test(sample)),'mac.signIgnore must preserve hash-verified runtime/gm-python-workers');
  }
  const filter=new FileMatcher(app,'unused',x=>x,config.asarUnpack).createFilter();
  for(const relative of ['ghostmetal-laya/worker.py','ghostmetal-workbench/documents/document_worker.py','ghostmetal-assurance/third_party/terraphim/binary-pins.json']){
   assert(filter(path.join(app,'.desktop-build/targets/win-x64/dsh/plugins',relative),{isDirectory:()=>false}),'External resource must be unpacked: '+relative);
  }
  // Prove the gate rejects the placement that broke every package target.
  await assert.rejects(validateConfiguration({...config,linux:{...config.linux,packageName:'invalid-placement'}},logger));
  targets.push({platform,arch,schema:true,identity:true,externalResources:true});
 }
 return {status:'REAL_BUILDER_CONFIGURATIONS_PASSED',targets,scope:'configuration schemas and matchers; not native package execution'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 console.log(JSON.stringify(await verifyBuilderConfigurations(path.resolve(process.argv[2]))));
}
