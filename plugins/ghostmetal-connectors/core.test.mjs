import test from 'node:test';
import assert from 'node:assert/strict';
import {Connectors} from './core.mjs';
import {validateConnection,bridgeConfig} from './presets.mjs';
import {deepseekCall} from './deepseek-server.mjs';
import {connectorBusy} from './index.mjs';

function fixture(){let saved;const mounted=[],disposed=[];let fail=false,busy=false;
  const store={async read(){return saved;},async write(value){if(fail)throw Error();saved=value;}};
  const connect=async(id,value)=>{mounted.push({id,value});return{toolCount:2,async dispose(){disposed.push(id);}};};
  return{store,mounted,disposed,connect,get saved(){return saved;},fail:value=>{fail=value;},busy:value=>{busy=value;},core:new Connectors({store,connect,busy:()=>busy})};}
test('MCP setup never starts on save; key is excluded from public responses; explicit connection persists across restart',async()=>{
  const f=fixture(),secret='synthetic-private-value';
  await f.core.save({preset:'deepseek',key:secret});assert.equal(f.mounted.length,0);
  const s=await f.core.status();assert(!JSON.stringify(s).includes(secret));const id=s.connections[0].id;
  await f.core.connect({id});assert.equal(f.mounted.length,1);assert.equal(f.mounted[0].value.key,secret);
  await f.core.close();assert.deepEqual(f.disposed,[id]);
  const second=new Connectors({store:f.store,connect:f.connect});await second.restore();assert.equal(f.mounted.length,2);
  await second.disconnect({id});await second.close();
  const third=new Connectors({store:f.store,connect:f.connect});await third.restore();assert.equal(f.mounted.length,2);await third.close();
});
test('local command needs separate explicit confirmation and settings changes wait for active turns',async()=>{
  const f=fixture(),command=process.execPath;
  await f.core.save({preset:'custom-stdio',command,args:['example.mjs'],key:'synthetic',keyEnv:'EXAMPLE_TOKEN'});
  const id=(await f.core.status()).connections[0].id;
  await assert.rejects(f.core.connect({id}),/CONFIRMATION/);assert.equal(f.mounted.length,0);
  f.busy(true);await assert.rejects(f.core.connect({id,confirmCommand:true}),/ACTIVE_TURN/);f.busy(false);
  const review=await f.core.previewCommand({id});await f.core.connect({id,confirmCommand:true,reviewToken:review.reviewToken});await assert.rejects(f.core.remove({id}),/DISCONNECT/);
  await f.core.disconnect({id});await f.core.remove({id});assert.equal((await f.core.status()).connections.length,0);await f.core.close();
});
test('failed key store cannot overwrite existing settings or leave an unrecorded running connector',async()=>{
  const f=fixture();await f.core.save({preset:'context7'});const id=(await f.core.status()).connections[0].id;
  f.fail(true);await assert.rejects(f.core.connect({id}),/STORE/);assert.deepEqual(f.disposed,[id]);
  await assert.rejects(f.core.save({preset:'github',key:'synthetic'}),/STORE/);assert.equal((await f.core.status()).connections.length,1);
  await f.core.close();const broken=new Connectors({store:{read:async()=>'{broken'},connect:f.connect});await broken.ready;
  await assert.rejects(broken.save({preset:'context7'}),/STORE/);assert.equal((await broken.status()).connections.length,0);
});
test('presets have fixed official destinations; custom URLs cannot contain secrets or downgrade nonlocal transport',()=>{
  assert.equal(bridgeConfig('example',validateConnection({preset:'github',key:'synthetic',url:'https://invalid.example'})).url,'https://api.githubcopilot.com/mcp/readonly');
  assert.equal(bridgeConfig('example',validateConnection({preset:'context7',key:'synthetic'})).headers.Authorization,'Bearer synthetic');
  for(const url of ['http://example.com/mcp','https://user:pass@example.com/mcp','https://example.com/mcp?key=secret'])assert.throws(()=>validateConnection({preset:'custom-http',url}));
  assert.equal(validateConnection({preset:'custom-http',url:'http://127.0.0.1:4000/mcp'}).url,'http://127.0.0.1:4000/mcp');
  assert.throws(()=>validateConnection({preset:'custom-stdio',command:process.execPath,args:[],key:'x',keyEnv:'NODE_OPTIONS'}));
  for(const badUrl of [
    'https://[::ffff:169.254.169.254]/mcp',
    'https://[fd00:ec2::254]/mcp',
    'https://metadata.goog/mcp',
    'https://0.0.0.0/mcp',
    'https://[::]/mcp',
  ]){
    assert.throws(()=>validateConnection({preset:'custom-http',url:badUrl}),/CONNECTOR_URL_FORBIDDEN_HOST/,badUrl);
  }
  for(const envKey of ['ZDOTDIR','CDPATH','IFS','GIT_SSH_COMMAND','GIT_EXEC_PATH','GIT_CONFIG_GLOBAL','GM_SIDECAR_TOKEN','GM_RUST_RPC_TOKEN','GM_CLI_BRIDGE_TOKEN']){
    assert.throws(()=>validateConnection({preset:'custom-stdio',command:process.execPath,args:[],key:'synthetic-secret-val',keyEnv:envKey}),/RESERVED_SECRET_ENV_NAME/,envKey);
  }
});
test('DeepSeek receives only bounded explicit evidence, single request, finite output and live model IDs',async()=>{
  const calls=[];const fetchImpl=async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify(url.endsWith('/models')?{data:[{id:'current-provider-model'}]}:{model:'current-provider-model',choices:[{message:{content:'Evidence missing.'},finish_reason:'stop'}],usage:{total_tokens:3}}));};
  const options={key:'synthetic',fetchImpl};
  assert.equal((await deepseekCall('models',{},options)).models[0].id,'current-provider-model');
  await deepseekCall('review',{model:'current-provider-model',task:'Review',evidence:'Some evidence'},options);
  assert.equal(calls.length,2);const body=JSON.parse(calls[1].init.body);assert.equal(body.messages.length,2);assert.equal(body.max_tokens,1200);assert.equal(calls[1].init.redirect,'error');
  await assert.rejects(deepseekCall('review',{model:'id',task:'x'.repeat(17000)},options),/INVALID/);assert.equal(calls.length,2);
  let failures=0;await assert.rejects(deepseekCall('review',{model:'id',task:'Review'},{key:'synthetic',fetchImpl:async()=>{failures++;throw Error('transport');}}),/OUTCOME_UNKNOWN/);assert.equal(failures,1);
});
test('restoration and a simultaneous connect do not spawn overlapping servers',async()=>{
  const f=fixture();await f.core.save({preset:'context7'});const id=(await f.core.status()).connections[0].id;
  await f.core.connect({id});await f.core.close();
  let mounts=0,release;const restored=new Connectors({store:f.store,connect:async()=>{mounts++;await new Promise(r=>{release=r;});return{toolCount:2,dispose:async()=>{}};}});
  const boot=restored.restore();await new Promise(r=>setImmediate(r));const explicit=restored.connect({id});
  release();await Promise.all([boot,explicit]);assert.equal(mounts,1);await restored.close();
});
test('native running status blocks changes and registered tool count is read dynamically',async()=>{
  assert.equal(connectorBusy({get:()=>({list:()=>[{status:'running'}]})}),true);
  assert.equal(connectorBusy({get:()=>({list:()=>[{status:'idle'}]})}),false);
  let count=2;const core=new Connectors({store:{read:async()=>undefined,write:async()=>{}},connect:async()=>({get toolCount(){return count;},dispose:async()=>{}})});
  await core.save({preset:'context7'});const id=(await core.status()).connections[0].id;await core.connect({id});
  assert.equal((await core.status()).connections[0].status,'registered');assert.equal((await core.status()).connections[0].toolCount,2);
  count=0;assert.equal((await core.status()).connections[0].toolCount,0);assert.equal((await core.status()).connections[0].connectionState,'not_probed');await core.close();
});


test('saved local command preview contains exact arguments but never its key; confirmation binds the reviewed command',async()=>{
  const f=fixture(),key='synthetic-private-command-key';
  await assert.rejects(f.core.save({preset:'custom-stdio',command:process.execPath,args:['--token='+key],key,keyEnv:'API_TOKEN'}),/USE_SECRET_FIELD/);
  await assert.rejects(f.core.save({preset:'custom-stdio',command:process.execPath,args:[key],key,keyEnv:'API_TOKEN'}),/USE_SECRET_FIELD/);
  await f.core.save({preset:'custom-stdio',command:process.execPath,args:['server.mjs','--read-only'],key,keyEnv:'API_TOKEN'});
  const id=(await f.core.status()).connections[0].id,preview=await f.core.previewCommand({id});
  assert.deepEqual(preview.args,['server.mjs','--read-only']);assert.deepEqual(preview.envNames,['API_TOKEN']);assert(!JSON.stringify(preview).includes(key));
  await assert.rejects(f.core.connect({id,confirmCommand:true}),/REVIEW_REQUIRED/);
  await f.core.save({id,preset:'custom-stdio',command:process.execPath,args:['different.mjs'],key,keyEnv:'API_TOKEN'});
  await assert.rejects(f.core.connect({id,confirmCommand:true,reviewToken:preview.reviewToken}),/REVIEW_REQUIRED/);
  assert.equal(f.mounted.length,0);const current=await f.core.previewCommand({id});await f.core.connect({id,confirmCommand:true,reviewToken:current.reviewToken});
  await f.core.close();
});
