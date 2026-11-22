import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'../..');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

// A previous native qualification is reusable only as the exact reviewed CI
// artifact, never as an arbitrary user-provided "passed" JSON receipt.
export async function stageVerifiedNarbReuse({source,output,directory,target,lock,changes}){
 const pins=JSON.parse(await fs.readFile(path.join(root,'packaging/narb-preview-reuse.json')));
 const pin=pins.targets[target];if(!pin)throw Error('NARB_REUSE_TARGET_NOT_PINNED');
 const evidence=[];
 for(const [file,expected]of Object.entries(pin.files)){
  const bytes=await fs.readFile(path.join(directory,file));
  if(hash(bytes)!==expected)throw Error('NARB_REUSE_EVIDENCE_HASH_MISMATCH: '+file);
  evidence.push({file,bytes});
 }
 const receipt=JSON.parse(evidence.find(row=>row.file==='qualification.json').bytes);
 if(receipt.status!=='EXACT_FINGERPRINT_NATIVE_AND_ELECTRON_TESTS_PASSED'||receipt.target!==target||
  receipt.sourceCommit!==lock.commit||receipt.electron!==lock.electron||JSON.stringify(receipt.changes)!==JSON.stringify(changes))
  throw Error('NARB_REUSE_QUALIFICATION_MISMATCH');
 const suffix={ 'win-x64':'win32-x64-msvc' }[target];
 const replacements=[];
 for(const family of ['require-builtin','internal-loader']){
  const name='node-addon-'+family+'-'+suffix;
  const row=receipt.binaries.find(item=>item.package===name&&item.file===name+'.node');
  if(!row)throw Error('NARB_REUSE_BINARY_MISSING');
  const bytes=await fs.readFile(path.join(directory,row.file));
  if(bytes.length!==row.bytes||hash(bytes)!==row.sha256)throw Error('NARB_REUSE_BINARY_HASH_MISMATCH');
  replacements.push({destination:path.join(source,'packages',family,suffix,'prebuilt',suffix+'-napi-v9.node'),bytes});
 }
 for(const {destination,bytes}of replacements){await fs.mkdir(path.dirname(destination),{recursive:true});await fs.writeFile(destination,bytes);}
 const saved=path.join(output,'reused-native-qualification');await fs.mkdir(saved);
 for(const {file,bytes}of evidence)await fs.writeFile(path.join(saved,file),bytes,{flag:'wx'});
 return {source:pin.source,receiptSha256:pin.files['qualification.json'],profileTestSha256:pin.files['profile-test.log'],
  nativeCompilation:'reused-exact-CI-binaries',profileRejectionTest:'verified-prior-CI-evidence',localNodeAndElectronTests:'required'};
}
