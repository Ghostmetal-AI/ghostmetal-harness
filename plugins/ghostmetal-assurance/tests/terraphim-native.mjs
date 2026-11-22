// Explicit native CI/local qualification. This helper is excluded from shipping.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {TerraphimInstall, searchEnvironment} from '../terraphim/install.mjs';
import {registerSecondarySearch} from '../secondary-search.mjs';
import {pythonCandidates} from '../../ghostmetal-workbench/runtime-paths.mjs';
import {run} from '../../ghostmetal-laya/process.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const directory=path.resolve(process.argv[2]??path.join(repo,'.build','terraphim-native-'+process.platform+'-'+process.arch));
const relative=path.relative(path.join(repo,'.build'),directory);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('QUALIFICATION_MUST_USE_OWNED_BUILD_CHILD');
await fs.mkdir(directory,{recursive:true});
const core=new TerraphimInstall({stateDir:path.join(directory,'state')});
try {
  await core.ready;await core.install();await core.operation;
  const status=await core.status();if(!status.installed)throw Error('INSTALL_FAILED:'+status.error);
  const binary=await core.binary(),python=pythonCandidates()[0];assert(python);
  await run(python,['-B','-m','unittest','discover','-s','plugins/ghostmetal-assurance/tests','-p','test_terraphim_adapter.py','-v'],
    {cwd:repo,env:{...searchEnvironment(directory),GM_TERRAPHIM_BINARY:binary},timeoutMs:60000,maxOutput:1048576});
  const workspace=path.join(directory,'workspace');await fs.mkdir(workspace,{recursive:true});
  const file=path.join(workspace,'notes.txt');await fs.writeFile(file,'terraphimrealtoolmarker\nЁмкость буфера\n');const before=await fs.readFile(file);
  const session={id:'synthetic-terraphim-native',header:{id:'synthetic-terraphim-native',cwd:workspace}};
  const services={sessions:{get:id=>id===session.id?session:undefined},workspaceRegistry:{list:()=>[{path:workspace,sessionIds:[session.id]}]}};
  let execute;registerSecondarySearch({get:key=>services[key]},{},(_n,_d,_p,fn)=>{execute=fn;},path.resolve(repo,'plugins/ghostmetal-assurance'),path.join(directory,'assurance'),core);
  const result=await execute({query:'емкость'}, {agent:{session},signal:new AbortController().signal});
  assert.equal(result.status,'ok');assert(result.hits.some(hit=>hit.snippet==='Ёмкость буфера'));assert.deepEqual(await fs.readFile(file),before);
  const unselected=await execute({query:'емкость'}, {agent:{session:{id:'not-selected',header:{cwd:workspace}}},signal:new AbortController().signal});assert.equal(unselected.status,'unavailable');
  const restarted=new TerraphimInstall({stateDir:core.stateDir});await restarted.ready;assert.equal(await restarted.binary(),binary);await restarted.close();
  const receipt={status:'TERRAPHIM_NATIVE_PASSED',platform:process.platform,arch:process.arch,version:status.version,binarySha256:createHash('sha256').update(await fs.readFile(binary)).digest('hex'),adapterTests:true,secondaryTool:true,restart:true,sourceUnchanged:true,userData:false,paidCalls:0};
  await fs.writeFile(path.join(directory,'receipt.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
} finally {await core.close();}
