import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const hiddenKey = /^(?:reasoning_content|thinking_blocks|chain_of_thought|replayState|reasoning_text|thinking_text)$/i;
const secretKey = /(?:api[_-]?key|authorization|password|passwd|secret|access[_-]?token|refresh[_-]?token|cookie|credential)/i;
const isHiddenBlock = value => value && typeof value === 'object' && /^(?:reasoning|thinking)(?:-delta)?$/.test(String(value.type ?? ''));

export function createRedactor({ environment = process.env, maxContentChars = null } = {}) {
  const secrets = [...new Set(Object.entries(environment).filter(([key,value]) => secretKey.test(key) && typeof value === 'string' && value.length >= 6).map(([,value]) => value))].sort((a,b) => b.length-a.length);
  let truncated = false;
  const cleanString = value => {
    let text = value;
    for (const secret of secrets) text = text.split(secret).join('[REDACTED]');
    text = text.replace(/-----BEGIN [^-]*(?:PRIVATE KEY|CERTIFICATE)-----[\s\S]*?-----END [^-]+-----/g, '[REDACTED]')
      .replace(/(?<![A-Za-z0-9_-])gm1_[A-Za-z0-9_-]{10,4092}(?![A-Za-z0-9_-])/g, '[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{15,}|github_pat_[A-Za-z0-9_]{15,}|hf_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g, '[REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
      .replace(/((?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:@]+:)[^/\s@]+@/gi, '$1[REDACTED]@')
      .replace(/((?:api[_-]?key|password|passwd|access[_-]?token|refresh[_-]?token)\s*[=:]\s*["']?)[^\s"',;]+/gi, '$1[REDACTED]');
    if (Number.isInteger(maxContentChars) && maxContentChars > 0 && text.length > maxContentChars) {
      truncated = true; return text.slice(0,maxContentChars)+'\n[TRACE_TRUNCATED]';
    }
    return text;
  };
  const visit = (value, key = '', seen = new WeakSet()) => {
    if (hiddenKey.test(key) || isHiddenBlock(value)) return undefined;
    if (secretKey.test(key)) return '[REDACTED]';
    if (typeof value === 'string') return cleanString(value);
    if (value === null || ['number','boolean'].includes(typeof value)) return value;
    if (typeof value !== 'object') return undefined;
    if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return { binaryBytes:value.byteLength, sha256:digest(Buffer.from(value.buffer ?? value,value.byteOffset ?? 0,value.byteLength)) };
    if (seen.has(value)) return '[CIRCULAR]';
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map(item => visit(item,'',seen)).filter(item => item !== undefined);
      const result = {};
      for (const [childKey,child] of Object.entries(value)) {
        if (childKey === 'signal' || childKey === 'agent' || childKey === 'session') continue;
        const cleaned = visit(child,childKey,seen);
        if (cleaned !== undefined) result[childKey] = cleaned;
      }
      return result;
    } finally {
      // Only current ancestors form cycles; shared schema objects are valid repeats.
      seen.delete(value);
    }
  };
  return { clean:visit, text:cleanString, wasTruncated:() => truncated };
}

function atomicWrite(file, text) {
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(tmp,text,{encoding:'utf8',mode:0o600,flag:'wx'});
  try { fs.renameSync(tmp,file); } catch(error) { try { fs.unlinkSync(tmp); } catch {} throw error; }
}

export class TraceRecorder {
  constructor({ root, environment = process.env, maxContentChars = null, strict = true, logger, clock = () => performance.now() } = {}) {
    if (!root) throw new Error('trace root is required');
    this.root=path.resolve(root); this.strict=strict; this.logger=logger;
    this.environment=environment; this.maxContentChars=maxContentChars;
    this.clock=clock;
    this.instanceId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+process.pid+'-'+crypto.randomUUID();
    this.instanceDir=path.join(this.root,this.instanceId);
    this.sequence=0; this.previousHash=null; this.lastError=null; this.requests=0;
    try { fs.mkdirSync(this.instanceDir,{recursive:true}); this.event('trace_started',{schemaVersion:1,instanceId:this.instanceId,hashScope:'redacted',strict}); }
    catch(error) { this.failure('trace_initialization',error); }
  }
  failure(operation,error) {
    this.lastError={operation,message:createRedactor({environment:this.environment}).text(String(error?.message ?? error)),at:new Date().toISOString()};
    this.logger?.error?.('ghostmetal-assurance trace degraded: '+this.lastError.operation+': '+this.lastError.message);
    const failure=new Error('TRACE_UNAVAILABLE: '+operation,{cause:error}); failure.code='TRACE_UNAVAILABLE';
    if (this.strict) throw failure;
    return null;
  }
  event(type,payload) {
    try {
      const clean=createRedactor({environment:this.environment,maxContentChars:this.maxContentChars});
      const row={schemaVersion:1,seq:++this.sequence,at:new Date().toISOString(),type,payload:clean.clean(payload),previousHash:this.previousHash};
      const hash=digest(JSON.stringify(row));
      fs.appendFileSync(path.join(this.instanceDir,'events.jsonl'),JSON.stringify({...row,hash})+'\n',{encoding:'utf8',mode:0o600});
      this.previousHash=hash;
      return row;
    } catch(error) { return this.failure('append_event',error); }
  }
  write(file,text) { try { atomicWrite(file,text); return true; } catch(error) { return this.failure('write_file',error); } }
  startRequest(options) {
    const id=crypto.randomUUID(); const dir=path.join(this.instanceDir,'requests',id);
    try { fs.mkdirSync(dir,{recursive:true}); } catch(error) { this.failure('request_directory',error); return null; }
    const redactor=createRedactor({environment:this.environment,maxContentChars:this.maxContentChars});
    const safe=redactor.clean(options);
    const requestText=JSON.stringify(safe,null,2)+'\n';
    const userMessages=(options.messages ?? []).filter(m => m?.role==='user');
    const direct=userMessages.filter(m => m?.source?.kind==='user');
    const mission=(direct.length ? direct : userMessages).map(m => (m.content ?? []).filter(b => b.type==='text').map(b => b.text ?? '').join('\n')).join('\n\n');
    const systemMessages=(options.messages ?? []).filter(message=>message?.role==='system');
    const messageText=message=>typeof message.content==='string' ? message.content : (message.content ?? []).filter(block=>block.type==='text').map(block=>block.text ?? '').join('\n');
    const directSystem=typeof options.system==='string' ? options.system : '';
    const system=directSystem || systemMessages.map(messageText).join('\n\n');
    const systemSource=directSystem ? 'options.system' : systemMessages.length ? 'messages.system' : 'absent';
    const request={id,dir,startedAt:new Date().toISOString(),startedMonotonicMs:this.clock(),provider:options.provider ?? null,model:options.model ?? null,
      sessionId:options.sessionId ?? null,systemSource,requestSha256:digest(requestText),redactor,blocks:new Map(),usage:null,finishReason:null};
    request.timings={firstMappedMs:null,firstTextMs:null,firstToolMs:null,firstReasoningMs:null,lastMappedMs:null,
      maxInterChunkGapMs:0,mappedChunkCount:0,textDeltaCount:0,toolDeltaCount:0,reasoningDeltaCount:0};
    this.write(path.join(dir,'request.json'),requestText);
    this.write(path.join(dir,'mission.txt'),redactor.text(mission));
    this.write(path.join(dir,'system.txt'),redactor.text(system));
    this.write(path.join(dir,'meta.json'),JSON.stringify({schemaVersion:1,id,startedAt:request.startedAt,status:'running',provider:request.provider,model:request.model,sessionId:request.sessionId,systemSource,requestSha256:request.requestSha256,hashScope:'redacted'},null,2)+'\n');
    this.requests++;
    this.event('llm_request',{id,provider:request.provider,model:request.model,sessionId:request.sessionId,requestSha256:request.requestSha256});
    return request;
  }
  chunk(request,chunk) {
    if (!request || !chunk) return;
    // Aggregate mapped-stream timing before redaction; no content enters these counters.
    const timings=request.timings;
    const elapsedMs=Math.max(0,this.clock()-request.startedMonotonicMs);
    if (timings.lastMappedMs!==null) timings.maxInterChunkGapMs=Math.max(timings.maxInterChunkGapMs,elapsedMs-timings.lastMappedMs);
    timings.firstMappedMs??=elapsedMs; timings.lastMappedMs=elapsedMs; timings.mappedChunkCount++;
    if (chunk.type==='text-delta') { timings.firstTextMs??=elapsedMs; timings.textDeltaCount++; }
    if (chunk.type==='tool-call-delta') { timings.firstToolMs??=elapsedMs; timings.toolDeltaCount++; }
    if (chunk.type==='reasoning-delta') { timings.firstReasoningMs??=elapsedMs; timings.reasoningDeltaCount++; }
    if (chunk.type==='reasoning-delta' || chunk.blockType==='reasoning' || isHiddenBlock(chunk.block)) return;
    const index=Number.isInteger(chunk.index) ? chunk.index : 0;
    if (chunk.type==='text-delta') {
      const old=request.blocks.get(index) ?? {type:'text',text:''};
      old.text+=(chunk.text ?? ''); request.blocks.set(index,old);
    } else if (chunk.type==='block-end' && chunk.block) request.blocks.set(index,request.redactor.clean(chunk.block));
    else if (chunk.type==='usage') request.usage=request.redactor.clean(chunk.usage);
    else if (chunk.type==='finish') request.finishReason=request.redactor.clean(chunk.reason);
    else if (chunk.type==='tool-call-delta') {
      const old=request.blocks.get(index) ?? {type:'tool-call',id:chunk.id,name:chunk.name ?? '',arguments:''};
      if (chunk.name) old.name=chunk.name; old.arguments+=(chunk.argumentsDelta ?? ''); request.blocks.set(index,old);
    }
  }
  finishRequest(request,error=null) {
    if (!request) return;
    const timings={boundary:'llm/stream mapped chunks',clock:'monotonic',...request.timings,
      elapsedMs:Math.max(0,this.clock()-request.startedMonotonicMs)};
    const blocks=[...request.blocks.entries()].sort((a,b)=>a[0]-b[0]).map(([,block])=>request.redactor.clean(block)).filter(Boolean);
    const responseText=blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n');
    const responseJson=JSON.stringify({blocks,finishReason:request.finishReason,usage:request.usage},null,2)+'\n';
    const reason=request.finishReason?.kind;
    const reportedFailure=reason==='error' ? request.finishReason.failure : null;
    const errorMessage=error ? String(error?.message ?? error) : reportedFailure?.message ?? null;
    const errorCode=error?.code ?? reportedFailure?.code ?? null;
    const metadata={schemaVersion:1,id:request.id,startedAt:request.startedAt,finishedAt:new Date().toISOString(),
      provider:request.provider,model:request.model,sessionId:request.sessionId,systemSource:request.systemSource,requestSha256:request.requestSha256,
      responseSha256:digest(responseText),responseJsonSha256:digest(responseJson),hashScope:'redacted',
      finishReason:request.finishReason,usage:request.usage,error:errorMessage===null ? null : request.redactor.text(String(errorMessage)),
      errorCode:errorCode===null ? null : request.redactor.text(String(errorCode)),errorSource:error ? 'exception' : reportedFailure ? 'finishReason' : null,
      status:error || reason==='error' ? 'error' : reason==='aborted' ? 'aborted' : reason ? 'completed' : 'incomplete',
      outputTruncated:reason==='max-tokens',traceTruncated:request.redactor.wasTruncated(),traceDegraded:Boolean(this.lastError),timings};
    this.write(path.join(request.dir,'response.txt'),responseText);
    this.write(path.join(request.dir,'response.json'),responseJson);
    this.write(path.join(request.dir,'meta.json'),JSON.stringify(metadata,null,2)+'\n');
    this.event('llm_response',{id:request.id,...metadata});
    return metadata;
  }
  status() { return {available:!this.lastError,degraded:Boolean(this.lastError),lastError:this.lastError,instanceId:this.instanceId,traceDirectory:this.instanceDir,requests:this.requests,events:this.sequence,hashScope:'redacted'}; }
  close() { this.event('trace_stopped',this.status()); }
}
