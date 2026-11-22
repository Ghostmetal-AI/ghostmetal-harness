import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function readPinned(file,expected,label){
 const stat=await fs.lstat(file);
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('CARRIER_PATCH_NONREGULAR: '+label);
 const bytes=await fs.readFile(file);
 if(hash(bytes)!==expected)throw Error('CARRIER_PATCH_HASH_MISMATCH: '+label);
 return bytes;
}

/** Preserve reviewed upstream Desktop adaptations when composing the npm closure. */
export async function applyCarrierPatches({source,original,runtime,evidenceRoot,upstreamCommit}){
 const pins=JSON.parse(await fs.readFile(path.join(ROOT,'packaging/desktop-carrier-patches.json'),'utf8'));
 if(upstreamCommit!==pins.upstreamCommit)throw Error('CARRIER_PATCH_SOURCE_MISMATCH');
 const writes=[],evidence=[],records=[];
 // Validate every preimage, source patch and replacement before mutating anything.
 for(const patch of pins.patches){
  const patchBytes=await readPinned(path.join(source,patch.sourcePatch),patch.sourcePatchSha256,patch.sourcePatch);
  for(const root of [original,runtime]){
   const pkg=JSON.parse(await fs.readFile(path.join(root,'node_modules',patch.package,'package.json'),'utf8'));
   if(pkg.name!==patch.package||pkg.version!==patch.version)throw Error('CARRIER_PATCH_PACKAGE_MISMATCH');
  }
  for(const item of patch.files){
   const relative=path.join('node_modules',patch.package,item.file);
   await readPinned(path.join(runtime,relative),item.npmSha256,'npm '+relative);
   const bytes=await readPinned(path.join(original,relative),item.sourceSha256,'source '+relative);
   writes.push({file:path.join(runtime,relative),bytes});
   records.push({package:patch.package,version:patch.version,file:item.file,sourcePatch:patch.sourcePatch,
    sourcePatchSha256:patch.sourcePatchSha256,beforeSha256:item.npmSha256,afterSha256:item.sourceSha256});
  }
  evidence.push({file:path.basename(patch.sourcePatch),bytes:patchBytes});
 }
 const directory=path.join(evidenceRoot,'carrier-patches');
 try{await fs.lstat(directory);throw Error('CARRIER_PATCH_EVIDENCE_EXISTS');}catch(error){if(error.code!=='ENOENT')throw error;}
 await fs.mkdir(directory);
 for(const item of evidence)await fs.writeFile(path.join(directory,item.file),item.bytes,{flag:'wx'});
 for(const item of writes)await fs.writeFile(item.file,item.bytes);
 return records;
}
