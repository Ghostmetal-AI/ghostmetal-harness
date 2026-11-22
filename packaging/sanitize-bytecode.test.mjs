import test from 'node:test';import assert from'node:assert/strict';import fs from'node:fs/promises';import os from'node:os';import path from'node:path';
import{sanitizeBytecode}from'../scripts/desktop/sanitize-bytecode.mjs';
async function fixture(t){const scope=await fs.mkdtemp(path.join(os.tmpdir(),'gm-bytecode-'));t.after(()=>fs.rm(scope,{recursive:true,force:true}));const directory=path.join(scope,'runtime');await fs.mkdir(directory);return{scopeRoot:scope,directory};}
test('bytecode sanitation removes derived caches and preserves exact sources and unrelated cache data',async t=>{
 const args=await fixture(t);await fs.mkdir(path.join(args.directory,'__pycache__'));
 await fs.writeFile(path.join(args.directory,'module.py'),'print(42)\n');await fs.writeFile(path.join(args.directory,'legacy.py'),'pass\n');
 await fs.writeFile(path.join(args.directory,'__pycache__/module.cpython-312.opt-1.pyc'),'compiled with a private build path');
 await fs.writeFile(path.join(args.directory,'__pycache__/unrelated.txt'),'keep');await fs.writeFile(path.join(args.directory,'legacy.pyc'),'legacy cache');
 await assert.rejects(sanitizeBytecode({...args,checkOnly:true}),/DISTRIBUTABLE_PYTHON_BYTECODE_FOUND/);
 const result=await sanitizeBytecode(args);assert.equal(result.count,2);assert(result.removed.every(x=>x.sourceSha256.length===64));
 assert.equal(await fs.readFile(path.join(args.directory,'module.py'),'utf8'),'print(42)\n');assert.equal(await fs.readFile(path.join(args.directory,'__pycache__/unrelated.txt'),'utf8'),'keep');
 assert.equal((await sanitizeBytecode({...args,checkOnly:true})).count,0);
});
test('source-less bytecode fails before deleting any cache',async t=>{
 const args=await fixture(t);await fs.writeFile(path.join(args.directory,'safe.py'),'pass');await fs.writeFile(path.join(args.directory,'safe.pyc'),'cache');await fs.writeFile(path.join(args.directory,'z-orphan.pyc'),'only file');
 await assert.rejects(sanitizeBytecode(args),/BYTECODE_WITHOUT_SOURCE/);await fs.access(path.join(args.directory,'safe.pyc'));await fs.access(path.join(args.directory,'z-orphan.pyc'));
});
test('scope root itself and parent escapes cannot be sanitized',async t=>{const args=await fixture(t);await assert.rejects(sanitizeBytecode({directory:args.scopeRoot,scopeRoot:args.scopeRoot}),/OUTSIDE_OWNED_SCOPE/);await assert.rejects(sanitizeBytecode({directory:args.scopeRoot,scopeRoot:args.directory}),/OUTSIDE_OWNED_SCOPE/);});
test('in-tree binary aliases are preserved without traversing directory links',async t=>{
 const args=await fixture(t);await fs.writeFile(path.join(args.directory,'python3.12'),'binary');
 try{await fs.symlink(path.join(args.directory,'python3.12'),path.join(args.directory,'python3'),'file');}catch(error){if(error.code!=='EPERM')throw error;t.skip('Windows host does not allow unprivileged file symlinks');return;}
 const result=await sanitizeBytecode(args);assert.deepEqual(result.preservedLinks,['python3']);assert((await fs.lstat(path.join(args.directory,'python3'))).isSymbolicLink());
 await fs.mkdir(path.join(args.directory,'nested'));await fs.symlink(path.join(args.directory,'nested'),path.join(args.directory,'alias'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(sanitizeBytecode(args),/BYTECODE_LINK_REFUSED/);
});
test('directory link outside the owned root is refused before cache removal',async t=>{
 const args=await fixture(t);const outside=path.join(args.scopeRoot,'outside');await fs.mkdir(outside);
 await fs.writeFile(path.join(args.directory,'safe.py'),'pass');await fs.writeFile(path.join(args.directory,'safe.pyc'),'cache');
 await fs.symlink(outside,path.join(args.directory,'z-link'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(sanitizeBytecode(args),/BYTECODE_LINK_REFUSED/);await fs.access(path.join(args.directory,'safe.pyc'));
});
