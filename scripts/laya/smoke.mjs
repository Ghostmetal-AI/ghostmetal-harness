// Explicit optional integration test: downloads only pinned bytes into .build.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {LayaCore} from '../../plugins/ghostmetal-laya/core.mjs';
import {noLinks} from '../../plugins/ghostmetal-laya/files.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const args=process.argv.slice(2),position=args.indexOf('--root');
if(!args.includes('--download')||position<0||!args[position+1])throw Error('Explicit --download --root <new .build directory> required');
const root=await noLinks(path.resolve(args[position+1])),relative=path.relative(path.join(repo,'.build'),root);
if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('Candidate .build child required');
await fs.mkdir(root,{recursive:true});
const core=new LayaCore({stateDir:path.join(root,'state')});
await core.configure({cachePath:path.join(root,'cache'),device:'cpu'});
const started=Date.now();let timer;
try {
  timer=setInterval(async()=>{const status=await core.status();process.stdout.write(JSON.stringify({phase:status.phase,bytes:status.progress?.bytes,total:status.progress?.total})+'\n');},10000);
  await core.install();await core.operation;
  if((await core.status()).phase!=='installed')throw Error(core.error+' '+(core.failure?.diagnostic??''));
  const installedMs=Date.now()-started,cold=Date.now();
  await core.start();if((await core.status()).phase!=='ready')throw Error(core.error+' '+core.stderr);
  const coldMs=Date.now()-cold;
  const first=await core.advise('Explain why this JavaScript function returns undefined. Do not create or modify files.');
  const second=await core.advise('Исправь ошибку компиляции в программе на Python; объясни решение.');
  const pid=core.child?.pid;
  await core.stop();await core.start();
  const afterRestart=await core.advise('Write a unit test for a sorting function. Do not save any files.');
  const receipt={schema:1,installedMs,coldMs,first,second,afterRestart,workerRestarted:core.child?.pid!==pid,actualDevice:(await core.status()).actualDevice,syntheticOnly:true,providerCalled:false,userHistoryRead:false,
    status:[first,second,afterRestart].every(value=>value.status==='suggested'&&value.authorizesActions===false)?'passed':'failed'};
  await fs.writeFile(path.join(root,'cpu-smoke.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));if(receipt.status!=='passed')process.exitCode=1;
}finally{clearInterval(timer);await core.close();}
