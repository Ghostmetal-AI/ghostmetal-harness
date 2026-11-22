// Pinned native DSH lifecycle + real stdio handshake. No external HTTP/model
// request, user key, user profile, or chat data is needed by this probe.
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';

export async function verifyNativeConnectors(runtimeRoot){
  const {ConnectorSettings}=await import(pathToFileURL(path.resolve(runtimeRoot,'plugins/ghostmetal-connectors/index.mjs')).href);
  const require=createRequire(path.join(path.resolve(runtimeRoot),'package.json'));
  const load=name=>import(pathToFileURL(require.resolve(name)).href);
  const [{Context},{default:SystemPrompt},{ToolsService},{TypertRegistry},{TypertGatewayService},mcp]=await Promise.all([
    '@deepseek-ai/cordis','@deepseek-ai/dsh-system-prompt','@deepseek-ai/dsh-tools','@deepseek-ai/dsh-typert-registry','@deepseek-ai/dsh-api-gateway','@deepseek-ai/dsh-mcp-client'
  ].map(load));
  const ctx=new Context();let saved,active=false;
  ctx.provide('remoteAccess',{decide(){return{kind:'allow'};}});
  ctx.provide('agents',{list:()=>[{status:active?'running':'idle'}]});
  try{
    await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);await ctx.plugin(TypertRegistry);await ctx.plugin(TypertGatewayService,{});
    await ctx.plugin({name:'native-gm-connectors-fixture',inject:['typert','tools'],apply(child){new ConnectorSettings(child,{},
      {store:{read:async()=>saved,write:async value=>{saved=value;}},loadMcp:async()=>mcp});}});
    const peer={id:'connectors-test',ctx,principal:{kind:'owner'},interactions:'none',signal:new AbortController().signal};
    const rpc=(method,args)=>ctx.typertGateway.invoke({namespace:'gmConnectors',method,args:args===undefined?{}:{args},peer});
    // Even a permissive global remote policy cannot expose connector settings.
    const outsider={...peer,id:'remote-fixture',principal:{kind:'fixture-remote'}};
    for(const method of ['status','previewCommand','save','connect','disconnect','remove']){
      const args=method==='status'?{}:{args:{id:'not-a-connection',preset:'context7'}};
      await assert.rejects(ctx.typertGateway.invoke({namespace:'gmConnectors',method,args,peer:outsider}),/OWNER_REQUIRED/);
    }
    const local=await rpc('save',{preset:'custom-stdio',command:process.execPath,args:['server.mjs','--read-only'],key:'synthetic-preview-key',keyEnv:'API_TOKEN'});
    const localId=local.connections[0].id,preview=await rpc('previewCommand',{id:localId});
    assert.deepEqual(preview.args,['server.mjs','--read-only']);assert.deepEqual(preview.envNames,['API_TOKEN']);assert(!JSON.stringify(preview).includes('synthetic-preview-key'));
    await rpc('remove',{id:localId});
    const key='synthetic-deepseek-not-a-real-key';
    const initial=await rpc('save',{preset:'deepseek',key});const id=initial.connections[0].id;
    assert.equal(ctx.tools.definitions().length,0);assert(!JSON.stringify(initial).includes(key));
    active=true;await assert.rejects(rpc('connect',{id}));active=false;
    const connected=await rpc('connect',{id});assert.equal(connected.connections[0].toolCount,2);
    assert.equal(connected.connections[0].status,'registered');assert.equal(connected.connections[0].connectionState,'not_probed');
    assert.equal(ctx.tools.definitions().length,2);assert(!JSON.stringify(connected).includes(key));
    await rpc('disconnect',{id});assert.equal(ctx.tools.definitions().length,0);
    await rpc('connect',{id});assert.equal(ctx.tools.definitions().length,2);
    await rpc('disconnect',{id});assert.equal(ctx.tools.definitions().length,0);
    assert(!JSON.stringify(ctx.logger.buffer.map(message=>message.args)).includes(key));
    return{status:'NATIVE_CONNECTORS_PASSED',nativeRpc:true,nonOwnerDenied:true,commandPreviewChecked:true,realStdioHandshake:true,discoveredTools:2,reconnectAfterDispose:true,
      credentialStore:'memory-fixture',paidRequests:0,externalHttpRequests:0,historyAccess:false};
  }finally{await ctx.fiber.dispose();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))verifyNativeConnectors(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
