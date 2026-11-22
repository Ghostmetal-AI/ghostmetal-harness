import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {verifyPinnedTree,compilerArguments,validateHelperPe,WINDOWS_INSTALLER_TOOLCHAIN as pin} from '../scripts/desktop/windows-installer-toolchain.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-compiler-guard-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const files=[{file:'compiler.exe',body:'synthetic compiler'},{file:'lib/stdlib.a',body:'synthetic library'}];
 for(const row of files){await fs.mkdir(path.dirname(path.join(root,row.file)),{recursive:true});await fs.writeFile(path.join(root,row.file),row.body);}
 const rows=files.map(({file,body})=>({file,bytes:Buffer.byteLength(body),sha256:sha(body)}));
 const bytes=Buffer.from(JSON.stringify({schema:1,files:rows})+'\n');
 return{root,pin:{files:2,sha256:sha(bytes)},bytes};
}
test('whole compiler tree binds libraries as well as the executable',async t=>{
 const f=await fixture(t);assert.deepEqual(await verifyPinnedTree(f.root,f.pin),f.pin);
 await fs.writeFile(path.join(f.root,'lib/stdlib.a'),'modified library');
 await assert.rejects(verifyPinnedTree(f.root,f.pin),/IDENTITY_MISMATCH/);
});
test('missing files and additional executable inputs are rejected',async t=>{
 const f=await fixture(t);await fs.unlink(path.join(f.root,'compiler.exe'));
 await assert.rejects(verifyPinnedTree(f.root,f.pin),/IDENTITY_MISMATCH/);
 await fs.writeFile(path.join(f.root,'compiler.exe'),'synthetic compiler');
 await fs.writeFile(path.join(f.root,'compiler.cfg'),'injected options');
 await assert.rejects(verifyPinnedTree(f.root,f.pin),/IDENTITY_MISMATCH/);
});
test('cached inventory is optional but never accepted if changed',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.root,'gm-toolchain-inventory.json'),f.bytes);
 await verifyPinnedTree(f.root,f.pin);await fs.writeFile(path.join(f.root,'gm-toolchain-inventory.json'),'{}');
 await assert.rejects(verifyPinnedTree(f.root,f.pin),/INVENTORY_CHANGED/);
});
test('directory junctions or symlinks cannot redirect a pinned tree',async t=>{
 const f=await fixture(t),outside=await fs.mkdtemp(path.join(os.tmpdir(),'gm-compiler-outside-'));
 t.after(()=>fs.rm(outside,{recursive:true,force:true}));
 await fs.symlink(outside,path.join(f.root,'redirect'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(verifyPinnedTree(f.root,f.pin),/UNSAFE_ENTRY/);
});
test('compiler uses static libraries and Win10 declarations without muting warnings',()=>{
 const args=compilerArguments({source:'tests/progress.cpp',toolchain:path.resolve('compiler $()'),output:path.resolve('build with space'),unicode:true});
 for(const value of ['-static','-Werror','-Wall','-Wextra','-D_WIN32_WINNT=0x0A00','-municode','-UUNICODE'])assert(args.includes(value));
 assert(!args.some(x=>x.startsWith('-Wno-')));assert(args.some(x=>x.includes('compiler $()')));
});
const report=()=>['Machine: IMAGE_FILE_MACHINE_I386 (0x14C)',...pin.exports.map(name=>`Export {\n  Ordinal: 1\n  Name: ${name}\n  RVA: 0x1000\n}`),'Import {\n  Name: KERNEL32.dll\n}','Import {\n  Name: api-ms-win-crt-runtime-l1-1-0.dll\n}'].join('\n');
test('native helper must export the exact undecorated x86 API',()=>{
 assert.equal(validateHelperPe(report()).exports.length,10);
 assert.throws(()=>validateHelperPe(report().replace('IMAGE_FILE_MACHINE_I386 (0x14C)','IMAGE_FILE_MACHINE_AMD64 (0x8664)')),/WRONG_ARCH/);
 assert.throws(()=>validateHelperPe(report().replace('Name: InstallerFindProcess','Name: _InstallerFindProcess@4')),/EXPORT_MISMATCH/);
});
test('compiler runtimes and injected DLL dependencies are not permitted',()=>{
 assert.throws(()=>validateHelperPe(report()+'\nImport {\n  Name: libc++.dll\n}'),/EXTERNAL_RUNTIME/);
 assert.throws(()=>validateHelperPe(report()+'\nImport {\n  Name: arbitrary.dll\n}'),/EXTERNAL_RUNTIME/);
});
