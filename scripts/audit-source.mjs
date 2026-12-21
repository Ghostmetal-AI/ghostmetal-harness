import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectSource} from './source-policy.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const skip=new Set(['.git','node_modules','.build','.cache','.artifacts','.private','__pycache__','.venv','target']);
const issues=[];
let files=0;
function visit(directory){
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    if(skip.has(entry.name))continue;
    const file=path.join(directory,entry.name),relative=path.relative(root,file).replaceAll('\\','/');
    if(entry.isSymbolicLink()){issues.push({file:relative,kind:'symlink'});continue;}
    if(entry.isDirectory()){
      if(['home-gm','sessions','attachments','secrets','snapshots','traces'].includes(entry.name))issues.push({file:relative,kind:'user-state-directory'});
      else visit(file);
      continue;
    }
    files++;
    if(/\.(?:sqlite(?:-wal|-shm)?|db|dpapi|p12|pfx|pem|jsonl)$/i.test(entry.name)||/^\.env(?:\.|$)/.test(entry.name))issues.push({file:relative,kind:'forbidden-artifact'});
    if(fs.statSync(file).size>5*1024*1024){issues.push({file:relative,kind:'oversized-source'});continue;}
    const text=fs.readFileSync(file,'utf8');
    // Only emit file/kind, never a matched key or source line.
    for(const kind of inspectSource(relative,text))issues.push({file:relative,kind});
  }
}
visit(root);
console.log(JSON.stringify({status:issues.length?'failed':'passed',files,issues},null,2));
process.exitCode=issues.length?1:0;
