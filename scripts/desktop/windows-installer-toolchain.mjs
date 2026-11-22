import fs from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';

export const WINDOWS_INSTALLER_TOOLCHAIN = Object.freeze(JSON.parse(readFileSync(new URL('../../packaging/windows-installer-toolchain.json',import.meta.url),'utf8')));
const hash=b=>createHash('sha256').update(b).digest('hex');
const order=(a,b)=>a.file<b.file?-1:a.file>b.file?1:0;
const notice='gm-toolchain-inventory.json';
function absolute(value){if(typeof value!=='string'||!path.isAbsolute(value))throw Error('ABSOLUTE_TOOLCHAIN_PATH_REQUIRED');return path.resolve(value);}
function safeName(value){return typeof value==='string'&&!path.isAbsolute(value)&&!value.includes('\\')&&!value.includes(':')&&!value.split('/').some(x=>!x||x==='.'||x==='..');}

/** Bind the entire compiler (headers/libraries too), not just clang.exe. */
export async function verifyPinnedTree(directory,pin){
 absolute(directory);const stat=await fs.lstat(directory);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('TOOLCHAIN_ROOT_NOT_REGULAR_DIRECTORY');
 const rows=[];
 async function walk(relative=''){
  for(const entry of await fs.readdir(path.join(directory,relative),{withFileTypes:true})){
   const name=relative?relative+'/'+entry.name:entry.name;
   if(!safeName(name)||entry.isSymbolicLink())throw Error('TOOLCHAIN_UNSAFE_ENTRY');
   if(entry.isDirectory())await walk(name);
   else if(entry.isFile()){
    const bytes=await fs.readFile(path.join(directory,name));
    if(name===notice){if(hash(bytes)!==pin.sha256)throw Error('TOOLCHAIN_INVENTORY_CHANGED');continue;}
    rows.push({file:name,bytes:bytes.length,sha256:hash(bytes)});
   }else throw Error('TOOLCHAIN_SPECIAL_FILE');
  }
 }
 await walk();rows.sort(order);
 const digest=hash(Buffer.from(JSON.stringify({schema:1,files:rows})+'\n'));
 if(rows.length!==pin.files||digest!==pin.sha256)throw Error('TOOLCHAIN_TREE_IDENTITY_MISMATCH');
 return{files:rows.length,sha256:digest};
}

export function compilerArguments({source,output,toolchain,dll=false,libraries=[],unicode=false}){
 const args=['-D_WIN32_WINNT=0x0A00','-DWINVER=0x0A00','-static','-Os','-Wall','-Wextra','-Werror','-fms-extensions',
  '-ffile-prefix-map='+absolute(toolchain).replaceAll('\\','/')+'=/usr/src/llvm-mingw',
  '-ffile-prefix-map='+absolute(output).replaceAll('\\','/')+'=/usr/src/ghostmetal-installer',
  '-Wl,--no-insert-timestamp'];
 if(dll)args.push('-shared');
 // MinGW's Unicode entrypoint also defines UNICODE=1. The exact upstream
 // sources define it themselves; undo only that injected macro, not warnings.
 if(unicode)args.push('-municode','-UUNICODE');
 args.push(source,'-o',dll?'window-frame.dll':path.basename(source,'.cpp')+'.exe');
 if(dll)args.push('-Wl,--out-implib,window-frame.lib');
 args.push(...libraries.map(name=>name.endsWith('.lib')?name:'-l'+name));return args;
}

export function validateHelperPe(report,pin=WINDOWS_INSTALLER_TOOLCHAIN){
 if(!report.includes('Machine: IMAGE_FILE_MACHINE_I386 (0x14C)'))throw Error('INSTALLER_HELPER_WRONG_ARCH');
 const exports=[...report.matchAll(/Export \{[\s\S]*?\n  Name: ([^\n]+)[\s\S]*?\n\}/g)].map(x=>x[1]).sort();
 if(JSON.stringify(exports)!==JSON.stringify([...pin.exports].sort()))throw Error('INSTALLER_HELPER_EXPORT_MISMATCH');
 const imports=[...report.matchAll(/Import \{\n  Name: ([^\n]+)/g)].map(x=>x[1]);
 const system=new Set(['user32.dll','gdi32.dll','comctl32.dll','dwmapi.dll','gdiplus.dll','ole32.dll','shell32.dll','advapi32.dll','kernel32.dll']);
 if(!imports.length||imports.some(name=>!system.has(name.toLowerCase())&&!/^api-ms-win-crt-[a-z0-9-]+\.dll$/i.test(name)))throw Error('INSTALLER_HELPER_EXTERNAL_RUNTIME');
 return{machine:'i386',exports,imports,compilerRuntimeDynamic:false};
}

function environment(home,toolchain){
 const system=process.env.SystemRoot;if(!system||!path.isAbsolute(system))throw Error('SYSTEM_ROOT_MISSING');
 return{SystemRoot:system,WINDIR:system,ComSpec:path.join(system,'System32/cmd.exe'),
  PATH:[toolchain&&path.join(toolchain,'bin'),path.join(system,'System32'),system].filter(Boolean).join(';'),
  TEMP:path.join(home,'temp'),TMP:path.join(home,'temp'),HOME:home,USERPROFILE:home,
  APPDATA:path.join(home,'roaming'),LOCALAPPDATA:path.join(home,'local'),PYTHONDONTWRITEBYTECODE:'1'};
}
async function run(executable,args,{cwd,env,log,timeoutMs=60000}){
 const chunks=[];let count=0,expired=false;
 const child=spawn(executable,args,{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 const timer=setTimeout(()=>{expired=true;spawn(path.join(process.env.SystemRoot,'System32/taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>child.kill());},timeoutMs);
 for(const stream of [child.stdout,child.stderr])stream.on('data',bytes=>{count+=bytes.length;if(count<2**20)chunks.push(bytes);else child.kill();});
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}).finally(()=>clearTimeout(timer));
 const output=Buffer.concat(chunks);await fs.writeFile(log,output,{flag:'wx'});
 if(code!==0||expired||count>=2**20)throw Error('INSTALLER_NATIVE_STEP_FAILED: '+path.basename(log)+' exit='+code+(expired?' deadline':''));
 return output.toString('utf8');
}
const quote=s=>s.replaceAll('$','$$').replaceAll('"','$\\"');
async function nsisAbi({output,nsisDirectory,env}){
 const directory=path.join(output,'abi');await fs.mkdir(directory);
 const protectedRoot=path.join(directory,'protected');await fs.mkdir(protectedRoot);
 const marker=Buffer.from('synthetic retained data\n');await fs.writeFile(path.join(protectedRoot,'marker.txt'),marker);
 const exe=path.join(directory,'native-abi-test.exe'),script=path.join(directory,'native-abi-test.nsi');
 await fs.writeFile(script,`Unicode true
Name "GhostMetal native ABI fixture"
OutFile "${quote(exe)}"
RequestExecutionLevel user
SilentInstall silent
Section
 InitPluginsDir
 File /oname=$PLUGINSDIR\\window-frame.dll "${quote(path.join(output,'window-frame.dll'))}"
 StrCpy $1 0
loop:
 System::Call '$PLUGINSDIR\\window-frame.dll::InstallerFindProcess(w "$EXEDIR\\absent.exe") i.r0 ?c'
 IntCmp $0 1 next fail fail
next:
 IntOp $1 $1 + 1
 IntCmp $1 128 guarded loop fail
guarded:
 System::Call '$PLUGINSDIR\\window-frame.dll::UninstallRemoveData(w "${quote(protectedRoot)}", w "$EXEDIR\\installation", w "${quote(protectedRoot)}") i.r0 ?c'
 IntCmp $0 5 complete fail fail
complete:
 FileOpen $0 "$EXEDIR\\completed.txt" w
 FileWrite $0 "native-cdecl-abi-pass"
 FileClose $0
 SetErrorLevel 0
 Quit
fail:
 SetErrorLevel 7
 Quit
SectionEnd
`,{flag:'wx'});
 await run(path.join(nsisDirectory,'Bin/makensis.exe'),['/V2',script],{cwd:directory,env:{...env,NSISDIR:nsisDirectory},log:path.join(output,'nsis-abi-compile.log')});
 await run(exe,[],{cwd:directory,env,log:path.join(output,'nsis-abi-execution.log')});
 if((await fs.readFile(path.join(directory,'completed.txt'),'utf8'))!=='native-cdecl-abi-pass'||!(await fs.readFile(path.join(protectedRoot,'marker.txt'))).equals(marker))throw Error('NSIS_ABI_ASSERTION_FAILED');
 return{status:'NATIVE_NSIS_CDECL_ABI_PASSED',calls:129,syntheticProtectedDataPreserved:true,registryWrites:false,productInstallation:false};
}

/** Explicit portable alternative. The ordinary MSVC build remains untouched. */
export async function preparePortableInstaller({sourceDirectory,toolchainDirectory,nsisDirectory,outputDirectory}){
 if(process.platform!=='win32'||process.arch!=='x64')throw Error('WINDOWS_X64_BUILD_HOST_REQUIRED');
 const source=absolute(sourceDirectory),toolchain=absolute(toolchainDirectory),output=absolute(outputDirectory),nsis=absolute(nsisDirectory),pin=WINDOWS_INSTALLER_TOOLCHAIN;
 const tree=await verifyPinnedTree(toolchain,pin.inventory),nsisTree=await verifyPinnedTree(nsis,pin.nsis.inventory);
 const app=path.join(source,'apps/desktop'),inputs=[];
 for(const row of pin.sources){const file=path.join(app,row.file),st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink())throw Error('INSTALLER_SOURCE_NOT_REGULAR');const bytes=await fs.readFile(file);if(hash(bytes)!==row.sha256)throw Error('INSTALLER_NATIVE_SOURCE_CHANGED: '+row.file);inputs.push({...row,bytes});}
 await fs.mkdir(output); // A failed attempt is retained; never overwrite another build.
 const receipt={schema:1,status:'COMPILING',compiler:{name:pin.name,tag:pin.tag,commit:pin.commit,archiveSha256:pin.archive.sha256,tree},nsis:nsisTree,upstreamCommit:pin.upstreamCommit,sources:pin.sources,steps:[],releaseQualified:false};
 const save=()=>fs.writeFile(path.join(output,'portable-installer.json'),JSON.stringify(receipt,null,2)+'\n');await save();
 try{
  for(const row of inputs){const dest=path.join(output,row.file);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,row.bytes,{flag:'wx'});}
  const home=path.join(output,'build-home');await fs.mkdir(path.join(home,'temp'),{recursive:true});const env=environment(home,toolchain);
  const compiler=path.join(toolchain,'bin/i686-w64-mingw32-clang++.exe');
  const common={output,toolchain};
  await run(compiler,compilerArguments({...common,source:'installer/window-frame.cpp',dll:true,libraries:['user32','gdi32','comctl32','dwmapi','gdiplus','ole32','shell32','uuid','advapi32']}),{cwd:output,env,log:path.join(output,'compile-helper.log')});
  const pe=await run(path.join(toolchain,'bin/llvm-readobj.exe'),['--file-headers','--coff-exports','--coff-imports','window-frame.dll'],{cwd:output,env,log:path.join(output,'helper-pe.log')});receipt.pe=validateHelperPe(pe);
  const fixtures=[['windows-uninstall-data',['shell32','ole32','uuid','advapi32']],['windows-installer-progress',[]],['windows-installer-presentation',['window-frame.lib','user32']],['windows-installer-render',['window-frame.lib','user32','gdi32']],['windows-installer-extract-report',['window-frame.lib','user32','shell32']]];
  for(const [name,libraries]of fixtures){const text=inputs.find(x=>x.file==='tests/'+name+'.cpp').bytes.toString();await run(compiler,compilerArguments({...common,source:'tests/'+name+'.cpp',libraries,unicode:text.includes('wmain(')}),{cwd:output,env,log:path.join(output,'compile-'+name+'.log')});}
  const assetInputs=[];await fs.mkdir(path.join(output,'installer/assets'));
  for(const name of ['brand','brand-2x','brand-dark','brand-dark-2x','uninstaller-sidebar']){const b=await fs.readFile(path.join(app,'installer/assets',name+'.png'));await fs.writeFile(path.join(output,'installer/assets',name+'.png'),b);assetInputs.push({file:name+'.png',sha256:hash(b)});}
  await run(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(import.meta.dirname,'windows-installer-raster.ps1'),'-InstallerDirectory',path.join(output,'installer'),'-OutputDirectory',output],{cwd:output,env,log:path.join(output,'raster.log')});receipt.assetInputs=assetInputs;
  const fresh=path.join(output,'fresh-execution');await fs.mkdir(path.join(fresh,'temp'),{recursive:true});const cleanEnv=environment(fresh);const tests=[];
  // Unmanifested test programs must not trigger Windows' installer-name UAC
  // heuristics. Product NSIS executables carry their explicit execution level.
  const executableName=name=>({
   'windows-uninstall-data':'data-cleanup-test.exe',
   'windows-installer-progress':'progress-test.exe',
   'windows-installer-presentation':'presentation-test.exe',
   'windows-installer-render':'render-test.exe',
   'windows-installer-extract-report':'extract-report-test.exe',
  })[name];
  for(const [name]of fixtures)await fs.copyFile(path.join(output,name+'.exe'),path.join(fresh,executableName(name)));
  for(const name of ['window-frame.dll','brand.bmp','brand-dark.bmp'])await fs.copyFile(path.join(output,name),path.join(fresh,name));
  for(const [name,args,suffix]of [
   ['windows-uninstall-data',[path.join(fresh,'synthetic-cleanup')],''],['windows-installer-progress',[],''],['windows-installer-presentation',[],''],['windows-installer-extract-report',[],''],
   ['windows-installer-render',[path.join(fresh,'brand.bmp'),'96','light','0xffeeeeee','0xffdddddd'],'-light'],
   ['windows-installer-render',[path.join(fresh,'brand-dark.bmp'),'144','dark','0xff333333','0xff444444'],'-dark']]){
   await run(path.join(fresh,executableName(name)),args,{cwd:fresh,env:cleanEnv,log:path.join(output,'test-'+name+suffix+'.log')});tests.push({name:name+suffix,status:'passed'});
  }
  receipt.nativeFixtures=tests;receipt.freshWorkingDirectory=true;receipt.compilerNotOnRuntimePath=true;
  receipt.nsisAbi=await nsisAbi({output,nsisDirectory:nsis,env:cleanEnv});
  const dll=await fs.readFile(path.join(output,'window-frame.dll'));
  for(const privatePath of [source,toolchain,output])for(const value of [privatePath,privatePath.replaceAll('\\','/'),privatePath.replaceAll('/','\\')])for(const enc of ['utf8','utf16le'])if(dll.includes(Buffer.from(value,enc)))throw Error('INSTALLER_HELPER_PRIVATE_PATH');
  await fs.mkdir(path.join(output,'notices'));for(const name of pin.licenseFiles)await fs.copyFile(path.join(toolchain,name),path.join(output,'notices',path.basename(name)));
  receipt.outputs=[];
  for(const name of ['window-frame.dll','brand.bmp','brand-2x.bmp','brand-dark.bmp','brand-dark-2x.bmp','uninstaller-sidebar.bmp',...pin.licenseFiles.map(name=>'notices/'+path.basename(name))]){
   const bytes=await fs.readFile(path.join(output,name));receipt.outputs.push({file:name,bytes:bytes.length,sha256:hash(bytes)});
  }
  receipt.tooling=[];
  for(const name of ['windows-installer-toolchain.mjs','windows-installer-raster.ps1'])receipt.tooling.push({file:name,sha256:hash(await fs.readFile(path.join(import.meta.dirname,name)))});
  receipt.lockSha256=hash(await fs.readFile(new URL('../../packaging/windows-installer-toolchain.json',import.meta.url)));
  receipt.helper={file:'window-frame.dll',bytes:dll.length,sha256:hash(dll)};receipt.status='PORTABLE_NATIVE_INSTALLER_HELPER_PASSED';await save();return receipt;
 }catch(error){receipt.status='FAILED';receipt.error=error.message;await save();throw error;}
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const {values}=parseArgs({options:{source:{type:'string'},toolchain:{type:'string'},nsis:{type:'string'},output:{type:'string'}},strict:true});
 const result=await preparePortableInstaller({sourceDirectory:values.source,toolchainDirectory:values.toolchain,nsisDirectory:values.nsis,outputDirectory:values.output});
 console.log(JSON.stringify({status:result.status,helper:result.helper,nativeFixtures:result.nativeFixtures,nsisAbi:result.nsisAbi}));
}
