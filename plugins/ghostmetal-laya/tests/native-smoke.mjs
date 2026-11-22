// Test the actual DSH gateway boundary with a permissive global remote policy.
// The synthetic core cannot download, start Python, read chat data or write files.
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import os from 'node:os';

// Exercise the actual public plugin entry and the gateway's transport route,
// not only an independently constructed service/direct invoke shortcut.
export async function verifyNativeLayaMount(runtimeRoot){
  const root=path.resolve(runtimeRoot),require=createRequire(path.join(root,'package.json'));
  const load=name=>import(pathToFileURL(require.resolve(name)).href);
  const [{Context},{TypertRegistry},{TypertGatewayService},plugin]=await Promise.all([
    ...['@deepseek-ai/cordis','@deepseek-ai/dsh-typert-registry','@deepseek-ai/dsh-api-gateway'].map(load),
    import(pathToFileURL(path.join(root,'plugins/ghostmetal-laya/index.js')).href)
  ]);
  const dir=await mkdtemp(path.join(os.tmpdir(),'gm-laya-native-mount-')),stateDir=path.join(dir,'state');
  const ctx=new Context(),tools=[],routes=[];
  ctx.provide('tools',{register:tool=>{tools.push(tool);}});
  ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
  ctx.provide('connection',{rpc:{intercept(prefix,matches,dispatch){routes.push({prefix,matches,dispatch});}}});
  try{
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    const route=routes.find(item=>item.prefix==='/api'),endpoint='gmLayaSettings/status';assert(route);
    assert.equal(route.matches(endpoint),false); // populate the pre-mount claim cache
    const mounted=ctx.plugin(plugin,{stateDir});await mounted;
    assert.equal(route.matches(endpoint),true,'public Laya mount must claim the actual /api route');
    const controller=new AbortController(),peer={id:'laya-mount-test',ctx,principal:{kind:'owner'},interactions:'none',signal:controller.signal};
    for(let i=0;i<2;i++){
      const reply=await route.dispatch(endpoint,{args:{}},controller.signal,peer);
      assert.equal(reply.ok,true);assert.equal(reply.value.phase,'uninstalled');assert.equal(reply.value.workerRunning,false);
      assert.equal(reply.value.settings.deferred,false);
    }
    const denied=await route.dispatch('gmLayaSettings/configure',{args:{args:{deferred:true}}},controller.signal,{...peer,principal:{kind:'fixture-remote'}});
    assert.equal(denied.ok,false);assert.match(denied.error.message,/OWNER_REQUIRED/);
    assert.deepEqual(tools.map(tool=>tool.name),['local_route_advice']);
    await assert.rejects(stat(stateDir),{code:'ENOENT'});
    assert(!ctx.logger.buffer.some(item=>item.args.some(arg=>String(arg?.message??arg).includes('Invalid effect'))));
    await mounted.dispose();assert.equal(route.matches(endpoint),false,'unmount removes the transport route claim');
    return{status:'NATIVE_LAYA_MOUNT_PASSED',publicEntry:true,transportDispatch:true,downloads:0,modelLoads:0,historyAccess:false};
  }finally{await ctx.fiber.dispose();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert(path.basename(dir).startsWith('gm-laya-native-mount-'));await rm(dir,{recursive:true,force:true});}
}

export async function verifyNativeLaya(runtimeRoot){
  const {LayaSettings}=await import(pathToFileURL(path.resolve(runtimeRoot,'plugins/ghostmetal-laya/settings-service.js')).href);
  const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
  const load=name=>import(pathToFileURL(require.resolve(name)).href);
  const [{Context},{TypertRegistry},{TypertGatewayService}]=await Promise.all([
    '@deepseek-ai/cordis','@deepseek-ai/dsh-typert-registry','@deepseek-ai/dsh-api-gateway'
  ].map(load));
  const ctx=new Context(),calls=[];
  ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
  const core={ready:Promise.resolve(),...Object.fromEntries(['status','configure','install','cancel','probe','start','stop'].map(name=>[name,async()=>{calls.push(name);return{phase:'synthetic'};}]))};
  try{
    await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    await ctx.plugin({name:'native-gm-laya-fixture',inject:['typert'],apply(child){new LayaSettings(child,core);}});
    const peer={id:'laya-test',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
    for(const method of ['status','configure','install','cancel','probe','start','stop']){
      const args=method==='configure'?{args:{deferred:true}}:{};
      await assert.rejects(ctx.typertGateway.invoke({namespace:'gmLayaSettings',method,args,peer:{...peer,principal:{kind:'fixture-remote'}}}),/OWNER_REQUIRED/);
    }
    assert.deepEqual(calls,[]);
    for(const method of ['status','configure','install','cancel','probe','start','stop']){
      const args=method==='configure'?{args:{deferred:true}}:{};
      await ctx.typertGateway.invoke({namespace:'gmLayaSettings',method,args,peer});
      assert(calls.includes(method));
    }
    const mount=await verifyNativeLayaMount(runtimeRoot);
    return{status:'NATIVE_LAYA_OWNER_GUARD_PASSED',nativeRpc:true,nonOwnerDenied:7,ownerAllowed:7,mount,downloads:0,modelLoads:0,historyAccess:false};
  }finally{await ctx.fiber.dispose();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyNativeLaya(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
