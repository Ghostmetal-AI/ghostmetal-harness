import fs from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const OFFICE_ASAR_COMPAT = Object.freeze(JSON.parse(readFileSync(new URL('../../packaging/office-asar-compat.json',import.meta.url),'utf8')));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const before='function installedPackageExists(name) {\n\treturn (require.resolve.paths(name) ?? []).some((directory) => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== void 0);\n}';
const after=`function installedPackageExists(name) {
\t// Electron ASAR returns null for both absent and invalid archives when errors are suppressed.
\treturn (require.resolve.paths(name) ?? []).some((directory) => {
\t\ttry { lstatSync(join(directory, name)); return true; }
\t\tcatch (error) { if (error?.code === "ENOENT") return false; throw error; }
\t});
}`;
const kitBefore='(fromKit.resolve.paths(name) ?? []).some((directory) => lstatSync(join(directory, name), { throwIfNoEntry: false }) !== void 0)';
const kitAfter=`(fromKit.resolve.paths(name) ?? []).some((directory) => {
\t\t\t\t\t// Electron ASAR returns null for both absent and invalid archives when errors are suppressed.
\t\t\t\t\ttry { lstatSync(join(directory, name)); return true; }
\t\t\t\t\tcatch (probeError) { if (probeError?.code === "ENOENT") return false; throw probeError; }
\t\t\t\t})`;

/** Text transformation is separately testable; the writer always pins full file bytes. */
export function patchOfficeProbeText(source){
 if(source.split(before).length!==2)throw Error('OFFICE_ASAR_PATCH_CONTEXT_MISMATCH');
 return source.replace(before,after);
}

export function patchOfficeKitProbeText(source){
 if(source.split(kitBefore).length!==2)throw Error('OFFICE_KIT_ASAR_PATCH_CONTEXT_MISMATCH');
 return source.replace(kitBefore,kitAfter);
}

export function patchOfficeModule(bytes,file){
 const pin=OFFICE_ASAR_COMPAT.files.find(row=>row.file===file);
 if(!pin||hash(bytes)!==pin.beforeSha256)throw Error('OFFICE_ASAR_PREIMAGE_MISMATCH: '+file);
 const patched=Buffer.from(patchOfficeProbeText(bytes.toString('utf8')));
 if(hash(patched)!==pin.afterSha256)throw Error('OFFICE_ASAR_POSTIMAGE_MISMATCH: '+file);
 return patched;
}

export function patchOfficeKitModule(bytes,file){
 const pin=OFFICE_ASAR_COMPAT.officeKit?.files.find(row=>row.file===file);
 if(!pin||hash(bytes)!==pin.beforeSha256)throw Error('OFFICE_KIT_ASAR_PREIMAGE_MISMATCH: '+file);
 const patched=Buffer.from(patchOfficeKitProbeText(bytes.toString('utf8')));
 if(hash(patched)!==pin.afterSha256)throw Error('OFFICE_KIT_ASAR_POSTIMAGE_MISMATCH: '+file);
 return patched;
}

/** The actual pinned resolver region is used by the real Electron ASAR regression. */
export function officeEngineRegion(bytes,file){
 const pin=OFFICE_ASAR_COMPAT.files.find(row=>row.file===file),digest=hash(bytes);
 if(!pin||![pin.beforeSha256,pin.afterSha256].includes(digest))throw Error('OFFICE_ASAR_UNRECOGNIZED_MODULE');
 const source=bytes.toString('utf8'),start=source.indexOf('//#region lib/types/engine.js');
 const end=source.indexOf('//#endregion',start);
 if(start<0||end<start)throw Error('OFFICE_ASAR_ENGINE_REGION_MISSING');
 return source.slice(start,end);
}

/** Apply only to a fresh Desktop staging tree; never update an installed runtime. */
export async function applyOfficeAsarCompatibility({runtime,evidenceRoot,upstreamCommit}){
 const pins=OFFICE_ASAR_COMPAT;
 if(upstreamCommit!==pins.upstreamCommit)throw Error('OFFICE_ASAR_UPSTREAM_MISMATCH');
 const root=path.join(runtime,'node_modules',pins.package),manifest=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
 if(manifest.name!==pins.package||manifest.version!==pins.version)throw Error('OFFICE_ASAR_PACKAGE_MISMATCH');
 const changes=[];
 for(const pin of pins.files){
  if(!['lib/index.js','lib/cli.js'].includes(pin.file))throw Error('OFFICE_ASAR_FILE_NOT_ALLOWED');
  const file=path.join(root,pin.file),stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink())throw Error('OFFICE_ASAR_NONREGULAR_FILE');
  const before=await fs.readFile(file),after=patchOfficeModule(before,pin.file);
  changes.push({file,after,record:{file:pin.file,beforeSha256:hash(before),afterSha256:hash(after)}});
 }
 // Both entrypoints must validate before the first mutation.
 if(changes.length!==2||new Set(changes.map(row=>row.record.file)).size!==2)throw Error('OFFICE_ASAR_ENTRYPOINTS_MISSING');
 const kitChanges=[];
 if(pins.officeKit){
  const kitRoot=path.join(runtime,'node_modules',pins.officeKit.package),kitManifest=JSON.parse(await fs.readFile(path.join(kitRoot,'package.json'),'utf8'));
  if(kitManifest.name!==pins.officeKit.package||kitManifest.version!==pins.officeKit.version)throw Error('OFFICE_KIT_ASAR_PACKAGE_MISMATCH');
  for(const pin of pins.officeKit.files){
   if(pin.file!=='lib/index.js')throw Error('OFFICE_KIT_ASAR_FILE_NOT_ALLOWED');
   const file=path.join(kitRoot,pin.file),stat=await fs.lstat(file);
   if(!stat.isFile()||stat.isSymbolicLink())throw Error('OFFICE_KIT_ASAR_NONREGULAR_FILE');
   const before=await fs.readFile(file),after=patchOfficeKitModule(before,pin.file);
   kitChanges.push({file,after,record:{file:pin.file,beforeSha256:hash(before),afterSha256:hash(after)}});
  }
  if(kitChanges.length!==1)throw Error('OFFICE_KIT_ASAR_ENTRYPOINTS_MISSING');
 }
 const record={schema:1,package:pins.package,version:pins.version,upstreamCommit,
  origin:'GhostMetal Desktop compatibility adaptation',reason:pins.reason,
  files:changes.map(row=>row.record),
  ...(pins.officeKit?{officeKit:{package:pins.officeKit.package,version:pins.officeKit.version,files:kitChanges.map(row=>row.record)}}:{}),
  scope:'Strict filesystem existence probe; preserve non-ENOENT errors and incomplete-package rejection.'};
 const evidence=Buffer.from(JSON.stringify(record,null,2)+'\n');
 await fs.writeFile(path.join(evidenceRoot,'office-asar-compatibility.json'),evidence,{flag:'wx'});
 for(const change of [...changes,...kitChanges])await fs.writeFile(change.file,change.after);
 return {...record,evidenceFile:'office-asar-compatibility.json',evidenceSha256:hash(evidence)};
}
