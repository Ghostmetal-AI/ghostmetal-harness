import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {nativeTarget} from './build.mjs';
import {smokeGmProfile} from './gm-profile-smoke.mjs';
export async function smoke(source,targetName){
 const target=nativeTarget(targetName),base=path.join(source,'apps/desktop/.desktop-build/targets',targetName);
 const artifacts=path.join(base,'unsigned-artifacts');
 const app=target.platform==='win32'?path.join(artifacts,'win-unpacked'):target.platform==='linux'?path.join(artifacts,'linux-unpacked'):
  path.join(artifacts,target.arch==='arm64'?'mac-arm64':'mac','GhostMetal Preview.app','Contents');
 const resources=path.join(app,target.platform==='darwin'?'Resources':'resources');
 const executable=target.platform==='win32'?path.join(app,'GhostMetal Preview.exe'):target.platform==='linux'?path.join(app,'ghostmetal-preview'):path.join(app,'MacOS','GhostMetal Preview');
 const {readDesktopRuntime,verifyDesktopRuntime}=await import(pathToFileURL(path.join(source,'apps/desktop/src/runtime-tree.ts')).href);
 const descriptor=readDesktopRuntime(path.join(base,'dsh'));
 await verifyDesktopRuntime(path.join(base,'dsh'),descriptor.release.version,target);
 const {smokePreparedRuntime}=await import(pathToFileURL(path.join(source,'apps/desktop/scripts/smoke-prepared-runtime.ts')).href);
 await smokePreparedRuntime(path.join(resources,'app.asar','dsh'),executable,path.join(resources,'runtime'),descriptor);
 const gmProfile=await smokeGmProfile({source,root:path.join(resources,'app.asar','dsh'),node:executable,resourcesRuntime:path.join(resources,'runtime')});
 const result={schema:1,status:'PACKAGED_NATIVE_RUNTIME_SMOKE_PASSED',target:targetName,scope:'upstream payload and real ASAR GM fresh profile/Host smoke; not interactive GUI or key-login acceptance',gmProfile,
  executable,path:app,signed:false,desktopUIAcceptance:false,updateRollbackVerified:false,releaseQualified:false};
 await fs.writeFile(path.join(base,'gm-packaged-smoke.json'),JSON.stringify(result,null,2)+'\n');return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{console.log(JSON.stringify(await smoke(path.resolve(process.argv[2]),process.argv[3]),null,2));}catch(error){console.error(error);process.exitCode=1;}}
