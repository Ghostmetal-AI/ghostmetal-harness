import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Create new files so the temporary build directory supplies their Windows
// integrity label. Copying or linking files can retain a low source label.
export async function stageElectronDirectory(source, destination) {
 await fs.mkdir(destination);
 async function copy(from,to) {
  for (const entry of await fs.readdir(from,{withFileTypes:true})) {
   const input=path.join(from,entry.name),output=path.join(to,entry.name);
   if(entry.isDirectory()){await fs.mkdir(output);await copy(input,output);continue;}
   if(!entry.isFile())throw Error('ELECTRON_STAGE_NONREGULAR_FILE');
   const bytes=await fs.readFile(input);
   await fs.writeFile(output,bytes,{flag:'wx'});
   const staged=await fs.readFile(output);
   const sha=data=>createHash('sha256').update(data).digest('hex');
   if(sha(bytes)!==sha(staged))throw Error('ELECTRON_STAGE_HASH_MISMATCH');
  }
 }
 await copy(source,destination);
 return path.join(destination,'electron.exe');
}
