import test from 'node:test';
import assert from 'node:assert/strict';
import {Context} from '@deepseek-ai/cordis';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import {ToolsService} from '@deepseek-ai/dsh-tools';
import {ToolExecutionPipeline} from '@deepseek-ai/dsh-tools/pipeline';
import * as guard from '../native-guards.mjs';

test('native final guard blocks git bypass before shell body even when ordinary middleware allows',async t=>{
  const ctx=new Context();t.after(()=>ctx.fiber.dispose());
  await ctx.plugin(SystemPrompt);await ctx.plugin(ToolsService);await ctx.plugin(guard);
  let executions=0;
  for(const name of ['pwsh','bash'])ctx.tools.register({name,description:'Synthetic shell: never executes a process.',parameters:{type:'object',properties:{command:{type:'string'}},required:['command'],additionalProperties:false},
    output:{schema:{type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false},render:(_args,value)=>[{type:'text',text:value.text}]},execute:async()=>{executions++;return{text:'safe synthetic result'};}});
  ctx.on('tools/pre-execute',async()=>({kind:'allow'}));
  const pipeline=new ToolExecutionPipeline(ctx);
  async function invoke(name,command){const prepared=await pipeline.prepare({name,arguments:{command},callId:'synthetic-call',signal:new AbortController().signal});
    const outcome=prepared.kind==='dispatch'?await pipeline.dispatch(prepared.exec):prepared;
    return pipeline.complete(prepared.exec,outcome);
  }
  for(const name of ['pwsh','bash']){
    for(const command of ['git commit --dry-run --no-verify','git -c core.hooksPath=disabled commit --dry-run']){
      const result=await invoke(name,command);assert.equal(result.isError,true);assert.match(JSON.stringify(result),/GIT_HOOK_BYPASS_BLOCKED/);
    }
    assert.equal((await invoke(name,'git status --short')).isError,false);
    assert.equal((await invoke(name,'echo "git commit --no-verify"')).isError,false);
  }
  assert.equal(executions,4);
});
