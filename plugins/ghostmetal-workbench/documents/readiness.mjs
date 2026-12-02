import fs from 'node:fs';
import path from 'node:path';

// Only the shipped interpreter with its immutable worker layer gets a separate
// cold verification budget. Custom/system Python retains the short probe limit.
export function readinessTimeout(candidate, {installRoot, resourceRoot=process.resourcesPath}={}) {
  const parent=installRoot&&path.dirname(installRoot);
  const packaged=parent&&['app.asar','app.asar.unpacked'].includes(path.basename(parent));
  const roots=[resourceRoot, packaged&&path.dirname(parent), installRoot&&path.dirname(installRoot)].filter(Boolean);
  const executable=process.platform==='win32'?'python.exe':'bin/python3';
  for(const root of roots){
    const runtime=path.join(root,'runtime');
    if(path.resolve(candidate)===path.resolve(runtime,'primary-runtime/dependencies/python',executable)
      &&fs.existsSync(path.join(runtime,'gm-python-workers/manifest.json')))return 60000;
  }
  return 15000;
}

export async function discoverPython(candidates, {probe, budget=()=>15000, signal}={}) {
  let fallback, timedOut, lastError;
  for(const candidate of candidates){
    signal?.throwIfAborted();
    const timeoutMs=budget(candidate);
    try{
      const capabilities=await probe(candidate,timeoutMs);
      if(capabilities.pdfText)return {command:candidate,capabilities};
      fallback??={command:candidate,capabilities};
    }catch(error){
      signal?.throwIfAborted();
      lastError=error;
      if(error.code==='deadline')timedOut??=Object.assign(new Error(
        `Python readiness verification exceeded its ${timeoutMs/1000}-second deadline.`,{cause:error}),
        {name:'DocumentError',code:'python_readiness_timeout',timeoutMs});
    }
  }
  if(fallback)return fallback;
  if(timedOut)throw timedOut;
  throw Object.assign(new Error('No usable Python runtime was found. Set GM_DOCUMENT_PYTHON to the interpreter path.',
    lastError?{cause:lastError}:undefined),
    {name:'DocumentError',code:'python_unavailable'});
}
