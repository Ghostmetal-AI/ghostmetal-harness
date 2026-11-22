import fs from 'node:fs/promises';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex');
export function createLosslessOptimizer(root,{concurrency=2}={}){
 const memo=new Map(),queue=[];let active=0,sharp;
 const stats={optimized:0,cacheHits:0,skipped:0,beforeBytes:0,afterBytes:0,failures:0};
 const schedule=fn=>new Promise((resolve,reject)=>{queue.push({fn,resolve,reject});drain();});
 function drain(){while(active<concurrency&&queue.length){const job=queue.shift();active++;Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{active--;drain();});}}
 async function atomic(file,bytes){const tmp=file+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,bytes,{mode:0o600});await fs.rename(tmp,file);}
 async function encode(base,key){
  const dir=path.join(root,key.slice(0,2)),metaFile=path.join(dir,key+'.json'),dataFile=path.join(dir,key+'.webp');
  try{const m=JSON.parse(await fs.readFile(metaFile,'utf8'));if(m.source===key){if(m.skip){stats.cacheHits++;return base;}const data=await fs.readFile(dataFile);if(hash(data)===m.encoded&&m.width===base.width&&m.height===base.height){stats.cacheHits++;return{...base,data:new Uint8Array(data),bytes:data.length,mediaType:'image/webp'};}}}catch{}
  sharp??=(await import('sharp')).default;
  const input=Buffer.from(base.data),encoded=await sharp(input).webp({lossless:true,effort:4}).toBuffer();
  let good=encoded.length<input.length*0.95;
  if(good){const a=await sharp(input).ensureAlpha().raw().toBuffer({resolveWithObject:true}),b=await sharp(encoded).ensureAlpha().raw().toBuffer({resolveWithObject:true});good=a.info.width===b.info.width&&a.info.height===b.info.height&&a.data.equals(b.data);}
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  if(!good){stats.skipped++;await atomic(metaFile,JSON.stringify({source:key,skip:true}));return base;}
  await atomic(dataFile,encoded);await atomic(metaFile,JSON.stringify({source:key,encoded:hash(encoded),width:base.width,height:base.height,pixelVerified:true}));
  stats.optimized++;stats.beforeBytes+=input.length;stats.afterBytes+=encoded.length;
  return{...base,data:new Uint8Array(encoded),bytes:encoded.length,mediaType:'image/webp'};
 }
 async function optimize(base,signal){
  signal?.throwIfAborted();if(base.mediaType!=='image/png')return base;
  const key=hash(base.data);let operation=memo.get(key);
  if(!operation){operation=schedule(()=>encode(base,key)).catch(()=>{stats.failures++;return base;});memo.set(key,operation);if(memo.size>128)memo.delete(memo.keys().next().value);}
  let result;if(!signal)result=await operation;else result=await new Promise((resolve,reject)=>{const onAbort=()=>{signal.removeEventListener('abort',onAbort);reject(signal.reason??Error('Aborted'));};signal.addEventListener('abort',onAbort,{once:true});operation.then(x=>{signal.removeEventListener('abort',onAbort);resolve(x);},e=>{signal.removeEventListener('abort',onAbort);reject(e);});});
  signal?.throwIfAborted();if(result.data===base.data&&result.mediaType===base.mediaType)return base;
  return{...base,data:result.data,bytes:result.bytes,mediaType:result.mediaType};
 }
 return{optimize,status:()=>({...stats,active,queued:queue.length})};
}
