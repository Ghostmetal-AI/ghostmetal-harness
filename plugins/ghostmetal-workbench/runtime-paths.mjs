import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function dataHome(environment=process.env){
  return path.resolve(environment.DSH_HOME || path.join(os.homedir(),'.ghostmetal'));
}

/** External interpreters cannot read Electron's virtual ASAR filesystem. Only
 * known archive path segments are translated; a missing unpacked resource must
 * fail rather than silently fall back to the inaccessible archive. */
export function externalResourcePath(file){
  if(typeof file!=='string'||!file)throw Error('EXTERNAL_RESOURCE_PATH_INVALID');
  let external=false;
  const parts=path.resolve(file).split(path.sep).map(part=>{
    const name=process.platform==='win32'?part.toLowerCase():part;
    if(name==='app.asar'||name==='node_modules.asar'){external=true;return part+'.unpacked';}
    if(name==='app.asar.unpacked'||name==='node_modules.asar.unpacked')external=true;
    return part;
  });
  if(!external)return file;
  const mapped=parts.join(path.sep);
  try{if(!fs.statSync(mapped).isFile())throw Error('not a file');}
  catch{throw Object.assign(Error('EXTERNAL_RESOURCE_UNAVAILABLE'),{code:'EXTERNAL_RESOURCE_UNAVAILABLE'});}
  return mapped;
}

const WINDOWS_APPS_RE=/[\\/]microsoft[\\/]windowsapps[\\/]/i;

function executablesOnPath(command,{environment=process.env,platform=process.platform}={}){
  if(!command || typeof command!=='string')return [];
  if(path.isAbsolute(command))return fs.existsSync(command)?[command]:[];
  const extensions=platform==='win32'&&!path.extname(command)?(environment.PATHEXT||'.EXE;.CMD;.BAT').split(';'):[''];
  const real=[];
  const shims=[];
  for(const directory of (environment.PATH||environment.Path||'').split(path.delimiter).filter(Boolean)){
    for(const extension of extensions){
      const candidate=path.join(directory,command+extension.toLowerCase());
      try{
        if(fs.statSync(candidate).isFile()){
          if(platform==='win32'&&WINDOWS_APPS_RE.test(candidate))shims.push(candidate);
          else real.push(candidate);
        }
      }catch{}
    }
  }
  return [...real,...shims];
}

export function executableOnPath(command,{environment=process.env,platform=process.platform}={}){
  return executablesOnPath(command,{environment,platform})[0] || null;
}

export function pythonCandidates({configured,environment=process.env,installRoot,resourceRoot=process.resourcesPath||environment.GM_RESOURCES_DIR,platform=process.platform,environmentKey='GM_DOCUMENT_PYTHON',localVenv}={}){
  const explicit=configured || environment[environmentKey] || environment.DSH_PYTHON;
  if(explicit)return [executableOnPath(explicit,{environment,platform}) || explicit];
  const relative=platform==='win32'?'python.exe':'bin/python3';
  const appRoot=installRoot&&path.dirname(installRoot);
  const packagedRoot=appRoot&&['app.asar','app.asar.unpacked'].includes(path.basename(appRoot))?path.dirname(appRoot):null;
  const roots=[resourceRoot&&path.join(resourceRoot,'runtime/primary-runtime/dependencies/python'),
    resourceRoot&&path.join(resourceRoot,'runtime/gm-python-workers'),
    // Shipped dsh/plugins live inside app.asar (or app.asar.unpacked), while
    // Python is an extraResource outside that archive. Do not scan ancestors.
    packagedRoot&&path.join(packagedRoot,'runtime/primary-runtime/dependencies/python'),
    installRoot&&path.join(installRoot,'runtime/primary-runtime/dependencies/python'),
    // Prepared Desktop builds keep dsh/ and runtime/ beside each other. Their
    // Node host need not expose Electron's process.resourcesPath.
    installRoot&&path.resolve(installRoot,'../runtime/primary-runtime/dependencies/python'),
    installRoot&&path.join(installRoot,'desktop-gm/resources/runtime/primary-runtime/dependencies/python'),
    installRoot&&path.join(installRoot,'tools/quality-runtime/python')].filter(Boolean);
  const pathHits=[...executablesOnPath('python3',{environment,platform}),...executablesOnPath('python',{environment,platform})];
  const nonShims=platform==='win32'?pathHits.filter(p=>!WINDOWS_APPS_RE.test(p)):pathHits;
  const shims=platform==='win32'?pathHits.filter(p=>WINDOWS_APPS_RE.test(p)):[];
  const values=[localVenv&&path.join(localVenv,platform==='win32'?'Scripts/python.exe':'bin/python'),...roots.map(root=>path.join(root,relative)),
    ...nonShims,...shims].filter(Boolean);
  return [...new Set(values.filter(value=>fs.existsSync(value)))];
}

export function nodeExecutable({configured,environment=process.env,resourceRoot=process.resourcesPath||environment.GM_RESOURCES_DIR,platform=process.platform,electron=Boolean(process.versions.electron),tauri=environment.GM_DESKTOP_RUNTIME==='tauri',execPath=process.execPath}={}){
  const explicit=configured||environment.GM_NODE_EXECUTABLE;
  if(explicit){const found=executableOnPath(explicit,{environment,platform});if(!found)throw Error('Configured Node runtime is unavailable');return found;}
  if(!electron&&!tauri)return execPath;
  const binary=platform==='win32'?'node.exe':'node';
  const candidates=resourceRoot?[
    path.join(resourceRoot,'runtime/primary-runtime/dependencies/node/bin',binary),
    path.join(resourceRoot,'runtime/node',binary),
  ]:[];
  for(const candidate of candidates){if(fs.existsSync(candidate))return candidate;}
  if(tauri&&execPath&&/^node(?:\.exe)?$/i.test(path.basename(execPath)))return execPath;
  throw Error('Bundled Node runtime is unavailable; configure GM_NODE_EXECUTABLE');
}
