import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {sha256} from '../../scripts/runtime/overlay.mjs';
import {auditEmbedded} from '../../scripts/runtime/embedded-audit.mjs';
async function fixture(t){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-vendor-audit-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const pkg=path.join(directory,'node_modules/synthetic-ui');await fs.mkdir(pkg,{recursive:true});
  await fs.writeFile(path.join(pkg,'client.js'),'synthetic bytes');
  return{directory,pkg,manifest:{packages:[{name:'synthetic-ui',files:[{path:'client.js',afterSha256:sha256('synthetic bytes')}],embeddedDependencies:[{name:'dompurify',version:'3.4.17'}]}]}};
}
test('embedded audit checks exact client bytes and sends only public package versions',async t=>{
  const f=await fixture(t);let calls=0;
  const result=await auditEmbedded(f.directory,{manifest:f.manifest,fetchImpl:async(url,options)=>{
    calls++;assert.equal(url,'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk');
    assert.deepEqual(JSON.parse(options.body),{dompurify:['3.4.17']});assert.equal(options.redirect,'error');assert(!options.headers.Authorization);
    return Response.json({});
  }});
  assert.equal(result.status,'EMBEDDED_VENDOR_AUDIT_PASSED');assert.equal(calls,1);
  await fs.appendFile(path.join(f.pkg,'client.js'),'changed');
  await assert.rejects(auditEmbedded(f.directory,{manifest:f.manifest,fetchImpl:async()=>{calls++;throw Error();}}),/HASH_MISMATCH/);assert.equal(calls,1);
});
test('an embedded advisory fails even when the installed npm graph would be clean',async t=>{
  const f=await fixture(t),report={dompurify:[{id:1,title:'Synthetic regression',severity:'critical',vulnerable_versions:'<=3.4.17'}]};
  const result=await auditEmbedded(f.directory,{manifest:f.manifest,fetchImpl:async()=>Response.json(report)});
  assert.equal(result.status,'EMBEDDED_VENDOR_AUDIT_FAILED');assert.equal(result.advisories.length,1);assert.equal(result.reportSha256,sha256(JSON.stringify(report)));
});
test('unavailable and malformed embedded audits cannot become a clean report',async t=>{
  const f=await fixture(t);
  for(const fetchImpl of [async()=>{throw Error('offline');},async()=>new Response('{}',{status:503}),async()=>Response.json([]),async()=>Response.json({dompurify:[{}]})]){
    await assert.rejects(auditEmbedded(f.directory,{manifest:f.manifest,fetchImpl}),/AUDIT_UNAVAILABLE/);
  }
  await assert.rejects(auditEmbedded(f.directory,{manifest:{packages:[]}}),/INVENTORY_MISSING/);
});
