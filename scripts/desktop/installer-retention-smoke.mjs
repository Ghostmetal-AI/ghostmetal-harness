import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {parseArgs} from 'node:util';
import {patchInstallerRetention,retainedUninstallSource,patchInstallerEntry,retentionNotices} from './installer-retention.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const quote=s=>s.replaceAll('$','$$').replaceAll('"','$\\"');
async function run(file,args,options={}) {
 return await new Promise((resolve,reject)=>{
  const child=spawn(file,args,{...options,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';
  const timer=setTimeout(()=>{child.kill();reject(new Error('RETENTION_FIXTURE_TIMEOUT'));},30000);
  child.stdout.on('data',b=>{output+=b;if(output.length>128000)child.kill();});
  child.stderr.on('data',b=>{output+=b;if(output.length>128000)child.kill();});
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.on('close',code=>{clearTimeout(timer);code===0?resolve(output):reject(new Error('RETENTION_FIXTURE_EXIT_'+code+': '+output.slice(-5000)));});
 });
}

export async function runInstallerRetentionSmoke({makensis,nsisDir,source,output}) {
 if(process.platform!=='win32')throw new Error('RETENTION_FIXTURE_REQUIRES_WINDOWS');
 for(const p of [makensis,nsisDir,source,output])if(!path.isAbsolute(p))throw new Error('RETENTION_FIXTURE_ABSOLUTE_PATH_REQUIRED');
 await fs.mkdir(output,{recursive:false}); // Never reuse or clean an existing test directory.
 const before=await fs.readFile(path.join(source,'apps/desktop/installer/uninstall.nsh'));
 const patched=before.equals(Buffer.from(retainedUninstallSource))?retainedUninstallSource:patchInstallerRetention(before);
 const entry=patchInstallerEntry('!macro customUnInstall\n  Call un.CleanData\n!macroend\n');
 const functionFile=path.join(output,'retained-uninstall.nsh');
 await fs.writeFile(functionFile,patched,{flag:'wx'});
 const cases=[];
 for(const kind of ['no-home-environment','custom-home-environment']) {
  const root=path.join(output,kind);await fs.mkdir(root);
  const profiles=[path.join(root,'electron','harness'),path.join(root,'external-harness')];
  const snapshots=[];
  for(const profile of profiles){
   await fs.mkdir(path.join(profile,'attachments'),{recursive:true});
   for(const [name,body]of [['session.jsonl','{"type":"synthetic-history"}\n'],['attachments/fixture.txt','synthetic attachment'],['credentials-fixture.txt','synthetic non-secret marker']]){
    const file=path.join(profile,name);await fs.writeFile(file,body,{flag:'wx'});snapshots.push({file,sha256:sha(Buffer.from(body))});
   }
  }
  const installer=path.join(root,'fixture.exe'),uninstaller=path.join(root,'uninstall.exe'),done=path.join(root,'completed.txt');
  const script=`Unicode true
Name "GhostMetal Retention Fixture"
OutFile "${quote(installer)}"
RequestExecutionLevel user
SilentInstall silent
!include "MUI2.nsh"
${entry}
!insertmacro customUnWelcomePage
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"
LangString INSTALLER_PROFILE_RETAINED \${LANG_ENGLISH} "${quote(retentionNotices.en_US)}"
LangString INSTALLER_PROFILE_RETAINED \${LANG_RUSSIAN} "${quote(retentionNotices.ru_RU)}"
!include "${quote(functionFile)}"
Section
 WriteUninstaller "${quote(uninstaller)}"
SectionEnd
Section "Uninstall"
 !insertmacro customUnInstall
 FileOpen $0 "${quote(done)}" w
 FileWrite $0 "retention callback completed"
 FileClose $0
SectionEnd
`;
  const scriptFile=path.join(root,'fixture.nsi');await fs.writeFile(scriptFile,script,{flag:'wx'});
  const env={...process.env,NSISDIR:nsisDir};delete env.DSH_HOME;delete env.GM_PREVIEW_HOME;
  if(kind==='custom-home-environment'){env.DSH_HOME=profiles[1];env.GM_PREVIEW_HOME=profiles[1];}
  const compile=await run(makensis,['/V3',scriptFile],{cwd:root,env});
  await fs.writeFile(path.join(root,'compile.log'),compile,{flag:'wx'});
  await run(installer,['/S'],{cwd:root,env});
  await run(uninstaller,['/S','_?='+root],{cwd:root,env});
  if(await fs.readFile(done,'utf8')!=='retention callback completed')throw new Error('RETENTION_CALLBACK_NOT_EXECUTED');
  for(const row of snapshots)if(sha(await fs.readFile(row.file))!==row.sha256)throw new Error('RETENTION_FIXTURE_DATA_CHANGED');
  cases.push({name:kind,compiled:true,uninstallerExecuted:true,callbackCompleted:true,syntheticFilesPreserved:snapshots.length,uninstallerSha256:sha(await fs.readFile(uninstaller))});
 }
 const receipt={schema:1,status:'NATIVE_NSIS_RETENTION_FIXTURE_PASSED',makensisSha256:sha(await fs.readFile(makensis)),retentionSourceSha256:sha(Buffer.from(patched)),cases,registryWrites:false,shortcutWrites:false,productInstallExecuted:false,realProfileTouched:false,visualWelcomeVerified:false,releaseQualified:false};
 await fs.writeFile(path.join(output,'result.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
 return receipt;
}
if(import.meta.main){const{values}=parseArgs({options:{makensis:{type:'string'},'nsis-dir':{type:'string'},source:{type:'string'},output:{type:'string'}}});console.log(JSON.stringify(await runInstallerRetentionSmoke({makensis:values.makensis,nsisDir:values['nsis-dir'],source:values.source,output:values.output})));}
