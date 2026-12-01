import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {patchAbsentUpdateSource} from '../scripts/desktop/update-source.mjs';

const fixture = `import { access, readFile, writeFile } from 'node:fs/promises'
  const updateSchedule = new DesktopUpdateSchedule(updates, resolveDesktopUpdateScheduleConfig(process.env))
  const openUpdatePrompt = (manual = false): Promise<void> => {
    return runPrompt(manual)
  }
  const automaticCheck = (): void => {
    if (!quitting) void mandatoryPolicy?.check('foreground-or-resume').catch((error: unknown) => { console.error(error) })
    if (!quitting) void updateSchedule.check().catch((error: unknown) => { console.error(error) })
  }
  const items = [
    { label: currentDesktopLocale().messages.checkUpdatesMenu, click: () => { void openUpdatePrompt(true) } },
  ]
  function configured() {
    void mandatoryPolicy.check('launch').then((state) => { return state })
  }
`;

test('absent feed hides ordinary controls and avoids checks; configured feed and policy remain active',async()=>{
 const patched=patchAbsentUpdateSource(fixture);
 const executable=stripTypeScriptTypes(patched.replace(/^import .*$/gm,''));
 async function run({packaged=true,feed=false,policy=false}={}){
  let checks=0,policies=0,prompts=0,refreshes=0;
  const context={app:{isPackaged:packaged},process:{resourcesPath:'resources',env:{}},join:(...s)=>s.join('/'),
   existsSync:()=>feed,updates:{},DesktopUpdateSchedule:class{check(){checks++;return Promise.resolve()}},
   resolveDesktopUpdateScheduleConfig:()=>({}),quitting:false,
   mandatoryPolicy:policy?{check(){policies++;return Promise.resolve()}}:undefined,
   runPrompt:()=>{prompts++;return Promise.resolve()},refreshApplicationMenu:()=>{refreshes++},
   currentDesktopLocale:()=>({messages:{checkUpdatesMenu:'Check'}}),console};
  vm.createContext(context);
  vm.runInContext(executable+'\nthis.result={automaticCheck,openUpdatePrompt,items,configured};',context);
  context.result.automaticCheck();await context.result.openUpdatePrompt();
  if(policy)context.result.configured();
  await Promise.resolve();
  return {checks,policies,prompts,refreshes,visible:context.result.items[0].visible};
 }
 assert.deepEqual(await run(),{checks:0,policies:0,prompts:0,refreshes:0,visible:false});
 assert.deepEqual(await run({feed:true}),{checks:1,policies:0,prompts:1,refreshes:0,visible:true});
 assert.deepEqual(await run({policy:true}),{checks:0,policies:2,prompts:1,refreshes:1,visible:true});
 assert.deepEqual(await run({packaged:false}),{checks:1,policies:0,prompts:1,refreshes:0,visible:true});
 assert.throws(()=>patchAbsentUpdateSource(patched),/UPDATE_SOURCE_PATCH_CONTEXT_MISMATCH/);
});
