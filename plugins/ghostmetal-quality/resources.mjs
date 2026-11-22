import fs from 'node:fs';
import path from 'node:path';

// Keep quality independently installable. External Python/PowerShell cannot
// read Electron's virtual filesystem; only known archive segments are mapped.
export function externalResourcePath(file){
  if(typeof file!=='string'||!file)throw Error('EXTERNAL_RESOURCE_PATH_INVALID');
  let external=false;
  const parts=path.resolve(file).split(path.sep).map(part=>{
    const name=process.platform==='win32'?part.toLowerCase():part;
    if(name==='app.asar'||name==='node_modules.asar'){external=true;return part+'.unpacked';}
    if(name==='app.asar.unpacked'||name==='node_modules.asar.unpacked')external=true;
    return part;
  });
  if(!external)return file;
  const mapped=parts.join(path.sep);
  try{if(!fs.statSync(mapped).isFile())throw Error('not a file');}
  catch{throw Object.assign(Error('EXTERNAL_RESOURCE_UNAVAILABLE'),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});}
  return mapped;
}
