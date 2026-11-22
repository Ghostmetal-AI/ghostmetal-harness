import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {run}=require('./hooks/legacy/scripts/hooks/block-no-verify.js');
const SHELLS=new Set(['pwsh','PowerShell','bash','Bash']);

// A native ToolGuard runs after ordinary middleware: no shell exit-code
// translation and no subprocess per tool call. It protects git hooks; it is
// deliberately not described as a general sandbox or a shell security parser.
export const name='ghostmetal-shell-guard';
export const inject=['tools'];
export function apply(ctx){
  const dispose=ctx.tools.guard(exec=>{
    if(!SHELLS.has(exec.name))return;
    const command=exec.arguments?.command;
    if(typeof command!=='string'||Buffer.byteLength(command)>1024*1024)return 'SHELL_GUARD_INPUT_INVALID';
    try{const result=run(JSON.stringify({tool_input:{command}}));
      if(result.exitCode===2)return 'GIT_HOOK_BYPASS_BLOCKED: '+result.stderr;
      if(result.exitCode!==0)return 'SHELL_GUARD_FAILED';
    }catch{return 'SHELL_GUARD_FAILED';}
  });
  ctx.effect(()=>dispose,'gm-native-shell-guard:dispose');
}
