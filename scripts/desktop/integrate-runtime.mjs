import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {stage} from '../runtime/stage.mjs';
import {verifyCandidate} from '../runtime/profile.mjs';
import {nativeTarget,desktopEnvironment,runDesktopStep} from './build.mjs';
import {smokeGmProfile} from './gm-profile-smoke.mjs';
import {applyCarrierPatches} from './carrier-patches.mjs';
import {applyOfficeAsarCompatibility} from './office-asar-compat.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');

export async function integrateRuntime(source,targetName,id,candidateDirectory){
 const target=nativeTarget(targetName);
 const lock=JSON.parse(await fs.readFile(path.join(ROOT,'upstream.lock.json'),'utf8'));
 const sourceReceipt=JSON.parse(await fs.readFile(path.join(source,'gm-source-patches.json'),'utf8'));
 if(sourceReceipt.upstreamCommit!==lock.commit)throw Error('DESKTOP_SOURCE_IDENTITY_MISMATCH');
 const base=path.join(source,'apps/desktop/.desktop-build/targets',targetName);
 const dsh=path.join(base,'dsh'),original=path.join(base,'dsh-source-reference');
 const tree=await import(pathToFileURL(path.join(source,'apps/desktop/src/runtime-tree.ts')).href);
 const oldDescriptor=await tree.verifyDesktopRuntime(dsh,lock.toolchain.dsh,target);
 // Produce a fresh exact npm closure. No installed runtime, profile or personal
 // state supplies any part of this artifact.
 let staged,checked;
 if(candidateDirectory){
  const candidate=path.resolve(candidateDirectory);
  const root=path.join(ROOT,'.build/runtime');
  if(path.dirname(candidate)!==root)throw Error('DESKTOP_CANDIDATE_OUTSIDE_BUILD');
  checked=await verifyCandidate(candidate);
  if(checked.receipt.status!=='RUNTIME_CANDIDATE_STAGED'||checked.receipt.platform!==target.platform||checked.receipt.arch!==target.arch)throw Error('DESKTOP_CANDIDATE_TARGET_MISMATCH');
  staged={...checked.receipt,directory:candidate};
 }else{
  staged=await stage('desktop-'+id);checked=await verifyCandidate(staged.directory);
 }
 const candidateReceiptSha256=hash(await fs.readFile(path.join(staged.directory,'staging-receipt.json')));
 const hostName='@deepseek-ai/dsh-desktop-host';
 const host=path.join(dsh,'node_modules',hostName);
 const hostManifest=JSON.parse(await fs.readFile(path.join(host,'package.json'),'utf8'));
 if(hostManifest.version!==lock.toolchain.dsh)throw Error('PRIVATE_HOST_VERSION_MISMATCH');
 const hostFiles=oldDescriptor.files.filter(row=>row.path.startsWith('node_modules/'+hostName+'/'));
 if(!hostFiles.some(row=>row.path.endsWith('/lib/index.js'))||!hostFiles.some(row=>row.path.endsWith('/lib/cli.js')))throw Error('PRIVATE_HOST_FILES_MISSING');
 const actualSource=await fs.realpath(source),actualDsh=await fs.realpath(dsh);
 if(!actualDsh.startsWith(actualSource+path.sep)||path.dirname(actualDsh)!==await fs.realpath(base))throw Error('DESKTOP_MOVE_OUTSIDE_SOURCE');
 try{await fs.lstat(original);throw Error('DESKTOP_SOURCE_BACKUP_EXISTS');}catch(error){if(error.code!=='ENOENT')throw error;}
 await fs.rename(actualDsh,original);await fs.mkdir(dsh);
 for(const name of ['node_modules','plugins','skills','agents','package.json','package-lock.json']){
  await fs.cp(path.join(staged.directory,name),path.join(dsh,name),{recursive:true,dereference:true,errorOnExist:true,force:false});
 }
 await fs.cp(path.join(original,'node_modules',hostName),path.join(dsh,'node_modules',hostName),{recursive:true,dereference:true,errorOnExist:true,force:false});
 const gm=path.join(dsh,'gm');await fs.mkdir(gm);
 const carrierPatches=await applyCarrierPatches({source,original,runtime:dsh,evidenceRoot:gm,upstreamCommit:lock.commit});
 const officeAsarCompatibility=await applyOfficeAsarCompatibility({runtime:dsh,evidenceRoot:gm,upstreamCommit:lock.commit});
 const helpers=[];
 for(const name of ['distribution.mjs','gm-defaults.mjs']){
  const bytes=await fs.readFile(path.join(ROOT,'scripts/runtime',name));await fs.writeFile(path.join(gm,name),bytes,{flag:'wx'});helpers.push({file:name,sha256:hash(bytes)});
 }
 const notices=[];
 for(const name of ['LICENSE','THIRD_PARTY_NOTICES.md']){
  const bytes=await fs.readFile(path.join(source,name));const file='upstream-'+name;
  await fs.writeFile(path.join(gm,file),bytes,{flag:'wx'});notices.push({file,sha256:hash(bytes)});
 }
 const qualificationDirectory=process.env.GM_NARB_OUTPUT;
 const sourceElectron=JSON.parse(await fs.readFile(path.join(source,'apps/desktop/node_modules/electron/package.json'),'utf8')).version;
 let narb;
 // Permit already-running, explicitly unqualified 44.7 preview probes to
 // finish. The updated source lock always requires the qualified 44.9.1 path.
 if(!qualificationDirectory&&sourceElectron==='44.7.0'){
  narb={status:'LEGACY_PREVIEW_ONLY',electron:sourceElectron,releaseBlockedBy:'GHSA-jr5w-w6x2-84p9'};
 }else{
 if(!qualificationDirectory||!path.isAbsolute(qualificationDirectory))throw Error('NARB_QUALIFICATION_REQUIRED');
 const qualificationBytes=await fs.readFile(path.join(qualificationDirectory,'qualification.json'));
 const qualification=JSON.parse(qualificationBytes),narbLock=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/narb-source.json'),'utf8'));
 if(sourceElectron!==narbLock.electron)throw Error('NARB_SOURCE_ELECTRON_MISMATCH');
 if(qualification.status!=='EXACT_FINGERPRINT_NATIVE_AND_ELECTRON_TESTS_PASSED'||qualification.target!==targetName||
   qualification.sourceCommit!==narbLock.commit||qualification.electron!==narbLock.electron)throw Error('NARB_QUALIFICATION_IDENTITY_MISMATCH');
 const suffix={win32:'win32-x64-msvc',linux:'linux-x64-gnu',darwin:'darwin-'+target.arch}[target.platform];
 const packageName='node-addon-require-builtin-'+suffix;
 const binary=qualification.binaries?.find(row=>row.package===packageName);
 if(!binary||binary.file!==packageName+'.node')throw Error('NARB_QUALIFIED_BINARY_MISSING');
 const replacement=await fs.readFile(path.join(qualificationDirectory,binary.file));
 if(replacement.length!==binary.bytes||hash(replacement)!==binary.sha256)throw Error('NARB_QUALIFIED_BINARY_HASH_MISMATCH');
 const destination=path.join(dsh,'node_modules',packageName,'prebuilt',suffix+'-napi-v9.node');
 const beforeNarb=await fs.readFile(destination);
 await fs.writeFile(destination,replacement);
 await fs.writeFile(path.join(gm,'narb-qualification.json'),qualificationBytes,{flag:'wx'});
 narb={sourceCommit:narbLock.commit,electron:narbLock.electron,qualificationSha256:hash(qualificationBytes),
  package:packageName,beforeSha256:hash(beforeNarb),afterSha256:binary.sha256,changes:qualification.changes};
 }
 const provenance={schema:1,composition:'pinned-npm-runtime-with-reviewed-overlays-plus-public-source-private-desktop-host',
  upstreamCommit:lock.commit,sourceArchiveSha256:lock.archive.sha256,sourceParity:lock.installedBaseline.sourceParity,
  npmRuntimeLockSha256:staged.runtimePackageLockSha256,runtimeOverlaySha256:staged.overlaySha256,
  runtimeCandidate:{id:checked.receipt.candidate,receiptSha256:candidateReceiptSha256},
  privateHost:{package:hostName,version:hostManifest.version,files:hostFiles},helpers,notices,narb,carrierPatches,officeAsarCompatibility,
  personalProfilesIncluded:false,personalHistoryIncluded:false,personalAttachmentsIncluded:false,
  plugins:checked.receipt.plugins,sourceAssets:checked.receipt.sourceAssets,sourcePatches:sourceReceipt.changes};
 await fs.writeFile(path.join(gm,'provenance.json'),JSON.stringify(provenance,null,2)+'\n');
 // electron-builder normalizes package manifests. Seal the bytes it will ship,
 // never the earlier candidate inventory or an assumed immutable version.
 const {prepareRuntimeManifests}=await import(pathToFileURL(path.join(source,'apps/desktop/scripts/prepare-runtime-manifests.ts')).href);
 await prepareRuntimeManifests(dsh);
 const sharedNames=oldDescriptor.sharedPackages.map(pkg=>pkg.name);
 for(const extra of ['@napi-rs/keyring','undici'])if(!sharedNames.includes(extra))sharedNames.push(extra);
 const descriptor=await tree.writeDesktopRuntimeAsync(dsh,oldDescriptor.release,sharedNames,target);
 await tree.verifyDesktopRuntime(dsh,lock.toolchain.dsh,target);
 const {smokePreparedRuntime}=await import(pathToFileURL(path.join(source,'apps/desktop/scripts/smoke-prepared-runtime.ts')).href);
 const electron=path.join(base,'electron',process.platform==='win32'?'electron.exe':process.platform==='linux'?'electron':'Electron.app/Contents/MacOS/Electron');
 await smokePreparedRuntime(dsh,electron,path.join(base,'runtime'),descriptor);
 const gmProfile=await smokeGmProfile({source,root:dsh,node:electron,resourcesRuntime:path.join(base,'runtime')});
 await tree.verifyDesktopRuntime(dsh,lock.toolchain.dsh,target);
 const buildEvidence=path.resolve(ROOT,'.build/desktop',id);
 if(path.dirname(buildEvidence)!==path.join(ROOT,'.build/desktop'))throw Error('DESKTOP_EVIDENCE_PATH_MISMATCH');
 await fs.mkdir(buildEvidence,{recursive:true});
 const officeAsarOutput=path.join(buildEvidence,'office-asar-compat');
 await runDesktopStep(process.execPath,[path.join(ROOT,'scripts/desktop/office-asar-smoke.mjs'),
  '--source',source,'--runtime',original,'--electron',electron,'--output',officeAsarOutput],
  {cwd:ROOT,env:desktopEnvironment(source,path.join(ROOT,'packaging/toolchain/node_modules/.bin'),lock,target),
   log:path.join(buildEvidence,'office-asar-compat.log'),timeoutMs:120000});
 const officeAsarResult=JSON.parse(await fs.readFile(path.join(officeAsarOutput,'result.json')));
 if(officeAsarResult.status!=='OFFICE_ASAR_COMPATIBILITY_PASSED')throw Error('DESKTOP_OFFICE_ASAR_COMPATIBILITY_FAILED');
 const themeOutput=path.join(buildEvidence,'theme-render');
 await runDesktopStep(process.execPath,[path.join(ROOT,'scripts/desktop/theme-render-smoke.mjs'),
  '--source',source,'--plugin-root',dsh,'--electron',electron,'--output',themeOutput],
  {cwd:ROOT,env:desktopEnvironment(source,path.join(ROOT,'packaging/toolchain/node_modules/.bin'),lock,target),
   log:path.join(buildEvidence,'theme-render.log'),timeoutMs:120000});
 const themeResult=JSON.parse(await fs.readFile(path.join(themeOutput,'result.json')));
 if(themeResult.status!=='OFFLINE_NATIVE_THEME_RENDER_PASSED')throw Error('DESKTOP_THEME_RENDER_FAILED');
 const imagePickerOutput=path.join(buildEvidence,'image-picker-render');
 await runDesktopStep(process.execPath,[path.join(ROOT,'scripts/desktop/image-picker-smoke.mjs'),
  '--source',source,'--plugin-root',dsh,'--electron',electron,'--output',imagePickerOutput],
  {cwd:ROOT,env:desktopEnvironment(source,path.join(ROOT,'packaging/toolchain/node_modules/.bin'),lock,target),
   log:path.join(buildEvidence,'image-picker-render.log'),timeoutMs:120000});
 const imagePickerResult=JSON.parse(await fs.readFile(path.join(imagePickerOutput,'result.json')));
 if(imagePickerResult.status!=='OFFLINE_NATIVE_IMAGE_PICKER_PASSED')throw Error('DESKTOP_IMAGE_PICKER_RENDER_FAILED');
 const additionalRenderChecks={};
 for(const [name,helper,expected,extra] of [
  ['next-prompt','scripts/desktop/next-prompt-render-smoke.mjs','OFFLINE_NATIVE_NEXT_PROMPT_RENDER_PASSED',[]],
  ['composer-dock','scripts/desktop/next-prompt-render-smoke.mjs','OFFLINE_NATIVE_NEXT_PROMPT_RENDER_PASSED',['--composite-dock']],
  ['module-settings','tests/ui/module-settings-render-smoke.mjs','OFFLINE_MODULE_SETTINGS_RENDER_PASSED',[]],
 ]){
  const output=path.join(buildEvidence,name+'-render');
  await runDesktopStep(process.execPath,[path.join(ROOT,helper),'--source',source,'--plugin-root',dsh,
   '--style-root',path.join(source,'packages/client/ui-theme/src/styles'),'--electron',electron,'--output',output,...extra],
   {cwd:ROOT,env:desktopEnvironment(source,path.join(ROOT,'packaging/toolchain/node_modules/.bin'),lock,target),
    log:path.join(buildEvidence,name+'-render.log'),timeoutMs:120000});
  const result=JSON.parse(await fs.readFile(path.join(output,'result.json')));
  if(result.status!==expected)throw Error('DESKTOP_'+name.toUpperCase().replaceAll('-','_')+'_RENDER_FAILED');
  additionalRenderChecks[name]={status:result.status,electron:result.electron,phases:result.phases.length,
   checks:result.phases.reduce((n,p)=>n+p.checks.length,0)};
 }
 const result={schema:1,status:'GM_DESKTOP_RUNTIME_NATIVE_SMOKE_PASSED',provenanceSha256:hash(await fs.readFile(path.join(gm,'provenance.json'))),
  descriptorSha256:hash(await fs.readFile(path.join(dsh,'desktop-runtime.json'))),gmProfile,officeAsarCompatibility:officeAsarResult,
  themeRender:{status:themeResult.status,electron:themeResult.electron,checks:themeResult.phases.reduce((n,p)=>n+p.checks.length,0)},
  imagePickerRender:{status:imagePickerResult.status,electron:imagePickerResult.electron,phases:imagePickerResult.phases.length,
   checks:imagePickerResult.phases.reduce((n,p)=>n+p.checks.length,0)},
  additionalRenderChecks,
  desktopUILaunched:false,releaseQualified:false};
 await fs.writeFile(path.join(base,'gm-integration.json'),JSON.stringify(result,null,2)+'\n');return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{console.log(JSON.stringify(await integrateRuntime(path.resolve(process.argv[2]),process.argv[3],process.argv[4],process.argv[5]),null,2));}catch(error){console.error(error);process.exitCode=1;}}
