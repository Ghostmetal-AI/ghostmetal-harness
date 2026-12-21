import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash, randomUUID} from 'node:crypto';
import {gmEntries, GM_PLUGINS} from './gm-defaults.mjs';

const NAME='@ghostmetal/distribution';
// Retired in DSH 0.2.2-rc.2+: agent-team is built into @deepseek-ai/dsh-base & @deepseek-ai/dsh-web-app.
export const TEAM_BUNDLE='@deepseek-ai/dsh-experimental-agent-team-profile';
const preparations=new Map();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function readOptional(file){try{const stat=await fs.lstat(file);if(stat.isSymbolicLink()||!stat.isFile())throw Error('DISTRIBUTION_FILE_NOT_REGULAR');return await fs.readFile(file,'utf8');}catch(e){if(e.code==='ENOENT')return undefined;throw e;}}
async function safeDirectory(root, relative){
  let current=path.resolve(root);
  for(const segment of ['',...relative.split('/').filter(Boolean)]){
    current=path.join(current,segment);
    try{const stat=await fs.lstat(current);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('DISTRIBUTION_DIRECTORY_NOT_REGULAR');}
    catch(e){if(e.code!=='ENOENT')throw e;await fs.mkdir(current);}
  }
  return current;
}
async function atomic(file, text){const temp=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,text,{flag:'wx',mode:0o600});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}}
async function recoverOwned(owned){
  const journalFile=path.join(owned,'pending.json'),raw=await readOptional(journalFile);if(!raw)return;
  const pending=JSON.parse(raw),names=['package.json','cordis.yml','owned.json'];
  if(pending.schema!==1||pending.owner!==NAME||JSON.stringify(Object.keys(pending.files).sort())!==JSON.stringify([...names].sort()))throw Error('INVALID_DISTRIBUTION_TRANSACTION');
  for(const name of names){
    const row=pending.files[name],now=await readOptional(path.join(owned,name));
    if(typeof row.after!=='string'||hash(row.after)!==row.afterSha256||
       (now!==undefined&&hash(now)!==row.beforeSha256&&hash(now)!==row.afterSha256))throw Error('DISTRIBUTION_TRANSACTION_CONFLICT');
    if(now===undefined&&row.beforeSha256!==null)throw Error('DISTRIBUTION_TRANSACTION_CONFLICT');
  }
  for(const name of names)await atomic(path.join(owned,name),pending.files[name].after);
  await fs.unlink(journalFile);
}

export async function publicPresets(runtimeRoot){
  const require=createRequire(path.join(runtimeRoot,'package.json'));
  const yaml=require('yaml');
  const webRoot=path.dirname(require.resolve('@deepseek-ai/dsh-web-app/package.json'));
  const out=[];
  for(const name of ['standard','minimal','cordis','ptc']){
    const doc=yaml.parseDocument(await fs.readFile(path.join(webRoot,'presets',name+'.patch.yml'),'utf8'),{
      customTags:[{tag:'tag:yaml.org,2002:js',resolve:value=>({$expression:value})}]
    });
    if(doc.errors.length||doc.warnings.length)throw Error('UNREVIEWED_DISTRIBUTION_PRESET');
    for(const row of doc.toJS())for(const item of row.insert??[])if(item.name==='@deepseek-ai/dsh-agent-preset')out.push(item);
  }
  if(out.length!==4)throw Error('PUBLIC_PRESETS_MISSING');
  return out;
}

// Only this owned bundle is regenerated. User patch layers, sessions, attachments,
// credentials, memories and workspace contents are neither read nor rewritten.
// An older app rebuilds its own defaults on rollback; the user layer remains last.
export async function prepareDesktopProfile(options){
  if(typeof options?.profileDir!=='string'||!path.isAbsolute(options.profileDir))throw Error('ABSOLUTE_DISTRIBUTION_PATH_REQUIRED');
  const resolved=path.resolve(options.profileDir),key=process.platform==='win32'?resolved.toLowerCase():resolved;
  // Desktop owns the cross-process profile lock before calling this function.
  // Serialize direct calls in this module too: they share the same journal.
  const previous=preparations.get(key)??Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>prepareOwnedProfile(options));
  preparations.set(key,next);
  try{return await next;}finally{if(preparations.get(key)===next)preparations.delete(key);}
}
async function prepareOwnedProfile({runtimeRoot,home,profileDir,workspace,platform=process.platform,presets,port=3080}){
  for(const value of [runtimeRoot,home,profileDir])if(typeof value!=='string'||!path.isAbsolute(value))throw Error('ABSOLUTE_DISTRIBUTION_PATH_REQUIRED');
  if(workspace!==undefined&&!path.isAbsolute(workspace))throw Error('ABSOLUTE_WORKSPACE_REQUIRED');
  await safeDirectory(profileDir,'');
  const profileFile=path.join(profileDir,'package.json');
  const original=await readOptional(profileFile);if(original===undefined)throw Error('NATIVE_DESKTOP_PROFILE_REQUIRED');const profile=JSON.parse(original);
  const bundles=profile.dsh?.profile?.bundles;
  if(!Array.isArray(bundles)||!bundles.every(x=>typeof x==='string'))throw Error('NATIVE_DESKTOP_PROFILE_REQUIRED');
  for(const [plugin,entry] of Object.entries(GM_PLUGINS))await fs.access(path.join(runtimeRoot,'plugins',plugin,entry));
  const owned=await safeDirectory(profileDir,'node_modules/@ghostmetal/distribution');
  await recoverOwned(owned);
  const receiptFile=path.join(owned,'owned.json');
  const previousText=await readOptional(receiptFile),previous=previousText?JSON.parse(previousText):undefined;
  if(previous&&(previous.schema!==1||previous.owner!==NAME||!previous.files))throw Error('INVALID_DISTRIBUTION_RECEIPT');
  const files={
    'package.json':JSON.stringify({name:NAME,version:'0.2.0',private:true,dsh:{bundle:{patch:'cordis.yml'}}},null,2)+'\n',
    'cordis.yml':JSON.stringify(gmEntries({installRoot:runtimeRoot,home,workspace,presets:presets??await publicPresets(runtimeRoot),platform,port}),null,2)+'\n'
  };
  const priors=new Map();
  for(const name of Object.keys(files)){
    const filename=path.join(owned,name),prior=await readOptional(filename);
    if(prior!==undefined&&hash(prior)!==previous?.files[name])throw Error('DISTRIBUTION_BASE_MODIFIED');
    priors.set(name,prior);
  }
  // Do not reinterpret a concurrent user's settings edit as our own update.
  if(await fs.readFile(profileFile,'utf8')!==original)throw Error('PROFILE_CHANGED_DURING_PREPARATION');
  const receipt={schema:1,owner:NAME,files:Object.fromEntries(Object.entries(files).map(([name,text])=>[name,hash(text)]))};
  const requiredBundles=bundles.filter(bundle=>bundle!==TEAM_BUNDLE);
  if(!requiredBundles.includes(NAME))requiredBundles.push(NAME);
  const unchangedBase=previousText!==undefined&&JSON.stringify(requiredBundles)===JSON.stringify(bundles)&&Object.keys(files).every((name)=>{
    const prior=priors.get(name);
    return prior!==undefined&&hash(prior)===receipt.files[name]&&previous.files[name]===receipt.files[name];
  });
  if(unchangedBase){
    return {status:'PUBLIC_GM_DEFAULTS_PREPARED',bundle:NAME,sha256:receipt.files['cordis.yml'],userPatchModified:false,personalDataImported:false,unchanged:true};
  }
  const writes={...files,'owned.json':JSON.stringify(receipt,null,2)+'\n'},pending={schema:1,owner:NAME,files:{}};
  for(const [name,text]of Object.entries(writes)){const before=await readOptional(path.join(owned,name));pending.files[name]={beforeSha256:before===undefined?null:hash(before),afterSha256:hash(text),after:text};}
  await atomic(path.join(owned,'pending.json'),JSON.stringify(pending)+'\n');
  await recoverOwned(owned);
  if(JSON.stringify(requiredBundles)!==JSON.stringify(bundles)){
    if(await fs.readFile(profileFile,'utf8')!==original)throw Error('PROFILE_CHANGED_DURING_PREPARATION');
    profile.dsh.profile.bundles=requiredBundles;
    await atomic(profileFile,JSON.stringify(profile,null,2)+'\n');
  }
  return {status:'PUBLIC_GM_DEFAULTS_PREPARED',bundle:NAME,sha256:receipt.files['cordis.yml'],userPatchModified:false,personalDataImported:false};
}
