import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {run}=require('./hooks/legacy/scripts/hooks/block-no-verify.js');
const SHELLS=new Set(['pwsh','PowerShell','bash','Bash']);

function decodeAnsiCQuoted(text){
  return text.replace(/\$'((?:\\.|[^'\\])*)'/g,(_match,inner)=>
    inner
      .replace(/\\x([0-9a-fA-F]{2})/g,(_m,hex)=>String.fromCharCode(parseInt(hex,16)))
      .replace(/\\u([0-9a-fA-F]{4})/g,(_m,hex)=>String.fromCharCode(parseInt(hex,16)))
      .replace(/\\([0-7]{1,3})/g,(_m,oct)=>String.fromCharCode(parseInt(oct,8)))
      .replace(/\\(['"\\])/g,'$1')
  );
}
function normalizeShellCommand(command){
  return decodeAnsiCQuoted(String(command||'')).replace(/`([A-Za-z0-9_.-])/g,'$1');
}
function hasGitConfigEnvBypass(command){
  if(!/\bgit(?:\.exe)?\b/i.test(command))return false;
  return /(?:^|[\s;|&(])(?:\$env:)?(?:GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG_NOSYSTEM|GIT_CONFIG_COUNT|GIT_CONFIG_PARAMETERS|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+)\s*=/i.test(command);
}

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
    try{
      const normalized=normalizeShellCommand(command);
      if(hasGitConfigEnvBypass(normalized))return 'GIT_HOOK_BYPASS_BLOCKED: Git config environment override (GIT_CONFIG_*) can bypass repository hooks.';
      const result=run(JSON.stringify({tool_input:{command}}));
      if(result.exitCode===2)return 'GIT_HOOK_BYPASS_BLOCKED: '+result.stderr;
      if(result.exitCode!==0)return 'SHELL_GUARD_FAILED';
      if(normalized!==command){
        const normalizedResult=run(JSON.stringify({tool_input:{command:normalized}}));
        if(normalizedResult.exitCode===2)return 'GIT_HOOK_BYPASS_BLOCKED: '+normalizedResult.stderr;
        if(normalizedResult.exitCode!==0)return 'SHELL_GUARD_FAILED';
      }
    }catch{return 'SHELL_GUARD_FAILED';}
  });
  ctx.effect(()=>dispose,'gm-native-shell-guard:dispose');
}
