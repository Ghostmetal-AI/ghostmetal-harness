import fs from 'node:fs/promises';
import path from 'node:path';
import {inside,noLinks,verifyAsset} from './files.mjs';

// Caller supplies only source-owned pins. UI/model input cannot set a download URL.
export async function downloadAsset(root,asset,{signal,onProgress=()=>{},fetchImpl=fetch,idleMs=30000}={}) {
  if(!/^[a-f0-9]{64}$/.test(asset.sha256)||!Number.isSafeInteger(asset.bytes)||asset.bytes<1)throw Error('UNPINNED_ASSET');
  if(new URL(asset.url).protocol!=='https:')throw Error('HTTPS_REQUIRED');
  signal?.throwIfAborted();
  const file=await noLinks(inside(root,asset.path)),part=await noLinks(file+'.part');
  try{await verifyAsset(root,asset);onProgress(asset.bytes,asset.bytes);return file;}catch(e){if(e.code!=='ENOENT')throw e;}
  await fs.mkdir(path.dirname(file),{recursive:true});
  let offset=0;try{offset=(await fs.stat(part)).size;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(offset>asset.bytes)throw Error('PARTIAL_SIZE_INVALID');
  if(offset===asset.bytes){await verifyAsset(root,{...asset,path:asset.path+'.part'});await fs.rename(part,file);return file;}
  const local=new AbortController(),abort=()=>local.abort(signal?.reason);signal?.addEventListener('abort',abort,{once:true});
  let timer,handle,reader;
  const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>local.abort(Error('DOWNLOAD_IDLE_TIMEOUT')),idleMs);timer.unref?.();};
  try {
    arm();const response=await fetchImpl(asset.url,{signal:local.signal,headers:offset?{Range:`bytes=${offset}-`}: {}});
    if(!response.ok)throw Error('DOWNLOAD_HTTP_'+response.status);
    if(offset&&response.status===206) {
      const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range')??'');
      if(!match||Number(match[1])!==offset||Number(match[3])!==asset.bytes)throw Error('RESUME_RANGE_INVALID');
    } else if(response.status===200) offset=0;
    else if(response.status!==206||offset===0)throw Error('DOWNLOAD_STATUS_INVALID');
    const length=response.headers.get('content-length');
    if(length!==null&&Number(length)!==asset.bytes-offset)throw Error('DOWNLOAD_SIZE_INVALID');
    handle=await fs.open(part,offset?'a':'w',0o600);reader=response.body.getReader();
    onProgress(offset,asset.bytes);
    for(;;){arm();const {done,value}=await reader.read();if(done)break;local.signal.throwIfAborted();if(offset+value.length>asset.bytes)throw Error('DOWNLOAD_SIZE_EXCEEDED');await handle.write(value);offset+=value.length;onProgress(offset,asset.bytes);}
    await handle.sync();await handle.close();handle=null;
    if(offset!==asset.bytes)throw Error('DOWNLOAD_TRUNCATED');
    await verifyAsset(root,{...asset,path:asset.path+'.part'});await fs.rename(part,file);return file;
  } finally {
    clearTimeout(timer);signal?.removeEventListener('abort',abort);local.abort();await reader?.cancel().catch(()=>{});await handle?.close();
  }
}
