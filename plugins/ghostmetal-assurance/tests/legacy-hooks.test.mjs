import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const hooks=fileURLToPath(new URL('../hooks',import.meta.url));
const legacy=path.join(hooks,'legacy');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function childEnvironment(root){
  const env={};
  for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC'])if(process.env[key])env[key]=process.env[key];
  return {...env,HOME:root,USERPROFILE:root,TEMP:root,TMP:root,ECC_PLAN_CANVAS_STATE_DIR:path.join(root,'canvas')};
}

test('both shell templates resolve every bundled hook and record inactive status',async()=>{
  for(const filename of ['claude-code.windows.json','claude-code.posix.json']){
    const template=JSON.parse(await fs.readFile(path.join(hooks,filename),'utf8'));
    for(const rules of Object.values(template.hooks))for(const rule of rules)for(const hook of rule.hooks){
      const match=hook.command.match(/^node "([^"]+)"/);
      assert.ok(match,hook.command);
      const target=path.resolve(match[1].replace('${CLAUDE_PLUGIN_ROOT}',legacy));
      assert.ok(!path.relative(hooks,target).startsWith('..'));
      assert.ok((await fs.stat(target)).isFile(),target);
      assert.equal(hook.command.includes('exit $LASTEXITCODE'),filename.endsWith('windows.json'));
    }
  }
  const provenance=JSON.parse(await fs.readFile(path.join(hooks,'provenance.json'),'utf8'));
  assert.equal(provenance.activationStatus,'not_active_portable_profile');
  assert.equal(provenance.targetSha256,digest(await fs.readFile(path.join(hooks,provenance.target))));
  for(const entry of provenance.portableDependencies)assert.equal(digest(await fs.readFile(path.join(hooks,entry.relative))),entry.sha256);
});

test('bundled PreToolUse hook blocks bypass without executing git',()=>{
  const script=path.join(legacy,'scripts/hooks/block-no-verify.js');
  for(const [command,expected] of [
    ['git commit --dry-run --no-verify',2],
    ['git -c core.hooksPath=disabled commit --dry-run',2],
    ['git status --short',0],
    ['echo "git commit --no-verify"',0],
  ]){
    const result=spawnSync(process.execPath,[script],{input:JSON.stringify({tool_input:{command}}),encoding:'utf8',windowsHide:true,timeout:3000});
    assert.equal(result.status,expected,result.stderr);
  }
});

test('bundled Stop hook delivers isolated pending feedback once and avoids repeat blocking',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-legacy-hook-'));
  t.after(async()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.ok(path.basename(root).startsWith('gm-legacy-hook-'));await fs.rm(root,{recursive:true,force:true});});
  const state=path.join(root,'canvas');await fs.mkdir(state);
  const workspace=path.join(root,'workspace');await fs.mkdir(workspace);
  const sessions={sessions:{one:{key:'one',file:path.join(workspace,'plan.html'),status:'open',updatedAt:'2026-01-01',pendingFeedback:[{kind:'message',text:'Synthetic feedback'}]}}};
  await fs.writeFile(path.join(state,'sessions.json'),JSON.stringify(sessions));
  const script=path.join(legacy,'scripts/hooks/gm-stop-canvas-guard.js');
  const input=JSON.stringify({cwd:workspace});
  const invoke=body=>spawnSync(process.execPath,[script],{input:body,env:childEnvironment(root),encoding:'utf8',windowsHide:true,timeout:3000});
  const first=invoke(input);assert.equal(first.status,0,first.stderr);
  assert.equal(JSON.parse(first.stdout).decision,'block');assert.ok(JSON.parse(first.stdout).reason.includes('Synthetic feedback'));
  const after=JSON.parse(await fs.readFile(path.join(state,'sessions.json'),'utf8'));assert.deepEqual(after.sessions.one.pendingFeedback,[]);
  assert.equal(invoke(input).stdout,input);
  const active=JSON.stringify({cwd:workspace,stop_hook_active:true});assert.equal(invoke(active).stdout,active);
});
