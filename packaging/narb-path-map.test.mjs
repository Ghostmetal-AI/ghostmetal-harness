import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {narbCompilerPathMap,verifyNarbPathMapping,NARB_PUBLIC_SOURCE_PREFIX,patchNarbBuildForPathMap} from '../scripts/desktop/narb-path-map.mjs';

test('direct compiler argv receives a Linux-only mapping and rejects ambiguous patch sites',()=>{
 const before='  const args = compileArgs(includeDir);';
 for(const source of ['',before+'\n'+before])assert.throws(()=>patchNarbBuildForPathMap(source),/NARB_COMPILER_ARGV_PATCH_CONTEXT/);
 const build=new Function('root','process','compileArgs','includeDir',patchNarbBuildForPathMap(before)+'\nreturn args;');
 for(const platform of ['win32','darwin'])assert.deepEqual(build('/source',{platform},()=>['original'],'unused'),['original']);
 assert.deepEqual(build('/source',{platform:'linux'},()=>['original'],'unused'),['-ffile-prefix-map=/source/='+NARB_PUBLIC_SOURCE_PREFIX+'/','original']);
});

test('NARB compiler mapping is scoped to Linux and rejects ambiguous prefixes',()=>{
 for(const platform of ['win32','darwin'])assert.deepEqual(narbCompilerPathMap('/tmp/source',platform).environment,{});
 for(const source of ['relative','/','/tmp/line\nbreak','/tmp/old=new','/tmp/nul\0path'])
  assert.throws(()=>narbCompilerPathMap(source,'linux'),/NARB_PREFIX_MAP_SOURCE_INVALID/);
});

test('NARB rejects a compiled artifact that still retains its build source path',()=>{
 const source='/tmp/private-build/narb-source';
 for(const encoding of ['utf8','utf16le'])assert.throws(()=>verifyNarbPathMapping(Buffer.from(source+'/file.h',encoding),source,'linux'),/NARB_COMPILED_SOURCE_PATH_RETAINED/);
 verifyNarbPathMapping(Buffer.from(NARB_PUBLIC_SOURCE_PREFIX+'/file.h'),source,'linux');
});

test('GNU Make and the real compiler remove __FILE__ paths without evaluating special path characters',{skip:process.platform!=='linux'},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-narb-prefix-test-'));
 try{
  const source=path.join(root,"source ' $(touch SHOULD_NOT_EXIST)");
  await fs.mkdir(source);
  const header=path.join(source,'header.h');
  await fs.writeFile(header,'static const char* source_file = __FILE__;\n');
  await fs.writeFile(path.join(source,'probe.cc'),`#include <cstdio>\n#include ${JSON.stringify(header)}\nint main(){ std::puts(source_file); }\n`);
  await fs.writeFile(path.join(source,'Makefile'),'all:\n\t$(CXX) $(CXXFLAGS) -std=c++17 -x c++ -o probe - < probe.cc\n');
  const mapping=narbCompilerPathMap(source,'linux');
  const compiled=spawnSync('make',['--no-print-directory'],{cwd:source,env:{...process.env,...mapping.environment},encoding:'utf8',timeout:60000});
  assert.equal(compiled.status,0,compiled.stderr);
  const binary=await fs.readFile(path.join(source,'probe'));
  const ran=spawnSync(path.join(source,'probe'),[],{cwd:source,encoding:'utf8',timeout:5000});
  assert.equal(ran.status,0,ran.stderr);
  assert.equal(ran.stdout.trim(),NARB_PUBLIC_SOURCE_PREFIX+'/header.h',compiled.stdout);
  verifyNarbPathMapping(binary,source,'linux');
  const directArgs=new Function('root','process','compileArgs','includeDir',patchNarbBuildForPathMap('  const args = compileArgs(includeDir);')+'\nreturn args;')(
   source,{platform:'linux'},()=>['-std=c++17','-x','c++','-o','direct-probe','-'],'unused');
  const direct=spawnSync('c++',directArgs,{cwd:source,input:await fs.readFile(path.join(source,'probe.cc')),encoding:'utf8',timeout:60000});
  assert.equal(direct.status,0,direct.stderr);
  verifyNarbPathMapping(await fs.readFile(path.join(source,'direct-probe')),source,'linux');
  const directRan=spawnSync(path.join(source,'direct-probe'),[],{cwd:source,encoding:'utf8',timeout:5000});
  assert.equal(directRan.status,0,directRan.stderr);
  assert.equal(directRan.stdout.trim(),NARB_PUBLIC_SOURCE_PREFIX+'/header.h');
  await assert.rejects(fs.stat(path.join(source,'SHOULD_NOT_EXIST')),{code:'ENOENT'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
