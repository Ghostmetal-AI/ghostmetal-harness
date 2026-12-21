import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {nativeTarget,desktopEnvironment,desktopBuilderArgs,desktopTempRoot,runDesktopStep,shouldRetryWindowsTypert,TARGETS} from '../scripts/desktop/build.mjs';
import {patchDesktopLocale} from '../scripts/desktop/patch-source.mjs';
import {packIco} from '../scripts/desktop/brand.mjs';
import {pythonCandidates} from '../plugins/ghostmetal-workbench/runtime-paths.mjs';

test('Desktop target requires the actual OS and architecture, including mac Intel',()=>{
 for(const [name,p,a] of [['win-x64','win32','x64'],['linux-x64','linux','x64'],['mac-arm64','darwin','arm64'],['mac-x64','darwin','x64']])assert.equal(nativeTarget(name,p,a).platform,p);
 assert.throws(()=>nativeTarget('win-x64','linux','x64'),/NATIVE_TARGET/);
 assert.throws(()=>nativeTarget('mac-arm64','darwin','x64'),/NATIVE_TARGET/);
});

test('all native package commands explicitly load the GM mjs configuration',()=>{
 for(const target of Object.values(TARGETS)){
  const args=desktopBuilderArgs(target);
  assert.deepEqual(args.slice(0,4),['exec','electron-builder','--config','electron-builder.config.mjs']);
  assert(args.includes(target.builder));assert(args.includes('--'+target.arch));
  assert.deepEqual(args.slice(-2),['--publish','never']);
 }
});
test('directory preview is explicit and Windows-only; installer command stays unchanged',()=>{
 assert(desktopBuilderArgs(TARGETS['win-x64'],{packageMode:'directory'}).includes('--dir'));
 assert(!desktopBuilderArgs(TARGETS['win-x64']).includes('--dir'));
 assert.throws(()=>desktopBuilderArgs(TARGETS['linux-x64'],{packageMode:'directory'}),/INVALID_DESKTOP_PACKAGE_MODE/);
 assert.throws(()=>desktopBuilderArgs(TARGETS['win-x64'],{packageMode:'arbitrary'}),/INVALID_DESKTOP_PACKAGE_MODE/);
});
test('build environment has one canonical PATH and cannot inherit model or signing secrets',()=>{
 const previous=process.env.GHOSTMETAL_API_KEY;process.env.GHOSTMETAL_API_KEY='synthetic-do-not-copy';
 try{
  const env=desktopEnvironment(path.resolve('.build/test-desktop'),path.resolve('packaging/toolchain/node_modules/.bin'),{commit:'a'.repeat(40)},nativeTarget('win-x64','win32','x64'));
  assert.equal(env.GHOSTMETAL_API_KEY,undefined);assert.equal(env.CSC_IDENTITY_AUTO_DISCOVERY,'false');
  assert.equal(Object.keys(env).filter(k=>k.toUpperCase()==='PATH').length,1);
  assert.equal(env.PATH.split(path.delimiter)[0],path.dirname(process.execPath));
  assert.equal(env.DSH_DESKTOP_APP_ID,'io.ghostmetal.desktop');
  assert.equal(env.ELECTRON_BUILDER_7Z_FILTER,'BCJ');
  assert.equal(env.pnpm_config_package_import_method,'copy');
  assert.equal(env.PYTHONDONTWRITEBYTECODE,'1');
 }finally{if(previous===undefined)delete process.env.GHOSTMETAL_API_KEY;else process.env.GHOSTMETAL_API_KEY=previous;}
});
test('Linux qualification forwards display and Secret Service session references to the actual child without unrelated secrets',()=>{
 const references={DISPLAY:':99-fixture',XAUTHORITY:'/tmp/gm-fixture-Xauthority',
  DBUS_SESSION_BUS_ADDRESS:'unix:path=/tmp/gm-fixture-runtime/bus',XDG_RUNTIME_DIR:'/tmp/gm-fixture-runtime'};
 const excluded={GHOSTMETAL_API_KEY:'synthetic-do-not-copy',CSC_KEY_PASSWORD:'synthetic-do-not-copy',
  DBUS_STARTER_ADDRESS:'unix:path=/tmp/unrelated-bus',XDG_CONFIG_HOME:'/tmp/unrelated-config'};
 const old=Object.fromEntries(Object.keys({...references,...excluded}).map(key=>[key,process.env[key]]));
 Object.assign(process.env,references,excluded);
 try{
  const linux=desktopEnvironment(path.resolve('.build/test-desktop'),path.resolve('packaging/toolchain/node_modules/.bin'),{commit:'a'.repeat(40)},nativeTarget('linux-x64','linux','x64'));
  const keys=Object.keys({...references,...excluded});
  const child=spawnSync(process.execPath,['-e',`console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(keys)}.map(k=>[k,process.env[k]??null]))))`],
   {env:linux,encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(child.status,0,child.stderr);
  assert.deepEqual(JSON.parse(child.stdout),{...references,...Object.fromEntries(Object.keys(excluded).map(k=>[k,null]))});
  for(const [name,platform,arch]of [['win-x64','win32','x64'],['mac-arm64','darwin','arm64']]){
   const other=desktopEnvironment(path.resolve('.build/test-desktop'),path.resolve('packaging/toolchain/node_modules/.bin'),{commit:'a'.repeat(40)},nativeTarget(name,platform,arch));
   for(const key of keys)assert.equal(other[key],undefined,`${name} must not inherit ${key}`);
  }
  assert.equal(linux.ELECTRON_BUILDER_7Z_FILTER,undefined);
  assert.equal(linux.pnpm_config_package_import_method,undefined);
 }finally{for(const [key,value]of Object.entries(old)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
test('ICO entries retain distinct image bytes and valid offsets including 256px',()=>{
 const first=Buffer.from('first-png'),second=Buffer.from('second-png');const ico=packIco([{size:16,png:first},{size:256,png:second}]);
 assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),2);assert.equal(ico[22],0);
 assert.deepEqual(ico.subarray(ico.readUInt32LE(18),ico.readUInt32LE(18)+first.length),first);
 assert.deepEqual(ico.subarray(ico.readUInt32LE(34)),second);
});
test('build deadline terminates its owned descendants before returning failure',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-build-deadline-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const beat=path.join(root,'heartbeat'),entry=path.join(root,'parent.cjs');
 const descendant="const fs=require('node:fs');setInterval(()=>fs.appendFileSync(process.argv[1],'.'),25)";
 await fs.writeFile(entry,`require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)},process.argv[2]],{stdio:'ignore',windowsHide:true});setInterval(()=>{},1000);`);
 await assert.rejects(runDesktopStep(process.execPath,[entry,beat],{cwd:root,env:process.env,log:path.join(root,'build.log'),timeoutMs:1500,forwardOutput:false}),{code:'DESKTOP_STEP_DEADLINE'});
 const before=await fs.readFile(beat,'utf8');assert(before.length>0,'descendant actually ran');
 await new Promise(resolve=>setTimeout(resolve,150));assert.equal(await fs.readFile(beat,'utf8'),before,'descendant must stop before the promise rejects');
});
test('source extraction materializes internal links but rejects escape before writing outside',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-extract-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const python=pythonCandidates({environmentKey:'GM_BUILD_PYTHON'})[0];assert(python,'Python required');
 const script=`import importlib.util, io, tarfile, hashlib, json, pathlib, sys
spec=importlib.util.spec_from_file_location('gm_extract',sys.argv[1]); mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
root=pathlib.Path(sys.argv[2]); prefix='deepseek-harness-'+'a'*40
def archive(name,link):
    file=root/name
    with tarfile.open(file,'w:gz') as tar:
        item=tarfile.TarInfo(prefix+'/original.txt'); data=b'public source';item.size=len(data);tar.addfile(item,io.BytesIO(data))
        item=tarfile.TarInfo(prefix+'/copy.txt');item.type=tarfile.SYMTYPE;item.linkname=link;tar.addfile(item)
    b=file.read_bytes();return file,{'commit':'a'*40,'archive':{'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}}
file,lock=archive('valid.tgz','original.txt');mod.extract(file,root/'valid',lock)
assert (root/'valid/copy.txt').read_bytes()==b'public source'
assert not (root/'valid/copy.txt').is_symlink()
file,lock=archive('bad.tgz','../../outside.txt')
try: mod.extract(file,root/'bad',lock)
except ValueError as e: assert 'ESCAPE' in str(e)
else: raise AssertionError('escape accepted')
assert not (root/'outside.txt').exists()
lock['archive']['sha256']='0'*64
try: mod.extract(file,root/'wrong-hash',lock)
except ValueError as e: assert 'IDENTITY' in str(e)
else: raise AssertionError('bad hash accepted')
assert not (root/'wrong-hash').exists()
print('safe extraction passed')
`;
 const helper=path.join(root,'check.py');await fs.writeFile(helper,script);
 const result=spawnSync(python,['-I','-B',helper,path.resolve('scripts/desktop/extract-source.py'),root],{encoding:'utf8',windowsHide:true,timeout:15000});
 assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/safe extraction passed/);
});

test('directory archive preserves Unicode bytes and refuses an output within its own payload',async t=>{
 const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'gm-directory-archive-'));t.after(()=>fs.rm(temporary,{recursive:true,force:true}));
 const directory=path.join(temporary,'unsigned-artifacts/win-unpacked');await fs.mkdir(path.join(directory,'resources'),{recursive:true});
 await fs.writeFile(path.join(directory,'GhostMetal.exe'),'synthetic test bytes');
 await fs.writeFile(path.join(directory,'resources/app.asar'),'synthetic ASAR fixture');
 await fs.writeFile(path.join(directory,'resources/текст.txt'),'Русский текст');
 const python=pythonCandidates({environmentKey:'GM_BUILD_PYTHON'})[0];assert(python,'Python required');
 const archive=path.join(temporary,'preview.zip'),manifest=path.join(temporary,'inventory.json');
 const run=(zip)=>spawnSync(python,['-I','-B',path.resolve('scripts/desktop/package-directory.py'),directory,zip,manifest],{encoding:'utf8',windowsHide:true,timeout:15000});
 assert.notEqual(run(path.join(directory,'unsafe.zip')).status,0);
 await assert.rejects(fs.stat(path.join(directory,'unsafe.zip')),{code:'ENOENT'});
 const result=run(archive);assert.equal(result.status,0,result.stderr);
 const inventory=JSON.parse(await fs.readFile(manifest));assert.equal(inventory.files.length,3);
 assert(inventory.files.some(row=>row.file==='GhostMetal/resources/текст.txt'&&row.bytes===Buffer.byteLength('Русский текст')));
});

test('Windows build temp root prefers shorter RUNNER_TEMP so packaged LibreOffice paths stay under MAX_PATH',()=>{
 const longTmp='C:\\Users\\synthetic-user\\AppData\\Local\\Temp';
 const shortRoot=desktopTempRoot({platform:'win32',env:{RUNNER_TEMP:'D:\\a\\_temp'},tmpdir:longTmp});
 assert.equal(shortRoot,'D:\\a\\_temp');
 const servicesRdb=path.win32.join(shortRoot,'gm-123456','source','apps','desktop','.desktop-build','targets','win-x64','unsigned-artifacts','win-unpacked','resources','app.asar.unpacked','dsh','node_modules','@deepseek-ai','libreoffice-kit-win32-x64','program','program','services','services.rdb');
 assert(servicesRdb.length<250,`Expected packaged LibreOffice services.rdb under Windows MAX_PATH, got ${servicesRdb.length}: ${servicesRdb}`);
 assert.equal(desktopTempRoot({platform:'linux',env:{RUNNER_TEMP:'/tmp/short'},tmpdir:'/var/tmp/longer'}),'/var/tmp/longer');
});

test('macOS qualification forwards only disposable Keychain references without leaking to other targets',()=>{
 const refs={GM_QUALIFICATION_MACOS_KEYCHAIN:'/tmp/gm-macos-qualification.fixture/ci.keychain-db',GM_QUALIFICATION_MACOS_PLIST:'/tmp/gm-macos-qualification.fixture/com.apple.security.plist'};
 const old=Object.fromEntries(Object.keys(refs).map(k=>[k,process.env[k]]));
 Object.assign(process.env,refs);
 try{
  const mac=desktopEnvironment(path.resolve('.build/test-desktop'),path.resolve('packaging/toolchain/node_modules/.bin'),{commit:'a'.repeat(40)},nativeTarget('mac-x64','darwin','x64'));
  for(const [k,v]of Object.entries(refs))assert.equal(mac[k],v);
  for(const [name,platform,arch]of [['win-x64','win32','x64'],['linux-x64','linux','x64']]){
   const other=desktopEnvironment(path.resolve('.build/test-desktop'),path.resolve('packaging/toolchain/node_modules/.bin'),{commit:'a'.repeat(40)},nativeTarget(name,platform,arch));
   for(const k of Object.keys(refs))assert.equal(other[k],undefined,`${name} must not inherit ${k}`);
  }
 }finally{for(const [k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('Linux and macOS CI session shell scripts stay LF-only and keep Chromium sandbox enabled',async()=>{
 for(const rel of ['scripts/desktop/prepare-linux.sh','scripts/desktop/linux-session.sh','scripts/desktop/macos-session.sh']){
  const text=await fs.readFile(path.resolve(rel),'utf8');
  assert(!text.includes('\r'),`${rel} must use LF line endings`);
  assert(!/--no-sandbox/.test(text.replace(/^#.*$/gm,'')),`${rel} must not pass --no-sandbox`);
 }
 const prep=await fs.readFile(path.resolve('scripts/desktop/prepare-linux.sh'),'utf8');
 assert.match(prep,/apparmor_restrict_unprivileged_userns=0/);
});

test('Windows Host Typert retry guard matches only transient unknown-symbol analysis misses on win32',()=>{
 const transient='generate-typert: Typert analysis or emission failed; no artifact file changed (D:\\a\\_temp\\gm-test\\source)\n  TypertAnalysisError: typert(host): packages/experimental/action-cards/src/index.ts:91:21: type symbol unknown has no declaration';
 assert.equal(shouldRetryWindowsTypert(transient,'win32'),true);
 assert.equal(shouldRetryWindowsTypert(transient,'linux'),false);
 assert.equal(shouldRetryWindowsTypert(transient,'darwin'),false);
 assert.equal(shouldRetryWindowsTypert('TS2322: Type string is not assignable to number','win32'),false);
});

test('patchDesktopLocale replaces misleading tray background-notice copy across all 8 locales',()=>{
 const locales=['en','zh','ja','es','fr','de','ru','pt'];
 const sample=locales.map(code=>`export const ${code} = {\n  aboutProduct: 'DeepSeek Harness',\n  welcomeDescription: 'Old description',\n  backgroundNoticeBody: 'Running tasks will continue. You can reopen the window from the system tray.',\n}`).join('\n');
 const patched=patchDesktopLocale(sample);
 assert(!patched.includes('Running tasks will continue'));
 assert(!patched.includes('DeepSeek Harness'));
 assert.match(patched,/GhostMetal will stay in the system tray/);
 assert.match(patched,/GhostMetal останется в системном трее/);
});
