import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

export const DEFAULT_INSTALL=path.resolve(fileURLToPath(new URL('../..',import.meta.url)));
export function qualityStateHome(environment=process.env){return path.resolve(environment.DSH_HOME||path.join(os.homedir(),'.ghostmetal'));}

export function resolveQualityRuntime(config={}, {installRoot=process.env.GM_HARNESS_ROOT||DEFAULT_INSTALL,environment=process.env,platform=process.platform,resourceRoot=process.resourcesPath||environment.GM_RESOURCES_DIR}={}){
  const runtimeRoot=path.join(installRoot,'tools/quality-runtime');
  const manifest=config.runtimeFile||environment.GM_QUALITY_RUNTIME_FILE||path.join(runtimeRoot,'runtime-env.json');
  let stored={},resolutionError=null;
  try{if(fs.existsSync(manifest)){stored=JSON.parse(fs.readFileSync(manifest,'utf8'));if(!stored||typeof stored!=='object'||Array.isArray(stored))throw Error('Expected a runtime object');}}
  catch{resolutionError={code:'ARTIFACT_RUNTIME_CONFIG_INVALID',message:'Configured artifact runtime manifest is invalid'};}
  const executable=platform==='win32'?'python.exe':'bin/python3';
  const candidates=[resourceRoot&&path.join(resourceRoot,'runtime/primary-runtime/dependencies/python',executable),
    path.join(installRoot,'desktop-gm/resources/runtime/primary-runtime/dependencies/python',executable),path.join(runtimeRoot,'python',executable)].filter(Boolean);
  const defaults={python:environment.DSH_PYTHON||candidates.find(value=>fs.existsSync(value))||candidates.at(-1),
    pythonLibs:environment.DSH_PYTHON_LIBS||[path.join(runtimeRoot,'python-libs'),path.join(installRoot,'tools/python-libs')].join(platform==='win32'?';':':'),
    nodeModules:environment.DSH_NODE_MODULES||path.join(installRoot,'skills/presentation-skill/node_modules'),
    preflight:path.join(runtimeRoot,'preflight.py')};
  // Explicit user values remain authoritative. Missing preflight files fail in
  // readiness; a discovered interpreter alone is not package qualification.
  return {...defaults,...stored,...config.runtime,...(resolutionError?{resolutionError}:{})};
}

export function configuredShell(name){return ['pwsh','PowerShell','bash','Bash'].includes(name);}
export function runtimeShellPrefix(name){
  if(['pwsh','PowerShell'].includes(name))return "$ErrorActionPreference='Stop'; $env:PYTHONDONTWRITEBYTECODE='1'; $env:PYTHONNOUSERSITE='1'; $env:PYTHONUTF8='1'; $env:PYTHONPATH=$env:DSH_PYTHON_LIBS; $env:NODE_PATH=$env:DSH_NODE_MODULES; $env:PATH=(Split-Path -Parent $env:DSH_PYTHON)+';'+$env:PATH; ";
  if(['bash','Bash'].includes(name))return 'export PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 PYTHONUTF8=1; export PYTHONPATH="$DSH_PYTHON_LIBS" NODE_PATH="$DSH_NODE_MODULES"; export PATH="$(dirname -- "$DSH_PYTHON"):$PATH"; ';
  throw Error('Unsupported artifact shell');
}
