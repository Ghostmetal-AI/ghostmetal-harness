import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {stageElectronDirectory} from '../scripts/desktop/stage-electron.mjs';

test('Electron staging creates independent files and rejects linked inputs',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-electron-stage-test-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const source=path.join(root,'source');await fs.mkdir(path.join(source,'resources'),{recursive:true});
 await fs.writeFile(path.join(source,'electron.exe'),'synthetic executable');
 await fs.writeFile(path.join(source,'resources','data'),'synthetic resource');
 const destination=path.join(root,'staged');
 assert.equal(await stageElectronDirectory(source,destination),path.join(destination,'electron.exe'));
 await fs.writeFile(path.join(source,'electron.exe'),'changed source');
 assert.equal(await fs.readFile(path.join(destination,'electron.exe'),'utf8'),'synthetic executable');
 assert.equal(await fs.readFile(path.join(destination,'resources','data'),'utf8'),'synthetic resource');
 await fs.symlink(path.join(source,'resources'),path.join(source,'linked'),process.platform==='win32'?'junction':'dir');
 await assert.rejects(stageElectronDirectory(source,path.join(root,'rejected')),/ELECTRON_STAGE_NONREGULAR_FILE/);
});
