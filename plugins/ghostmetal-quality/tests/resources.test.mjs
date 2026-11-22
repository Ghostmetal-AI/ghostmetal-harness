import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {externalResourcePath} from '../resources.mjs';

test('quality external resources map only known archives and fail closed',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-quality-resources-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert(path.basename(root).startsWith('gm-quality-resources-'));await fs.rm(root,{recursive:true,force:true});});
  for(const archive of ['app.asar','node_modules.asar']){
    await fs.writeFile(path.join(root,archive),'archive is a real file');
    const virtual=path.join(root,archive,'quality','helper.py'),physical=path.join(root,archive+'.unpacked','quality','helper.py');
    await fs.mkdir(path.dirname(physical),{recursive:true});await fs.writeFile(physical,'physical helper');
    assert.equal(externalResourcePath(virtual),physical);assert.equal(externalResourcePath(physical),physical);
    assert.equal(await fs.readFile(externalResourcePath(virtual),'utf8'),'physical helper');
    await fs.unlink(physical);
    assert.throws(()=>externalResourcePath(virtual),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});
    await fs.mkdir(physical);
    assert.throws(()=>externalResourcePath(virtual),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});
  }
  for(const ordinary of ['helper.py',path.join(root,'custom.asar','helper.py'),path.join(root,'app.asar-backup','helper.py')])assert.equal(externalResourcePath(ordinary),ordinary);
  for(const invalid of ['',null,undefined,{}])assert.throws(()=>externalResourcePath(invalid),/EXTERNAL_RESOURCE_PATH_INVALID/);
});
