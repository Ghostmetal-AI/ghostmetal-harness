import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {pythonCandidates,externalResourcePath} from '../runtime-paths.mjs';
import {settleWithSignal} from '../cancellation.mjs';
import {discoverPython,readinessTimeout} from './readiness.mjs';
import {sanitizedChildEnv,assertPathWithinRoots,isSensitiveFilePath} from '../../ghostmetal-assurance/security.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const harness = path.resolve(here, '../../..');
const pythonPromises=new Map();

export class DocumentError extends Error {
  constructor(code, message) { super(message); this.name = 'DocumentError'; this.code = code; }
}

export function runDocumentWorker(command, args, request, { timeoutMs = 300000, maxOutputBytes = 24 * 1024 * 1024, signal } = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], env: sanitizedChildEnv({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }, { includeUserDirs: true }) });
    let stdout = [], stderr = [], size = 0, stderrSize = 0, settled = false, failure = null, terminating;
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const stop = error => {
      if (settled || failure) return;
      failure = error; clearTimeout(timer);
      if (process.platform === 'win32' && child.pid) {
        terminating = new Promise(done => {
          const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', env: sanitizedChildEnv() });
          killer.once('error', () => { child.kill('SIGKILL'); done(); });
          killer.once('close', code => { if (code) child.kill('SIGKILL'); done(); });
        });
      } else {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
      // Do not settle while our worker or its tree-termination operation is live.
    };
    const abort = () => stop(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => stop(new DocumentError('deadline', 'Document operation exceeded its deadline.')), timeoutMs);
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) abort();
    child.on('error', error => { failure ??= error; });
    child.stdout.on('data', bytes => { size += bytes.length; if (size > maxOutputBytes) stop(new DocumentError('output_limit', 'Document extraction exceeded its output limit.')); else stdout.push(bytes); });
    child.stderr.on('data', bytes => { if (stderrSize < 2000) { stderr.push(bytes.subarray(0, 2000 - stderrSize)); stderrSize += bytes.length; } });
    child.stdin.on('error', () => {});
    child.on('close', async () => {
      await terminating;
      if (settled) return;
      settled = true; cleanup();
      if (failure || signal?.aborted) { reject(failure ?? signal.reason); return; }
      let response;
      try { response = JSON.parse(Buffer.concat(stdout).toString('utf8').replace(/^\uFEFF/, '')); }
      catch { reject(new DocumentError('invalid_worker_response', 'Document helper returned invalid JSON. ' + Buffer.concat(stderr).toString('utf8'))); return; }
      if (!response.ok) reject(new DocumentError(response.error?.code ?? 'document_failed', response.error?.message ?? 'Document operation failed.'));
      else resolve(response.result);
    });
    try { child.stdin.end(JSON.stringify(request)); } catch (error) { stop(error); }
  });
}
const run = runDocumentWorker;

async function python(options={}) {
  options.signal?.throwIfAborted();
  const candidates = pythonCandidates({configured: options.pythonPath ?? options.python, installRoot: harness});
  const key = JSON.stringify(candidates);
  if (pythonPromises.has(key)) return settleWithSignal(pythonPromises.get(key), options.signal);
  const discover = () => discoverPython(candidates, {
    signal:options.signal,
    budget:candidate=>readinessTimeout(candidate,{installRoot:harness}),
    probe:(candidate,timeoutMs)=>run(candidate, ['-I','-B','-X','utf8',externalResourcePath(path.join(here, 'document_worker.py'))],
      {action:'capabilities'},{timeoutMs,signal:options.signal})
  });
  // Cancellable discovery is caller-owned; do not share its abort with siblings.
  if (options.signal) { const runtime = await discover(); pythonPromises.set(key, Promise.resolve(runtime)); return runtime; }
  const pending = discover().catch(error => { pythonPromises.delete(key); throw error; });
  pythonPromises.set(key, pending); return pending;
}

async function source(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new DocumentError('absolute_path_required', 'Use an absolute document path.');
  if (Array.isArray(options.allowedRoots)) {
    try {
      return assertPathWithinRoots(filePath, options.allowedRoots, {
        allowSymlinks: false,
        denySensitiveFiles: options.denySensitiveFiles !== false,
      });
    } catch (error) {
      throw new DocumentError(error.code ?? 'path_outside_workspace', error.message);
    }
  }
  const resolved = path.resolve(filePath);
  if (options.denySensitiveFiles !== false && isSensitiveFilePath(resolved)) {
    throw new DocumentError('sensitive_path_rejected', 'Access to sensitive credential or secret files is blocked.');
  }
  const info = await stat(resolved).catch(() => { throw new DocumentError('file_missing', 'The document does not exist.'); });
  if (!info.isFile()) throw new DocumentError('not_a_file', 'The document path is not a regular file.');
  return resolved;
}

async function hash(file) {
  const digest=createHash('sha256');
  for await (const c of createReadStream(file)) digest.update(c);
  return digest.digest('hex');
}

export async function documentCapabilities(options={}) {
  const runtime = await python(options);
  let ocr = { available: false };
  if (process.platform === 'win32') {
    try { ocr = await run(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoProfile','-NonInteractive','-InputFormat','None','-ExecutionPolicy','Bypass','-File',externalResourcePath(path.join(here,'windows-ocr.ps1')),'-ImagePath','unused','-Capabilities'], {}, {timeoutMs:30000}); }
    catch(e) { ocr = { available: false, error: e.message }; }
  }
  // The extraction runtime does not require Office or OCR for OOXML files.
  const rendererAvailable=await access(path.join(harness,'runtime/node_modules/@deepseek-ai/libreoffice-kit/lib/index.js')).then(()=>true,()=>false);
  return { ...runtime.capabilities, officeRenderer: {engine:'bundled-libreoffice-kit',available:rendererAvailable}, ocr };
}

export async function extractDocument(filePath, options = {}) {
  const {signal, allowedRoots, denySensitiveFiles, ...workerOptions} = options; signal?.throwIfAborted();
  const resolved=await source(filePath, { allowedRoots, denySensitiveFiles });
  const runtime=await python(options);
  const before = await stat(resolved); signal?.throwIfAborted();
  const result = await run(runtime.command, ['-I','-B','-X','utf8',externalResourcePath(path.join(here,'document_worker.py'))], { action:'extract', path:resolved, options: workerOptions }, { timeoutMs:options.timeoutMs ?? 300000, signal });
  const after = await stat(resolved); signal?.throwIfAborted();
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new DocumentError('source_changed', 'Document changed during extraction; retry against the current version.');
  return result;
}

export async function auditDocument(filePath, options = {}) {
  const {allowedRoots, denySensitiveFiles, ...auditOptions} = options;
  const resolved=await source(filePath, { allowedRoots, denySensitiveFiles });
  const runtime=await python(options);
  const originalHash=await hash(resolved);
  const result=await run(runtime.command,['-I','-B','-X','utf8',externalResourcePath(path.join(here,'document_worker.py'))],{action:'audit',path:resolved,options:auditOptions},{timeoutMs:options.timeoutMs ?? 300000});
  result.sourceSha256=originalHash;
  const base=path.resolve(options.outputDir ?? path.join(process.env.DSH_HOME ?? path.join(harness,'home-gm'),'workbench','document-audits'));
  if (base===resolved) throw new DocumentError('unsafe_output','Output directory must differ from the source file.');
  await mkdir(base,{recursive:true});
  const runDir=path.join(base,`audit-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}`);
  await mkdir(runDir);
  result.outputDir=runDir;
  if (options.render !== false && ['pdf','docx','docm','pptx','pptm','xlsx','xlsm'].includes(result.format)) {
    const renderDir=path.join(runDir,'previews');
    try {
      let rendered;
      if (result.format==='pdf') {
        rendered=await run(runtime.command,['-I','-B','-X','utf8',externalResourcePath(path.join(here,'document_worker.py'))],{action:'renderPdf',path:resolved,options:{...options,outputDir:renderDir}},{timeoutMs:options.timeoutMs ?? 300000});
        result.previews=rendered.previews;
      } else {
        rendered=await run(process.execPath,[path.join(here,'office-render.mjs')],{path:resolved,outputDir:renderDir,dpi:options.dpi,maxRenderPages:options.maxRenderPages,timeoutMs:options.renderTimeoutMs ?? 180000},{timeoutMs:(options.renderTimeoutMs ?? 180000)+20000});
        result.previews=rendered.images;
        result.renderer={backend:rendered.backend,engine:rendered.rasterEngine};
        if (rendered.missingFonts?.length) result.issues.push({code:'missing_fonts',severity:'warning',message:'Some declared fonts were substituted.',fonts:rendered.missingFonts});
      }
      result.renderedPageCount=rendered.pageCount;
      const isSheet=['xlsx','xlsm'].includes(result.format);
      const renderedCount=isSheet?new Set(result.previews.map(x=>x.sheet)).size:result.previews.length;
      const allRendered=rendered.pageCount===renderedCount;
      result.checks.push({name:isSheet?'all_visible_sheets_rendered':'all_pages_rendered',passed:allRendered,actual:renderedCount,expected:rendered.pageCount});
      if (!allRendered) result.issues.push({code:'incomplete_render',severity:'warning',message:'Some pages or sheets were not rendered.'});
      if (options.expectedPages != null && result.format !== 'pdf') {
        const passed=rendered.pageCount===Number(options.expectedPages);
        result.checks.push({name:'page_count',passed,actual:rendered.pageCount,expected:Number(options.expectedPages)});
        if (!passed) result.issues.push({code:'count_mismatch',severity:'error',message:`Expected ${options.expectedPages} rendered pages, found ${rendered.pageCount}.`});
      }
      if (options.oneTicketPerPage && options.expectedTickets != null) {
        const passed=rendered.pageCount===Number(options.expectedTickets);
        result.checks.push({name:'one_ticket_per_page_count',passed,actual:rendered.pageCount,expected:Number(options.expectedTickets)});
        if (!passed) result.issues.push({code:'ticket_page_count',severity:'error',message:'Rendered page count differs from the expected ticket count. Check page breaks and spillover.'});
        result.limitations.push('Matching page/ticket counts alone does not prove every ticket starts on its own page; inspect each page preview.');
      }
    } catch(e) {
      result.issues.push({code:e.code??'render_failed',severity:'warning',message:`Previews could not be generated: ${e.message}`});
      result.checks.push({name:'all_pages_rendered',passed:false});
    }
  } else result.warnings.push({code:'render_not_requested',message:'Visual page rendering was not performed.'});
  result.sourcePreserved=(await hash(resolved))===originalHash;
  if (!result.sourcePreserved) result.issues.push({code:'source_changed',severity:'error',message:'Source changed during audit; this result is not a valid snapshot.'});
  result.verdict=result.issues.some(i=>i.severity==='error')?'failed':(result.issues.some(i=>i.severity==='warning')?'needs_review':'structural_pass');
  result.reportPath=path.join(runDir,'report.json');
  await writeFile(result.reportPath,JSON.stringify(result,null,2),'utf8');
  return result;
}

export function createDocumentService(config={}){
  return {
    documentCapabilities:options=>documentCapabilities({...config,...options}),
    extractDocument:(file,options)=>extractDocument(file,{...config,...options}),
    auditDocument:(file,options)=>auditDocument(file,{...config,...options}),
  };
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [action, file, optionsRaw]=process.argv.slice(2);
  try {
    const options=optionsRaw?JSON.parse(optionsRaw):{};
    const result=action==='audit'?await auditDocument(file,options):action==='capabilities'?await documentCapabilities():await extractDocument(file,options);
    process.stdout.write(JSON.stringify({ok:true,result},null,2)+'\n');
  } catch(e) { process.stdout.write(JSON.stringify({ok:false,error:{code:e.code??'document_failed',message:e.message}})+'\n'); process.exitCode=1; }
}
