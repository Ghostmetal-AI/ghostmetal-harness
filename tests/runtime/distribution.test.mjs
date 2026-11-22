import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {prepareDesktopProfile, TEAM_BUNDLE} from '../../scripts/runtime/distribution.mjs';
import {GM_PLUGINS} from '../../scripts/runtime/gm-defaults.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
async function setup(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'gm-public-profile-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const runtimeRoot=path.join(root,'runtime'),home=path.join(root,'home'),profileDir=path.join(home,'profiles','desktop');await fs.mkdir(profileDir,{recursive:true});
  for(const [id,entry]of Object.entries(GM_PLUGINS)){const file=path.join(runtimeRoot,'plugins',id,entry);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'// synthetic plugin\n');}
  await fs.writeFile(path.join(profileDir,'package.json'),JSON.stringify({private:true,dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app']}},userField:'preserve'}));
  for(const name of ['cordis.patch.yml','sessions/long.zstd','attachments/image.bin','memory/private.sqlite']){const file=path.join(home,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'private sentinel '+name);}
  await fs.writeFile(path.join(profileDir,'cordis.patch.yml'),'# user profile overrides\n[]');
  const options={runtimeRoot,home,profileDir,presets:[]};return{...options,root,options,owned:path.join(profileDir,'node_modules/@ghostmetal/distribution')};
}
test('Desktop defaults regenerate on update and rollback without importing or changing user layers/data',async t=>{
  const f=await setup(t),names=['cordis.patch.yml','sessions/long.zstd','attachments/image.bin','memory/private.sqlite','profiles/desktop/cordis.patch.yml'];
  const before=await Promise.all(names.map(name=>fs.readFile(path.join(f.home,name),'utf8')));
  await prepareDesktopProfile(f.options);await prepareDesktopProfile({...f.options,platform:'linux'});await prepareDesktopProfile({...f.options,platform:'win32'});
  assert.deepEqual(await Promise.all(names.map(name=>fs.readFile(path.join(f.home,name),'utf8'))),before);
  const profile=JSON.parse(await fs.readFile(path.join(f.profileDir,'package.json')));assert.equal(profile.userField,'preserve');assert.equal(profile.dsh.profile.bundles.filter(x=>x==='@ghostmetal/distribution').length,1);
  assert.deepEqual(profile.dsh.profile.bundles,['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@ghostmetal/distribution']);
  const base=await fs.readFile(path.join(f.owned,'cordis.yml'),'utf8');assert(!base.includes('private sentinel'));assert(!base.includes('workspaceRoot'));
  const entries=JSON.parse(base),plugins=entries.at(-1).insert;
  assert.equal(plugins.find(x=>x.id==='ghostmetal-quality').config.configureShell,false);
  assert.equal(plugins.find(x=>x.id==='ghostmetal-quality').config.forbidRuntimeInstalls,false);
});

test('existing Desktop distribution retires legacy Team bundle while preserving user overrides and unrelated bundles',async t=>{
  const f=await setup(t),file=path.join(f.profileDir,'package.json');
  const profile=JSON.parse(await fs.readFile(file,'utf8'));profile.dsh.profile.bundles.push(TEAM_BUNDLE,'@ghostmetal/distribution','@example/user-bundle');await fs.writeFile(file,JSON.stringify(profile));
  const patch=path.join(f.profileDir,'cordis.patch.yml'),custom='- id: tool-agent-team\n  disabled: true\n';await fs.writeFile(patch,custom);
  await prepareDesktopProfile(f.options);await prepareDesktopProfile(f.options);
  assert.equal(await fs.readFile(patch,'utf8'),custom);
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')).dsh.profile.bundles,['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@ghostmetal/distribution','@example/user-bundle']);
});
test('user edits to owned base stop an update instead of being silently discarded',async t=>{
  const f=await setup(t);await prepareDesktopProfile(f.options);const file=path.join(f.owned,'cordis.yml');await fs.appendFile(file,'\n# manual change\n');
  await assert.rejects(prepareDesktopProfile(f.options),/BASE_MODIFIED/);assert((await fs.readFile(file,'utf8')).includes('manual change'));
});

test('concurrent in-process preparations are serialized and keep a coherent final receipt',async t=>{
  const f=await setup(t);
  const jobs=Array.from({length:8},(_,i)=>prepareDesktopProfile({...f.options,workspace:path.join(f.root,'workspace-'+i)}));
  const outcomes=await Promise.allSettled(jobs);
  assert(outcomes.every(result=>result.status==='fulfilled'),outcomes.filter(result=>result.status==='rejected').map(result=>result.reason.message).join('\n'));
  const receipt=JSON.parse(await fs.readFile(path.join(f.owned,'owned.json'),'utf8'));
  for(const name of ['package.json','cordis.yml'])assert.equal(hash(await fs.readFile(path.join(f.owned,name),'utf8')),receipt.files[name]);
  const finalBase=await fs.readFile(path.join(f.owned,'cordis.yml'),'utf8');
  assert(finalBase.includes(JSON.stringify(path.join(f.root,'workspace-7'))));
  await assert.rejects(fs.access(path.join(f.owned,'pending.json')),e=>e.code==='ENOENT');
});

test('rollback recovers every interrupted write boundary before restoring its own defaults',async t=>{
  const f=await setup(t),names=['package.json','cordis.yml','owned.json'];
  await prepareDesktopProfile(f.options);
  const before=Object.fromEntries(await Promise.all(names.map(async name=>[name,await fs.readFile(path.join(f.owned,name),'utf8')])));
  await prepareDesktopProfile({...f.options,workspace:path.join(f.root,'new-release-workspace')});
  const after=Object.fromEntries(await Promise.all(names.map(async name=>[name,await fs.readFile(path.join(f.owned,name),'utf8')])));
  assert.notEqual(before['cordis.yml'],after['cordis.yml']);
  const pending={schema:1,owner:'@ghostmetal/distribution',files:Object.fromEntries(names.map(name=>[name,{beforeSha256:hash(before[name]),afterSha256:hash(after[name]),after:after[name]}]))};
  for(let written=0;written<=names.length;written++){
    for(const [i,name]of names.entries())await fs.writeFile(path.join(f.owned,name),i<written?after[name]:before[name]);
    await fs.writeFile(path.join(f.owned,'pending.json'),JSON.stringify(pending));
    await prepareDesktopProfile(f.options);
    for(const name of names)assert.equal(await fs.readFile(path.join(f.owned,name),'utf8'),before[name]);
    await assert.rejects(fs.access(path.join(f.owned,'pending.json')),e=>e.code==='ENOENT');
  }
});
test('interrupted multi-file defaults update is recovered before applying the current app version',async t=>{
  const f=await setup(t);await prepareDesktopProfile(f.options);const pending={schema:1,owner:'@ghostmetal/distribution',files:{}};
  for(const name of ['package.json','cordis.yml','owned.json']){const before=await fs.readFile(path.join(f.owned,name),'utf8');pending.files[name]={beforeSha256:hash(before),afterSha256:hash(before),after:before};}
  await fs.writeFile(path.join(f.owned,'pending.json'),JSON.stringify(pending));await prepareDesktopProfile(f.options);
  await assert.rejects(fs.access(path.join(f.owned,'pending.json')),e=>e.code==='ENOENT');
  pending.files['cordis.yml'].after='[]'; // Tampered transaction contents are never applied.
  await fs.writeFile(path.join(f.owned,'pending.json'),JSON.stringify(pending));await assert.rejects(prepareDesktopProfile(f.options),/TRANSACTION_CONFLICT/);
});
