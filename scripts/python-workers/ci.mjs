import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {stagePythonWorkers} from './stage.mjs';
import {smokePythonWorkers} from './smoke.mjs';

// Verified in actions/python-versions/versions-manifest.json. Security-only
// 3.12.14 is present for Linux, but has no Actions Windows/macOS artifacts.
// This separate CI interpreter must not replace the pinned Desktop runtime.
export const CI_PYTHON_VERSION='3.12.10';
const release='https://github.com/actions/python-versions/releases/tag/3.12.10-14343898437';
const targets={'win-x64':{platform:'win32',machines:['amd64','x86_64']},'linux-x64':{platform:'linux',machines:['x86_64','amd64']},'mac-x64':{platform:'darwin',machines:['x86_64']},'mac-arm64':{platform:'darwin',machines:['arm64','aarch64']}};
export function validateCiInterpreter(identity,target){
  const expected=targets[target];if(!expected)throw Error('INVALID_TARGET');
  if(identity.version!==CI_PYTHON_VERSION||identity.implementation!=='cpython'||identity.cacheTag!=='cpython-312'||identity.bits!==64||identity.platform!==expected.platform||!expected.machines.includes(String(identity.machine).toLowerCase()))throw Error('CI_PYTHON_IDENTITY_MISMATCH');
  if(!path.isAbsolute(identity.executable??''))throw Error('CI_PYTHON_EXECUTABLE_INVALID');
  return identity;
}
export async function runCi(target){
  if(!targets[target])throw Error('INVALID_TARGET');
  const {stdout}=await promisify(execFile)('python',['-I','-B','-X','utf8','-c','import sys,json,platform,struct;print(json.dumps({"executable":sys.executable,"version":platform.python_version(),"implementation":sys.implementation.name,"cacheTag":sys.implementation.cache_tag,"bits":struct.calcsize("P")*8,"platform":sys.platform,"machine":platform.machine()}))'],{windowsHide:true,timeout:15000});
  const identity=validateCiInterpreter(JSON.parse(stdout),target),python=identity.executable;
  const directory=path.resolve('.build','python-worker-native-'+target),runtimeRoot=path.join(directory,'runtime');
  await fs.mkdir(path.join(runtimeRoot,'primary-runtime'),{recursive:true});
  const layer=await stagePythonWorkers({runtimeRoot,python,target}),smoke=await smokePythonWorkers({runtimeRoot,python});
  const receipt={target,interpreter:{...identity,release,purpose:'CI CPython 3.12 ABI fixture; bundled Desktop 3.12.14 is qualified separately'},layer,smoke,desktopQualified:false};
  await fs.writeFile(path.join(directory,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt,null,2));
  return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await runCi(process.argv[2]);
