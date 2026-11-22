import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function tests(directory){
  if(!fs.existsSync(directory))return [];
  return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    if(['node_modules','.venv','__pycache__','.artifacts'].includes(entry.name))return [];
    const name=path.join(directory,entry.name);
    if(entry.isSymbolicLink())throw Error('Test source symlink refused');
    return entry.isDirectory()?tests(name):/\.test\.(?:mjs|js)$/.test(name)?[name]:[];
  });
}
const files=['plugins','tests','skills'].flatMap(dir=>tests(path.join(root,dir))).sort();
if(!files.length)throw Error('No tests found');
const result=spawnSync(process.execPath,['--test','--test-reporter=spec',...files],{cwd:root,stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exitCode=result.status??1;
