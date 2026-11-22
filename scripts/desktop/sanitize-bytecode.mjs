import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
/** Remove reproducible Python caches only inside an explicitly owned build copy.
 * Source-less bytecode is a packaging decision and fails instead of being lost. */
export async function sanitizeBytecode({directory,scopeRoot,checkOnly=false}){
 if(!path.isAbsolute(directory??'')||!path.isAbsolute(scopeRoot??''))throw Error('BYTECODE_ABSOLUTE_SCOPE_REQUIRED');
 const scope=await fs.realpath(scopeRoot),root=await fs.realpath(directory),relative=path.relative(scope,root);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('BYTECODE_OUTSIDE_OWNED_SCOPE');
 const files=[],caches=[],preservedLinks=[];
 async function walk(folder){
  for(const entry of await fs.readdir(folder,{withFileTypes:true})){
   const file=path.join(folder,entry.name),stat=await fs.lstat(file);
   if(stat.isSymbolicLink()){
    const resolved=await fs.realpath(file),inside=path.relative(root,resolved),target=await fs.stat(resolved);
    // Python distributions use in-tree binary/library aliases. Preserve these
    // files, but never recurse through a link or remove a linked cache.
    if(!inside||inside==='..'||inside.startsWith('..'+path.sep)||path.isAbsolute(inside)||!target.isFile()||/\.py[co]$/i.test(file)||/\.py[co]$/i.test(resolved))throw Error('BYTECODE_LINK_REFUSED');
    preservedLinks.push(path.relative(root,file).split(path.sep).join('/'));continue;
   }
   if(stat.isDirectory()){await walk(file);if(entry.name==='__pycache__')caches.push(file);continue;}
   if(!/\.py[co]$/i.test(entry.name))continue;
   if(!stat.isFile())throw Error('BYTECODE_NOT_A_FILE');
   let source;
   if(path.basename(folder)==='__pycache__'){
    const name=entry.name.replace(/\.[^.]+(?:\.opt-\d+)?\.py[co]$/i,'.py');
    if(name===entry.name)throw Error('BYTECODE_CACHE_NAME_UNKNOWN');
    source=path.join(path.dirname(folder),name);
   }else source=file.slice(0,-1);
   const sourceStat=await fs.lstat(source).catch(()=>null);
   if(!sourceStat?.isFile()||sourceStat.isSymbolicLink())throw Error('BYTECODE_WITHOUT_SOURCE: '+path.relative(root,file));
   files.push({file,record:{file:path.relative(root,file).split(path.sep).join('/'),bytes:stat.size,sha256:hash(await fs.readFile(file)),source:path.relative(root,source).split(path.sep).join('/'),sourceSha256:hash(await fs.readFile(source))}});
  }
 }
 await walk(root);
 if(checkOnly&&files.length)throw Error('DISTRIBUTABLE_PYTHON_BYTECODE_FOUND');
 // Validate the entire plan before touching any file. This is a build-copy
 // transformation, never a user-profile cleanup or installed-app migration.
 if(!checkOnly){
  for(const file of files)await fs.unlink(file.file);
  for(const folder of caches)if(!(await fs.readdir(folder)).length)await fs.rmdir(folder);
 }
 return {schema:1,status:checkOnly?'PYTHON_BYTECODE_ABSENT':'PYTHON_BYTECODE_SANITIZED',removed:files.map(x=>x.record),count:files.length,preservedLinks,sourcePreserved:true};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{console.log(JSON.stringify(await sanitizeBytecode({directory:process.argv[2],scopeRoot:process.argv[3],checkOnly:process.argv.includes('--check-only')}),null,2));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
