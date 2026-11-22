import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const OWNER='ghostmetal-laya-cache-v1';
// Resolve the user-selected boundary once (including macOS /var -> /private/var),
// then retain that canonical path. Links below the owned boundary remain refused.
export async function canonicalRoot(directory) {
  let at=path.resolve(directory);const missing=[];
  for(;;){try{return path.join(await fs.realpath(at),...missing.reverse());}
    catch(error){if(error.code!=='ENOENT')throw error;const parent=path.dirname(at);if(parent===at)throw error;missing.push(path.basename(at));at=parent;}}
}
export async function sha256(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
export async function noLinks(file) {
  let at=path.resolve(file);
  for (;;) {
    try {if((await fs.lstat(at)).isSymbolicLink())throw Error('SYMLINK_REFUSED');}
    catch(e){if(e.code!=='ENOENT')throw e;}
    const parent=path.dirname(at);if(parent===at)break;at=parent;
  }
  return path.resolve(file);
}
export function inside(root,relative) {
  if(typeof relative!=='string'||!relative||relative.includes('\\')||relative.includes(':')||relative.startsWith('/')||relative.split('/').some(x=>!x||x==='.'||x==='..'))throw Error('UNSAFE_ASSET_PATH');
  const file=path.resolve(root,relative),rel=path.relative(path.resolve(root),file);
  if(rel.startsWith('..')||path.isAbsolute(rel))throw Error('UNSAFE_ASSET_PATH');return file;
}
export async function atomicJSON(file,value) {
  await noLinks(file);await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  await fs.writeFile(temp,JSON.stringify(value,null,2)+'\n',{encoding:'utf8',flag:'wx',mode:0o600});
  try {await fs.rename(temp,file);}catch(e){await fs.unlink(temp).catch(()=>{});throw e;}
}
export async function ownedCache(parent,{create=false}={}) {
  if(typeof parent!=='string'||!path.isAbsolute(parent)||parent.includes('\0'))throw Error('ABSOLUTE_CACHE_PATH_REQUIRED');
  // Never adopt an arbitrary user directory. Only our namespaced child is mutable.
  const root=await noLinks(path.join(await canonicalRoot(parent),'.ghostmetal-laya-v1'));
  try {
    const marker=JSON.parse(await fs.readFile(path.join(root,'owner.json'),'utf8'));
    if(marker.owner!==OWNER)throw Error('CACHE_OWNER_MISMATCH');
  } catch(e) {
    if(e.code!=='ENOENT'||!create)throw e;
    try{if((await fs.readdir(root)).length)throw Error('NONEMPTY_UNOWNED_CACHE');}catch(read){if(read.code!=='ENOENT')throw read;}
    await fs.mkdir(root,{recursive:true});await atomicJSON(path.join(root,'owner.json'),{owner:OWNER});
  }
  return root;
}
export async function verifyAsset(root,asset) {
  if(!/^[a-f0-9]{64}$/.test(asset.sha256)||!Number.isSafeInteger(asset.bytes)||asset.bytes<1)throw Error('UNPINNED_ASSET');
  const file=await noLinks(inside(root,asset.path));
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size!==asset.bytes||(await sha256(file))!==asset.sha256)throw Error('ASSET_INTEGRITY_FAILED');
  return file;
}

export async function acquireCacheLock(root) {
  const file=await noLinks(path.join(root,'install.lock')),owner=randomUUID();
  for(let attempt=0;attempt<2;attempt++) {
    try {const handle=await fs.open(file,'wx',0o600);await handle.writeFile(JSON.stringify({pid:process.pid,owner}));await handle.close();
      return async()=>{try{const held=JSON.parse(await fs.readFile(file,'utf8'));if(held.owner===owner)await fs.unlink(file);}catch(e){if(e.code!=='ENOENT')throw e;}};
    }catch(e){
      if(e.code!=='EEXIST')throw e;
      let held;try{held=JSON.parse(await fs.readFile(file,'utf8'));}catch{throw Error('CACHE_BUSY');}
      if(!Number.isSafeInteger(held.pid)||held.pid<1)throw Error('CACHE_BUSY');
      try{process.kill(held.pid,0);throw Error('CACHE_BUSY');}catch(error){if(error.code!=='ESRCH')throw Error('CACHE_BUSY');}
      // Delete only a stale lock whose exact owner token is unchanged.
      if(JSON.parse(await fs.readFile(file,'utf8')).owner!==held.owner)throw Error('CACHE_BUSY');await fs.unlink(file);
    }
  }
  throw Error('CACHE_BUSY');
}
