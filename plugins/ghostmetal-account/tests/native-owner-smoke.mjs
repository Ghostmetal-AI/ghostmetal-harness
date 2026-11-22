// Native RPC authority check with a permissive global remote policy, synthetic
// account data, and a fresh isolated Windows DPAPI file. No external requests.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import * as account from '../index.js';

export async function verifyNativeAccountOwner(runtimeRoot){
  assert.equal(process.platform,'win32','This probe exercises the Windows DPAPI store; other platforms need a native store qualification.');
  const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
  const [{Context},{TypertRegistry},{TypertGatewayService}]=await Promise.all([
    '@deepseek-ai/cordis','@deepseek-ai/dsh-typert-registry','@deepseek-ai/dsh-api-gateway'
  ].map(name=>import(pathToFileURL(require.resolve(name)).href)));
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'gm-owner-probe-'));
  const ctx=new Context(),originalFetch=globalThis.fetch,originalKey=process.env.GHOSTMETAL_API_KEY;
  let requests=0;
  try{
    ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
    ctx.provide('credentials',{resolve:async()=>undefined,describe:async()=>({configured:false}),set:async()=>{},unset:async()=>{}});
    globalThis.fetch=async url=>{requests++;assert.equal(url,'https://api.ghostmetal.io/v1/account');
      return Response.json({object:'account',state:'authenticated',account_id:'synthetic-owner-fixture'});};
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    await ctx.plugin(account,{keyPath:path.join(directory,'fixture.dpapi')});
    const peer={id:'account-fixture',ctx,principal:{kind:'fixture-remote'},interactions:'none',signal:new AbortController().signal};
    const owner={...peer,id:'account-owner',principal:{kind:'owner'}};
    const invoke=(method,args,caller=owner)=>ctx.typertGateway.invoke({namespace:'gmAccount',method,args:args===undefined?{}:{args},peer:caller});
    const rejectRemote=async()=>{for(const method of ['status','refresh','login','logout'])await assert.rejects(invoke(method,method==='login'?{key:'gm1_SYNTHETIC_NOT_A_REAL_KEY'}:undefined,peer),/OWNER_REQUIRED/);};
    assert.equal((await invoke('status')).status,'signed-out');
    await rejectRemote();assert.equal(requests,0);
    const key='gm1_SYNTHETIC_NOT_A_REAL_KEY';
    const signedIn=await invoke('login',{key});assert.equal(signedIn.status,'ready');assert(!JSON.stringify(signedIn).includes(key));
    assert.equal(await ctx.gmAccount.core.credential(),key);assert.equal(requests,1);
    await rejectRemote();assert.equal(requests,1);assert.equal((await invoke('status')).hasKey,true);
    assert.equal((await invoke('refresh')).status,'ready');assert.equal(requests,2);
    assert.equal((await invoke('logout')).hasKey,false);assert.equal(await ctx.gmAccount.core.credential(),undefined);
    return{status:'NATIVE_ACCOUNT_OWNER_PASSED',nonOwnerDenied:true,permissiveGlobalPolicy:true,ownerRpcPreserved:true,
      isolatedEncryptedStore:true,paidRequests:0,externalHttpRequests:0,historyAccess:false};
  }finally{
    globalThis.fetch=originalFetch;
    if(originalKey===undefined)delete process.env.GHOSTMETAL_API_KEY;else process.env.GHOSTMETAL_API_KEY=originalKey;
    await ctx.fiber.dispose();
    assert.equal(path.dirname(directory),os.tmpdir());
    await fs.rm(directory,{recursive:true,force:true});
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyNativeAccountOwner(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
