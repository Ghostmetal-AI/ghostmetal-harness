import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {lstatSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {patchOfficeProbeText,patchOfficeKitProbeText,patchOfficeModule,patchOfficeKitModule,applyOfficeAsarCompatibility,OFFICE_ASAR_COMPAT} from '../scripts/desktop/office-asar-compat.mjs';

const source='function installedPackageExists(name) {\n\treturn (require.resolve.paths(name) ?? []).some((directory) => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== void 0);\n}';
function probe(directory,stat=lstatSync){
 return new Function('require','lstatSync','join',patchOfficeProbeText(source)+'\nreturn installedPackageExists;')(
  {resolve:{paths:()=>[directory]}},stat,path.join);
}
test('strict Office probe distinguishes actual missing entries from present incomplete packages',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-office-probe-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const exists=probe(directory);assert.equal(exists('missing'),false);
 await fs.mkdir(path.join(directory,'incomplete-package'));assert.equal(exists('incomplete-package'),true);
 await fs.writeFile(path.join(directory,'regular-file'),'broken package');assert.equal(exists('regular-file'),true);
 if(process.platform!=='win32'){
  await fs.symlink('absent-target',path.join(directory,'broken-link'));assert.equal(exists('broken-link'),true);
 }
});
test('only ENOENT may permit fallback: permission, invalid archive and other errors remain exact',()=>{
 for(const code of ['EACCES','EPERM','ENOTDIR','EINVAL','INVALID_ARCHIVE']){
  const failure=Object.assign(new Error('synthetic '+code),{code});
  assert.throws(()=>probe('/synthetic',()=>{throw failure;})('engine'),error=>error===failure);
 }
 const missing=Object.assign(new Error('missing'),{code:'ENOENT'});
 assert.equal(probe('/synthetic',()=>{throw missing;})('engine'),false);
});
test('Office transformation rejects changed or duplicated contexts and unpinned module bytes',()=>{
 assert.throws(()=>patchOfficeProbeText(source+'\n'+source),/CONTEXT_MISMATCH/);
 assert.throws(()=>patchOfficeProbeText(source.replace('throwIfNoEntry: false','throwIfNoEntry: true')),/CONTEXT_MISMATCH/);
 assert.throws(()=>patchOfficeModule(Buffer.from(source),'lib/index.js'),/PREIMAGE_MISMATCH/);
 assert.throws(()=>patchOfficeModule(Buffer.from(source),'lib/unknown.js'),/PREIMAGE_MISMATCH/);
});
test('Office writer refuses version or byte mismatch without evidence or runtime mutation',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-office-writer-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const runtime=path.join(directory,'dsh'),evidenceRoot=path.join(directory,'gm'),pkg=path.join(runtime,'node_modules',OFFICE_ASAR_COMPAT.package);
 await fs.mkdir(path.join(pkg,'lib'),{recursive:true});await fs.mkdir(evidenceRoot);
 const manifest={name:OFFICE_ASAR_COMPAT.package,version:'wrong'};
 await fs.writeFile(path.join(pkg,'package.json'),JSON.stringify(manifest));
 for(const file of ['index.js','cli.js'])await fs.writeFile(path.join(pkg,'lib',file),'unexpected bytes');
 const args={runtime,evidenceRoot,upstreamCommit:OFFICE_ASAR_COMPAT.upstreamCommit};
 await assert.rejects(applyOfficeAsarCompatibility(args),/PACKAGE_MISMATCH/);
 manifest.version=OFFICE_ASAR_COMPAT.version;await fs.writeFile(path.join(pkg,'package.json'),JSON.stringify(manifest));
 await assert.rejects(applyOfficeAsarCompatibility(args),/PREIMAGE_MISMATCH/);
 assert.deepEqual(await fs.readdir(evidenceRoot),[]);
 for(const file of ['index.js','cli.js'])assert.equal(await fs.readFile(path.join(pkg,'lib',file),'utf8'),'unexpected bytes');
});
test('Office ASAR smoke harness imports statSync and pins WASM fixture version to OFFICE_ASAR_COMPAT.version',async()=>{
 const smoke=await fs.readFile(new URL('../scripts/desktop/office-asar-smoke.mjs',import.meta.url),'utf8');
 assert(smoke.includes("import {lstatSync,statSync} from 'node:fs'"),'office-asar-smoke must import statSync for libreoffice-kit resolvedManifest');
 assert(smoke.includes('OFFICE_ASAR_COMPAT.version'),'office-asar-smoke must use OFFICE_ASAR_COMPAT.version for WASM fixture');
});
test('dsh-office-kit ASAR probe treats only ENOENT as absent and preserves non-ENOENT errors',()=>{
 const kitSource='(fromKit.resolve.paths(name) ?? []).some((directory) => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== void 0)';
 const runProbe=(stat)=>new Function('fromKit','lstatSync','join','name','return '+patchOfficeKitProbeText(kitSource))(
  {resolve:{paths:()=>['/synthetic']}},stat,path.join,'@deepseek-ai/libreoffice-kit-linux-x64-glibc');
 assert.equal(runProbe(()=>{throw Object.assign(new Error('missing'),{code:'ENOENT'});}),false);
 assert.equal(runProbe(()=>({})),true);
 const denied=Object.assign(new Error('denied'),{code:'EACCES'});
 assert.throws(()=>runProbe(()=>{throw denied;}),error=>error===denied);
 assert.throws(()=>patchOfficeKitModule(Buffer.from('wrong'),'lib/index.js'),/OFFICE_KIT_ASAR_PREIMAGE_MISMATCH/);
});
