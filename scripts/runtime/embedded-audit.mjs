import fs from 'node:fs/promises';
import {sha256,relativePath,verifyPlainFile} from './overlay.mjs';

const ENDPOINT='https://registry.npmjs.org/-/npm/v1/security/advisories/bulk';
// npm audit cannot discover dependencies bundled into a published client.js.
// This inventory is explicit and byte-bound; it is not a universal SBOM scanner.
export async function auditEmbedded(directory,{manifest,fetchImpl=globalThis.fetch}={}){
  manifest??=JSON.parse(await fs.readFile(new URL('../../patches/runtime-overlay.json',import.meta.url),'utf8'));
  const vendors=[],query={};
  for(const pkg of manifest.packages??[]){
    if(!pkg.embeddedDependencies?.length)continue;
    const pkgRoot=relativePath(directory,'node_modules/'+pkg.name);
    for(const file of pkg.files){
      const bytes=await fs.readFile(await verifyPlainFile(pkgRoot,file.path));
      if(sha256(bytes)!==file.afterSha256)throw Error('EMBEDDED_VENDOR_HASH_MISMATCH');
    }
    for(const vendor of pkg.embeddedDependencies){
      if(!/^[a-z0-9@/_.-]+$/.test(vendor.name)||!/^\d+\.\d+\.\d+$/.test(vendor.version))throw Error('INVALID_EMBEDDED_VENDOR_INVENTORY');
      query[vendor.name]??=[];
      if(!query[vendor.name].includes(vendor.version))query[vendor.name].push(vendor.version);
      vendors.push({name:vendor.name,version:vendor.version,embeddedIn:pkg.name,files:pkg.files.map(f=>({path:f.path,sha256:f.afterSha256}))});
    }
  }
  if(!vendors.length)throw Error('EMBEDDED_VENDOR_INVENTORY_MISSING');
  let raw,report;
  try{
    const response=await fetchImpl(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(query),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok||!response.body)throw Error();
    let total=0;const chunks=[];
    for await(const chunk of response.body){total+=chunk.length;if(total>2097152)throw Error();chunks.push(chunk);}
    raw=Buffer.concat(chunks).toString('utf8');report=JSON.parse(raw);
    if(!report||Array.isArray(report)||typeof report!=='object')throw Error();
    for(const [name,rows]of Object.entries(report)){
      if(!Object.hasOwn(query,name)||!Array.isArray(rows))throw Error();
      for(const row of rows)if(!row||typeof row.title!=='string'||typeof row.vulnerable_versions!=='string'||!['info','low','moderate','high','critical'].includes(row.severity))throw Error();
    }
  }catch{throw Error('EMBEDDED_VENDOR_AUDIT_UNAVAILABLE');}
  const advisories=Object.entries(report).flatMap(([name,rows])=>rows.map(row=>({package:name,...row})));
  return{status:advisories.length?'EMBEDDED_VENDOR_AUDIT_FAILED':'EMBEDDED_VENDOR_AUDIT_PASSED',vendors,advisories,reportSha256:sha256(raw),rawReport:raw,
    scope:'Explicit hash-verified embedded vendor inventory only; does not discover every bundled dependency.'};
}
