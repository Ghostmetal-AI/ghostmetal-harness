import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {validatePublicArtifacts} from './office-text.mjs';
import {createRuntimeReadiness} from './runtime-state.mjs';
import {installPresentationGate} from './presentation-gate.mjs';
import {installNativeStatusCommand} from './status-command.mjs';
import {DEFAULT_INSTALL,qualityStateHome,resolveQualityRuntime,configuredShell,runtimeShellPrefix} from './runtime-config.mjs';

const INSTALL=DEFAULT_INSTALL;
const require=createRequire(path.join(process.env.GM_HARNESS_ROOT ?? INSTALL,'runtime/package.json'));
const {createUserMessage}=await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href);
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const object=properties=>({type:'object',properties,additionalProperties:false,required:Object.keys(properties)});
const textOutput={schema:object({text:{type:'string'}}),render:(_args,value)=>[{type:'text',text:value.text}]};
// Native object input exposes the public contract shape; legacy JSON strings remain accepted.
const contractParameters={type:'object',additionalProperties:false,properties:{
  contract:{type:'object',description:'Preferred native public contract. Use schemaVersion:1 and outputs. Output path is relative to the current workspace; json is the optional JSON Schema.',additionalProperties:false,required:['schemaVersion','outputs'],properties:{
    schemaVersion:{type:'integer',enum:[1]},
    outputs:{type:'array',minItems:1,maxItems:256,items:{type:'object',additionalProperties:false,required:['path'],properties:{
      path:{type:'string',description:'Nonempty relative output path; no absolute paths, parent traversal or Windows devices.'},
      json:{type:'object',description:'Optional JSON Schema. Supported keywords: type, properties, required, additionalProperties, items, enum, pattern.',additionalProperties:true},
      textIncludes:{type:'array',maxItems:128,items:{type:'string'},description:'Optional literal public text requirements.'}
    }}}
  }},
  contract_json:{type:'string',description:'Legacy alternative to contract: encode exactly the same public contract as JSON. Do not supply both fields.'}
},required:[]};
function validateContractEnvelope(args){
  const keys=Object.keys(args),hasObject=Object.hasOwn(args,'contract'),hasString=Object.hasOwn(args,'contract_json');
  if(keys.some(k=>k!=='contract'&&k!=='contract_json')||hasObject===hasString)throw new Error('ARTIFACT_CONTRACT_ARGUMENTS: supply exactly one of contract (preferred object) or contract_json (legacy string).');
  if(hasString&&typeof args.contract_json!=='string')throw new Error('ARTIFACT_CONTRACT_ARGUMENTS: contract_json must be a string.');
  if(hasObject&&(args.contract===null||typeof args.contract!=='object'||Array.isArray(args.contract)))throw new Error('ARTIFACT_CONTRACT_ARGUMENTS: contract must be a JSON object.');
}
function assertContractJson(value,ancestors=new Set(),depth=0){
  if(depth>128)throw new Error('ARTIFACT_CONTRACT_JSON: nesting is too deep.');
  if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return;
  if(typeof value!=='object'||ancestors.has(value)||!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw new Error('ARTIFACT_CONTRACT_JSON: contract must contain only finite, acyclic JSON values.');
  const next=new Set(ancestors).add(value);for(const child of Object.values(value))assertContractJson(child,next,depth+1);
}
function decodeContract(args){
  if(Object.hasOwn(args,'contract'))assertContractJson(args.contract);
  const serialized=Object.hasOwn(args,'contract')?JSON.stringify(args.contract):args.contract_json;
  if(serialized.length>64000)throw new Error('Contract exceeds 64000 characters');
  let contract;try{contract=JSON.parse(serialized);}catch{throw new Error('ARTIFACT_CONTRACT_JSON: malformed JSON; use the native contract object to avoid string escaping.');}
  return {contract,serialized};
}
const contractExample={schemaVersion:1,outputs:[{path:'result.json',json:{type:'object'}}]};
const runtimeOutput={...textOutput,render:(_args,value)=>{const data=JSON.parse(value.text);return [{type:'text',text:data.statusOnlyConcluding===true?data.statusOnlyAnswer:value.text}];}};
const installer=/\b(?:pip(?:3)?(?:\.exe)?\s+install|python(?:3)?(?:\.exe)?\s+-m\s+pip\s+install)\b/i;

export const name='ghostmetal-quality';
export const inject=['tools','systemPrompt','shellEnv'];

export function apply(ctx,config={}) {
  const runtime=resolveQualityRuntime(config);
  const validateArtifacts=(workspace,contract)=>validatePublicArtifacts(workspace,contract,runtime);
  const stateDir=path.resolve(config.stateDir ?? path.join(qualityStateHome(),'quality'));
  let auditError=null;
  try{fs.mkdirSync(stateDir,{recursive:true});}catch(error){auditError={code:'QUALITY_AUDIT_UNAVAILABLE',message:String(error.code ?? error.name)};}
  const states=new WeakMap();
  const maxRepairs=config.maxRepairAttempts ?? 2;
  if(!Number.isInteger(maxRepairs)||maxRepairs<0||maxRepairs>3)throw new Error('maxRepairAttempts must be an integer from 0 to 3');
  function requestId(agent){
    for(let i=(agent.session.seq ?? 0)-1;i>=0;i--){const e=agent.session.eventAt?.(i);if(e?.type==='user/message'&&e.data?.source?.kind==='user')return e.data.id;}
    return 'initial';
  }
  function stateFor(agent){
    if(!agent?.session?.header?.cwd)throw new Error('Live caller workspace is required');
    if(!states.has(agent)){
      let contract=null;
      if(config.contractFile){
        const bytes=fs.readFileSync(config.contractFile);
        if(config.contractSha256 && digest(bytes)!==config.contractSha256)throw new Error('PUBLIC_CONTRACT_CHANGED');
        contract=JSON.parse(bytes);
      }
      states.set(agent,{contract,source:contract?'operator-public-contract':null,repairs:0,failedInstall:null,lastCheck:null,turn:null,requestId:requestId(agent)});
    }
    const state=states.get(agent),current=requestId(agent);
    if(state.requestId!==current){if(state.source==='agent-declared-public-contract'){state.contract=null;state.source=null;}state.repairs=0;state.failedInstall=null;state.lastCheck=null;state.requestId=current;}
    return state;
  }
  function event(type,agent,data={}){
    try{fs.appendFileSync(path.join(stateDir,'events.jsonl'),JSON.stringify({at:new Date().toISOString(),type,sessionId:agent?.session?.id,...data})+'\n');}
    catch(error){auditError={code:'QUALITY_AUDIT_UNAVAILABLE',message:String(error.code ?? error.name)};}
  }
  const readiness=createRuntimeReadiness(runtime,config,status=>event('runtime_readiness',null,{status}));
  function publicRuntime(){const status=readiness.snapshot();return {python:runtime.python,pythonLibs:runtime.pythonLibs,nodeModules:runtime.nodeModules,preflight:status.preflight,readiness:status,auditError,forbidRuntimeInstalls:Boolean(config.forbidRuntimeInstalls)};}
  ctx.shellEnv.register({name:'ghostmetal-quality',variables:{
    DSH_PYTHON:{description:'Verified bundled Python interpreter for artifact work; use & $env:DSH_PYTHON in PowerShell.'},
    DSH_PYTHON_LIBS:{description:'Pinned additional Python packages available to the artifact runtime.'},
    DSH_NODE_MODULES:{description:'Verified Node module root containing pptxgenjs.'},
  },resolve(){
    if(!runtime.python || !fs.existsSync(runtime.python)){
      if(config.configureShell)throw new Error('ARTIFACT_RUNTIME_UNAVAILABLE: run the operator runtime preflight');
      return {};
    }
    return {DSH_PYTHON:runtime.python,DSH_PYTHON_LIBS:runtime.pythonLibs ?? '',DSH_NODE_MODULES:runtime.nodeModules ?? ''};
  }});
  ctx.systemPrompt.section({name:'ghostmetal:quality',order:88,interpolate:false,text:
    'Use quality_runtime to inspect artifact runtime readiness; a pending or failed preflight is not a pass. In PowerShell use & $env:DSH_PYTHON for the configured Python and NODE_PATH for require("pptxgenjs"). The provisioned runtime is intended to include docx, pptx, reportlab and pypdf; use it only after readiness passes. Do not guess system Python or .NET assembly availability. Prefer Python standard library struct/zlib/csv/json for binary and tabular work. Check command exit code and errors; a tool transport success is not command success. A failed package installation is infrastructure failure, not a reason to repeat unchanged installs.\n'+
    'For a status question use quality_runtime.artifactAcceptance: accepted means a successful visual acceptance in this same process/session whose file and native-image hashes still match. not_checked or stale is not a pass. lastCheck absent/not_checked and repairs=0 do not prove acceptance. Do not call presentation_audit merely to read status: an explicit audit deliberately starts a fresh review cycle and invalidates earlier acceptance for that path. After a Desktop cold restart, disk receipts alone never replace fresh image views and acceptance.\n'+
    'For an explicit status-only request with no-edit/no-audit constraints, call only quality_runtime once, without a preamble or other tool calls in that batch. Its native result can conclude the status turn directly. If it does not conclude, copy statusOnlyAnswer exactly. The user may use /quality-status for a direct response without a model call. This is a status observation, never a new artifact acceptance. A formatting repair must not start artifact QA. For normal local file links with spaces use [name](<full absolute path>). A normal final answer should use 1–2 sentences for actual changes and checks; include internal IDs, hashes and tool names only when requested. Keep visual acceptance separate from scientific verification.\n'+
    'For a file deliverable, register its public output paths/schema with artifact_contract before creating it (unless an operator contract is already present); artifact_check verifies actual files and hashes. Keep requested scripts in the requested output directory as well as generated data. Use only fields requested by a closed JSON contract: extra explanatory keys belong in prose. Preserve full computed precision in machine-readable numeric fields; round only a separately requested display. Follow exact lexical formats, including case and separators.\n'+
    'For Office/PDF visual QA, use the existing document_audit tool first: it has the bundled renderer and returns preview paths. Inspect all required previews. Do not probe guessed system LibreOffice paths or launch COM merely because a generic skill assumes a Linux soffice executable; use a fallback only after the bundled audit actually reports unavailable. Retain every literal label in the user-requested language; do not translate labels while keeping only questions in English.\n'+
    'Self-tests must exit nonzero on failure (assert or SystemExit), not merely print FAIL with exit zero. After two repeats of the same error, stop speculative rewrites: inspect the API signature and the failing assertion, or use one bounded independent review. A self-authored expectation must follow the user specification. Do not repeatedly clear caches without evidence of stale code. Once the tests and public artifact checks pass, finish rather than continuing unchanged test runs.\n'+
    'When checking scientific support, verified means supported by the supplied evidence; disputed means contradicted by it; unverifiable means insufficient evidence. Absence of evidence is not a contradiction. These labels are not external literature verification.\n'+
    'Before completion, validate artifacts and run suitable public tests; fix failures within the bounded repair budget. Passing an artifact contract does not establish semantic, scientific or visual correctness. Never inspect hidden evaluation answers or change a rubric to obtain a pass.'});
  if(config.contractFile){
    const bytes=fs.readFileSync(config.contractFile);
    if(config.contractSha256 && digest(bytes)!==config.contractSha256)throw new Error('PUBLIC_CONTRACT_CHANGED');
    ctx.systemPrompt.section({name:'ghostmetal:public-output-contract',order:89,interpolate:false,text:'An operator public output contract is already registered for this task. It contains no expected answers. Use artifact_check after creating the files. Public contract: '+bytes.toString('utf8')});
  }
  function register(name,description,parameters,fn,output=textOutput,validateArgs){ctx.tools.register({name,description,parameters,output,timeoutMs:30000,async execute(args,exec){
    if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('Tool arguments must be an object');
    if(validateArgs)validateArgs(args);
    else{for(const key of Object.keys(args))if(!Object.hasOwn(parameters.properties,key))throw new Error('Unexpected tool argument');
      for(const [key,schema] of Object.entries(parameters.properties))if(!Object.hasOwn(args,key)||typeof args[key]!==schema.type)throw new Error('Missing or invalid tool argument: '+key);}
    return {text:JSON.stringify(await fn(args,exec))};}});}
  function runtimeSnapshot(agent){const state=stateFor(agent);return {runtime:publicRuntime(),contractSource:state.source,contract:state.contract,repairs:state.repairs,lastCheck:state.lastCheck??{passed:false,status:'not_checked',reason:'No completion check has run in this user request. This is not an acceptance or a pass.'},artifactAcceptance:presentationGate.acceptanceStatus(agent)};}
  register('quality_runtime','Inspect runtime and current artifact status. A sole call for an explicit read-only status request returns the final status directly, with no extra model turn.',object({}),async(_args,exec)=>{
    const result=runtimeSnapshot(exec.agent);result.statusOnlyAnswer=presentationGate.noteRuntimeObservation(exec.agent,result);result.statusOnlyConcluding=await presentationGate.tryConcludeStatus(exec);return result;
  },runtimeOutput);
  register('artifact_contract','Register only user-visible artifact requirements. Prefer the native contract object: schemaVersion 1, outputs with relative path and optional json or textIncludes. Supply exactly one of contract or legacy contract_json. Cannot replace an operator-bound contract.',contractParameters,async(args,exec)=>{
    const state=stateFor(exec.agent);
    if(state.source==='operator-public-contract')return {accepted:false,reason:'Operator public contract is already bound',contract:state.contract};
    if(state.contract)return {accepted:false,reason:'The public contract is immutable within one user request',contract:state.contract};
    const {contract,serialized}=decodeContract(args);
    // Validate syntax and paths without changing any output. Missing files are
    // expected at registration; malformed schema/path errors remain failures.
    const probe=await validateArtifacts(exec.agent.session.header.cwd,contract);
    const invalid=probe.checks.filter(item=>/SCHEMA|PATH|CONTRACT/.test(item.code)&&!item.passed);
    if(invalid.length)throw new Error('INVALID_PUBLIC_ARTIFACT_CONTRACT: '+invalid.slice(0,8).map(item=>item.code+': '+item.message).join(' ')+' Expected shape: '+JSON.stringify(contractExample));
    state.contract=contract;state.source='agent-declared-public-contract';state.repairs=0;
    event('contract_registered',exec.agent,{contractSha256:digest(serialized),source:state.source});
    return {accepted:true,contract};
  },textOutput,validateContractEnvelope);
  register('artifact_check','Validate actual declared output files against the public contract and return final SHA-256 hashes.',object({}),async(_args,exec)=>{
    const state=stateFor(exec.agent);if(!state.contract)return {passed:false,reason:'No public artifact contract registered'};
    state.lastCheck=await completionCheck(exec.agent);event('artifact_check',exec.agent,{result:state.lastCheck});return state.lastCheck;
  });
  let statusCommands;
  const publishStatusCommand=async(exec,expected)=>{
    if(!statusCommands?.find(exec.agent,'quality-status'))return false;
    const execution=await statusCommands.execute(exec.agent,'/quality-status',[],exec.signal);
    return execution?.result?.kind==='success'&&execution.result.text===expected;
  };
  const presentationGate=installPresentationGate(ctx,{stateDir,stateFor,event,publishStatusCommand,scanPolicy:config.presentationScanPolicy});
  ctx.inject?.(['commands'],commandCtx=>{statusCommands=commandCtx.commands;commandCtx.commands.register({
    definitionId:'ghostmetal-quality:quality-status',name:'quality-status',description:'Read runtime and artifact status directly, without a model call',
    handler:({agent,rawInput})=>rawInput.trim()?{kind:'error',text:'Usage: /quality-status'}:{kind:'success',text:presentationGate.statusCommandText(agent,runtimeSnapshot(agent))},
  });installNativeStatusCommand(commandCtx,{stateFor,event});});
  async function completionCheck(agent){
    const state=stateFor(agent);
    const base=state.contract?await validateArtifacts(agent.session.header.cwd,state.contract):{passed:true,checks:[],outputs:[],hashes:{}};
    let visual;
    try{visual=await presentationGate.completionCheck(agent);}
    catch(error){visual={passed:false,checks:[{passed:false,code:'PRESENTATION_GATE_ERROR',message:String(error.message)}],presentations:[]};}
    return {...base,passed:base.passed&&visual.passed,checks:[...base.checks,...visual.checks],presentations:visual.presentations};
  }
  ctx.on('tools/pre-execute',async(exec,next)=>{
    const gate=await next();
    if(gate.kind!=='allow')return gate;
    if(configuredShell(exec.name) && installer.test(exec.arguments?.command ?? '')){
      const state=stateFor(exec.agent);
      if(config.forbidRuntimeInstalls || state.failedInstall)return {kind:'block',reason:'Artifact dependencies are preprovisioned. Package installation is unavailable in this task; use quality_runtime for verified interpreter/module paths. Do not retry the same infrastructure failure.'};
    }
    if(configuredShell(exec.name) && config.configureShell){
      if(auditError)return {kind:'block',reason:'QUALITY_AUDIT_UNAVAILABLE: runtime actions require a writable quality audit log.'};
      try{await readiness.requireReady();}catch(error){return {kind:'block',reason:String(error.message)+'; inspect quality_runtime. The quality tools remain available for diagnosis.'};}
    }
    return gate;
  });
  ctx.on('tools/execute',async(exec,next)=>{
    if(!configuredShell(exec.name) || !config.configureShell)return next();
    const original=exec.arguments;
    exec.arguments={...original,command:runtimeShellPrefix(exec.name)+original.command};
    event('configured_shell',exec.agent,{callId:exec.callId,originalCommandSha256:digest(original.command)});
    try{return await next();}finally{exec.arguments=original;}
  });
  ctx.on('tools/result',(exec,result)=>{
    if(configuredShell(exec.name) && installer.test(exec.arguments?.command ?? '') && (result.isError || result.value?.exitCode!==0))stateFor(exec.agent).failedInstall=true;
  });
  ctx.on('agent/turn-stopping',async({agent,turn})=>{
    const state=stateFor(agent);
    const turnId=typeof turn==='object'?turn?.id:turn;
    if(state.turn!==null && state.turn!==turnId){state.repairs=0;}state.turn=turnId ?? state.turn;
    state.lastCheck=await completionCheck(agent);
    if(!state.contract&&!state.lastCheck.checks.length)return;
    event('completion_check',agent,{repairs:state.repairs,result:state.lastCheck});
    if(state.lastCheck.passed)return;
    if(state.repairs>=maxRepairs){
      // Returning here would label a known failed artifact as a completed turn.
      // DSH's native loop records a thrown stopping-hook error as turn/end:error.
      event('completion_blocked',agent,{repairs:state.repairs,result:state.lastCheck});
      if(state.lastCheck.checks.length&&state.lastCheck.checks.every(check=>check.code==='STATUS_REPLY_FORMAT_REQUIRED')){
        const error=new Error('STATUS_REPLY_FORMAT_REQUIRED: status-only response still violates its bounded reply protocol. No artifact audit was requested or granted.');error.code='STATUS_REPLY_FORMAT_REQUIRED';throw error;
      }
      const error=new Error('QUALITY_GATE_BLOCKED: artifact or presentation checks still fail after '+maxRepairs+' repair attempts. The deliverable is INCOMPLETE; inspect artifact_check and the quality audit log.');
      error.code='QUALITY_GATE_BLOCKED';throw error;
    }
    state.repairs++;
    const failures=state.lastCheck.checks.filter(check=>!check.passed);
    if(failures.length&&failures.every(check=>check.code==='STATUS_REPLY_FORMAT_REQUIRED')){
      agent.steer(createUserMessage({content:[{type:'text',text:'Status reply protocol failed. This is not a presentation-quality failure. Do not edit files, do not call presentation_audit, and do not start visual QA. '+failures[0].action+' Expected answer:\n'+failures[0].expected_answer}],source:{kind:'system',name:'ghostmetal-quality'}}));return;
    }
    agent.steer(createUserMessage({content:[{type:'text',text:'Public artifact contract failed or required presentation QA is incomplete. Repair the actual files before completion; do not modify inputs or contract. For PPTX use presentation_audit, read_image on every individual slide, presentation_review for each, then presentation_accept. '+JSON.stringify({attempt:state.repairs,maxAttempts:maxRepairs,failures})}],source:{kind:'system',name:'ghostmetal-quality'}}));
  });
  // Deliberately start after registering tools, prompt and hooks. A failed or
  // slow child process changes readiness, never Cordis plugin activation.
  event('quality_registered',null,{tools:['quality_runtime','artifact_contract','artifact_check','presentation_audit','presentation_review','presentation_accept'],preflightOnBoot:config.preflightOnBoot!==false});
  if(config.preflightOnBoot!==false)queueMicrotask(()=>{void readiness.start();});
  return {stateFor,runtime:publicRuntime,readiness,presentationGate};
}
